//! Q-Perps: post-quantum SOL-PERP exchange.
//!
//! - All funds sit in token accounts owned by the `market` PDA. No instruction moves funds out except:
//!   a WOTS-signed withdrawal (trader or team pool), PnL/fee settlement between program vaults, and burning
//!   $TICKER held by the program's own burn vault.
//! - No admin key, no pause, no fee switch. Risk parameters are constants (`constants.rs`). The deployer's only
//!   power is `set_token`, once. Upgrade authority is revoked after audit (ops step, see README).
//! - Trading keys (ordinary wallets) can open and close positions of the account they are bound to, never withdraw.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use anchor_spl::token_interface::{
    self, Burn, Mint as IMint, TokenAccount as ITokenAccount, TokenInterface,
};

pub mod constants;
pub mod errors;
pub mod math;
pub mod oracle;
pub mod state;
pub mod wots;

use constants::*;
use errors::QPerpsError;
use state::*;

declare_id!("4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK");

#[event]
pub struct AccountCreated {
    pub account: Pubkey,
    pub first_pk_hash: [u8; 32],
}
#[event]
pub struct Deposited {
    pub account: Pubkey,
    pub amount: u64,
}
#[event]
pub struct WithdrawCommitted {
    pub owner: Pubkey,
    pub nonce: u64,
    pub amount: u64,
    pub recipient: Pubkey,
    pub expiry: i64,
}
#[event]
pub struct WithdrawExecuted {
    pub owner: Pubkey,
    pub amount: u64,
    pub recipient: Pubkey,
}
#[event]
pub struct TradingKeySet {
    pub account: Pubkey,
    pub trading_key: Pubkey,
    pub max_position_size: u64,
    pub daily_loss_limit: u64,
}
#[event]
pub struct PositionOpened {
    pub account: Pubkey,
    pub position: Pubkey,
    pub side: u8,
    pub size_usd: u64,
    pub collateral: u64,
    pub price: u64,
    pub fee: u64,
}
#[event]
pub struct PositionClosed {
    pub account: Pubkey,
    pub position: Pubkey,
    pub price: u64,
    pub pnl: i64,
    pub borrow_fee: u64,
    pub fee: u64,
    pub to_user: u64,
}
#[event]
pub struct PositionLiquidated {
    pub account: Pubkey,
    pub position: Pubkey,
    pub price: u64,
    pub collateral_to_pool: u64,
}
#[event]
pub struct CloseOnlySet {
    pub enabled: bool,
}
/// An expired intent was committed: its one-time key is retired (rotated), nothing else happened.
#[event]
pub struct KeyBurned {
    pub owner: Pubkey,
    pub nonce: u64,
}
#[event]
pub struct TickerBurned {
    pub amount: u64,
}

fn market_seeds(market: &Market) -> [&[u8]; 2] {
    [MARKET_SEED, std::slice::from_ref(&market.bump)]
}

fn vault_transfer<'info>(
    token_program: &Program<'info, Token>,
    from: &Account<'info, TokenAccount>,
    to: AccountInfo<'info>,
    market: &Account<'info, Market>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let seeds = market_seeds(market);
    let signer: &[&[&[u8]]] = &[&seeds];
    token::transfer(
        CpiContext::new_with_signer(
            token_program.key(),
            Transfer { from: from.to_account_info(), to, authority: market.to_account_info() },
            signer,
        ),
        amount,
    )
}

/// True when the trading key holds >= 0.1% of the ticker supply. Disabled until `set_token`.
fn fee_exempt(
    market: &Market,
    trading_key: &Pubkey,
    ticker_account: &Option<Box<InterfaceAccount<ITokenAccount>>>,
    ticker_mint: &Option<Box<InterfaceAccount<IMint>>>,
) -> Result<bool> {
    let (Some(acc), Some(mint)) = (ticker_account, ticker_mint) else {
        return Ok(false);
    };
    if !market.ticker_set {
        return Ok(false);
    }
    require_keys_eq!(mint.key(), market.ticker_mint, QPerpsError::InvalidFeeExemption);
    require_keys_eq!(acc.mint, mint.key(), QPerpsError::InvalidFeeExemption);
    require_keys_eq!(acc.owner, *trading_key, QPerpsError::InvalidFeeExemption);
    Ok((acc.amount as u128) * (BPS as u128) >= (mint.supply as u128) * (FEE_EXEMPT_SUPPLY_BPS as u128))
}

/// The pool balance is about to change: bring every asset's borrow index up to now at the rate it had.
fn accrue_all(sol: &mut AssetMarket, btc: &mut AssetMarket, eth: &mut AssetMarket, pool: u64, now: i64) {
    sol.accrue_borrow(pool, now);
    btc.accrue_borrow(pool, now);
    eth.accrue_borrow(pool, now);
}

#[program]
pub mod q_perps {
    use super::*;

    /// One-time setup by the program upgrade authority (nobody can front-run the deploy). Creates the market,
    /// the three USDC vaults and the WOTS-gated pool owner.
    /// `max_account_size_usd` and `max_profit_bps` are the launch limits (open positions of one account sum to at most
    /// this size, a position wins at
    /// most this share of its size), `live_assets` how many assets trade (1 = SOL), `max_price_age` the oldest Pyth price
    /// accepted (seconds); fixed for the life of the market.
    pub fn initialize(
        ctx: Context<Initialize>,
        pool_owner_pk_hash: [u8; 32],
        max_account_size_usd: u64,
        max_profit_bps: u64,
        live_assets: u8,
        max_price_age: i64,
    ) -> Result<()> {
        require!(
            max_account_size_usd >= MIN_POSITION_USD
                && max_profit_bps > 0
                && live_assets >= 1
                && live_assets <= NUM_ASSETS
                && max_price_age > 0
                && max_price_age <= MAX_PRICE_AGE_LIMIT,
            QPerpsError::InvalidLimits
        );
        let m = &mut ctx.accounts.market;
        m.max_price_age = max_price_age;
        m.live_assets = live_assets;
        m.max_account_size_usd = max_account_size_usd;
        m.max_profit_bps = max_profit_bps;
        m.deployer = ctx.accounts.deployer.key();
        m.usdc_mint = ctx.accounts.usdc_mint.key();
        m.oracle = ctx.accounts.oracle.key();
        m.ticker_mint = Pubkey::default();
        m.ticker_set = false;
        m.bump = ctx.bumps.market;
        m.vault_bumps = [ctx.bumps.collateral_vault, ctx.bumps.pool_vault, ctx.bumps.buyback_vault];
        m.close_only = 0;
        let po = &mut ctx.accounts.pool_owner;
        po.key = WotsKey { pk_hash: pool_owner_pk_hash, nonce: 0 };
        po.bump = ctx.bumps.pool_owner;
        Ok(())
    }

    /// Creates the market for one asset (0 SOL, 1 BTC, 2 ETH). Deployer only, so a market goes live only when the team
    /// opens it (launch: SOL); feed id and oracle account come from the `ASSETS` table in code.
    pub fn init_asset(ctx: Context<InitAsset>, asset: u8) -> Result<()> {
        require!(asset < NUM_ASSETS, QPerpsError::InvalidAsset);
        let (feed_id, oracle) = ASSETS[asset as usize];
        let am = &mut ctx.accounts.asset_market;
        am.id = asset;
        am.feed_id = feed_id;
        am.oracle = oracle;
        am.last_borrow_update = Clock::get()?.unix_timestamp;
        am.bump = ctx.bumps.asset_market;
        Ok(())
    }

    /// Sets the $TICKER mint once. After this it can never change. Creates the program-owned burn vault.
    pub fn set_token(ctx: Context<SetToken>) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!(!m.ticker_set, QPerpsError::TickerAlreadySet);
        m.ticker_mint = ctx.accounts.ticker_mint.key();
        m.ticker_set = true;
        Ok(())
    }

    /// Creates a keyless trader account bound to the first WOTS public key hash.
    pub fn create_account(ctx: Context<CreateAccount>, first_pk_hash: [u8; 32]) -> Result<()> {
        let a = &mut ctx.accounts.account;
        a.first_pk_hash = first_pk_hash;
        a.key = WotsKey { pk_hash: first_pk_hash, nonce: 0 };
        a.bump = ctx.bumps.account;
        emit!(AccountCreated { account: a.key(), first_pk_hash });
        Ok(())
    }

    /// Deposit USDC from any wallet into a trader account.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        require!(amount > 0, QPerpsError::ZeroAmount);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.from.to_account_info(),
                    to: ctx.accounts.collateral_vault.to_account_info(),
                    authority: ctx.accounts.depositor.to_account_info(),
                },
            ),
            amount,
        )?;
        let a = &mut ctx.accounts.account;
        a.collateral = a.collateral.checked_add(amount).ok_or(QPerpsError::MathOverflow)?;
        let m = &mut ctx.accounts.market;
        m.collateral_liability = m.collateral_liability.checked_add(amount).ok_or(QPerpsError::MathOverflow)?;
        emit!(Deposited { account: a.key(), amount });
        Ok(())
    }

    /// Adds liquidity to the pool from any wallet. Only the team pool owner can take liquidity out (WOTS).
    pub fn deposit_pool(ctx: Context<DepositPool>, amount: u64) -> Result<()> {
        require!(amount > 0, QPerpsError::ZeroAmount);
        let pool = ctx.accounts.pool_vault.amount;
        let now = Clock::get()?.unix_timestamp;
        accrue_all(&mut ctx.accounts.asset_sol, &mut ctx.accounts.asset_btc, &mut ctx.accounts.asset_eth, pool, now);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.from.to_account_info(),
                    to: ctx.accounts.pool_vault.to_account_info(),
                    authority: ctx.accounts.depositor.to_account_info(),
                },
            ),
            amount,
        )
    }

    // ---------------- WOTS signature buffer ----------------

    /// Creates an empty signature buffer for `wots_owner` (a TraderAccount or the PoolOwner).
    pub fn init_sig_buffer(ctx: Context<InitSigBuffer>) -> Result<()> {
        let mut b = ctx.accounts.sig_buffer.load_init()?;
        b.wots_owner = ctx.accounts.wots_owner.key();
        b.authority = ctx.accounts.authority.key();
        Ok(())
    }

    /// Writes one chunk of the 2144-byte signature at `offset`.
    pub fn write_sig_buffer(ctx: Context<WriteSigBuffer>, offset: u16, data: Vec<u8>) -> Result<()> {
        let mut b = ctx.accounts.sig_buffer.load_mut()?;
        let start = offset as usize;
        let end = start.checked_add(data.len()).ok_or(QPerpsError::BufferOutOfBounds)?;
        require!(end <= WOTS_SIG_LEN, QPerpsError::BufferOutOfBounds);
        b.sig[start..end].copy_from_slice(&data);
        Ok(())
    }

    /// Returns the rent of an unused buffer to its authority.
    pub fn close_sig_buffer(_ctx: Context<CloseSigBuffer>) -> Result<()> {
        Ok(())
    }

    // ---------------- Trader withdrawals (WOTS, two steps) ----------------

    /// Step 1: verifies the WOTS signature over the withdraw intent, burns the key (rotates to `next_pk_hash`,
    /// nonce + 1) and records the pending withdrawal. Anyone may submit it (relayer friendly): the signature is
    /// the authorization.
    pub fn commit_withdraw(
        ctx: Context<CommitWithdraw>,
        amount: u64,
        recipient: Pubkey,
        expiry: i64,
        next_pk_hash: [u8; 32],
    ) -> Result<()> {
        require!(amount > 0, QPerpsError::ZeroAmount);
        let now = Clock::get()?.unix_timestamp;
        let live = wots::check_expiry(expiry, now)?;
        let key = ctx.accounts.account.key();
        let a = &mut ctx.accounts.account;
        let msg = wots::withdraw_intent(DOMAIN_WITHDRAW, &key, a.key.nonce, amount, &recipient, expiry, &next_pk_hash);
        let nonce = a.key.nonce;
        wots::verify_and_rotate(&ctx.accounts.sig_buffer, &key, &mut a.key, &msg, next_pk_hash)?;
        if !live {
            emit!(KeyBurned { owner: key, nonce });
            return Ok(());
        }
        wots::set_pending(&mut a.pending, amount, recipient, expiry);
        emit!(WithdrawCommitted { owner: key, nonce, amount, recipient, expiry });
        Ok(())
    }

    /// Step 2: transfers exactly the committed amount to the committed recipient. Permissionless.
    pub fn execute_withdraw(ctx: Context<ExecuteWithdraw>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = &mut ctx.accounts.account;
        let p = a.pending;
        require!(p.active, QPerpsError::NoPendingWithdrawal);
        require!(now <= p.expiry, QPerpsError::IntentExpired);
        require_keys_eq!(ctx.accounts.recipient.key(), p.recipient, QPerpsError::RecipientMismatch);
        require!(a.collateral >= p.amount, QPerpsError::InsufficientCollateral);
        a.collateral -= p.amount;
        a.pending = PendingWithdraw::default();
        let m = &mut ctx.accounts.market;
        m.collateral_liability = m.collateral_liability.checked_sub(p.amount).ok_or(QPerpsError::MathOverflow)?;
        vault_transfer(
            &ctx.accounts.token_program,
            &ctx.accounts.collateral_vault,
            ctx.accounts.recipient.to_account_info(),
            &ctx.accounts.market,
            p.amount,
        )?;
        emit!(WithdrawExecuted { owner: ctx.accounts.account.key(), amount: p.amount, recipient: p.recipient });
        Ok(())
    }

    /// Binds, replaces or disables (`Pubkey::default()`) the trading key and its limits. WOTS-signed, single step.
    /// Also unfreezes trading and resets today's loss counter.
    pub fn set_trading_key(
        ctx: Context<SetTradingKey>,
        trading_key: Pubkey,
        max_position_size: u64,
        daily_loss_limit: u64,
        expiry: i64,
        next_pk_hash: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let live = wots::check_expiry(expiry, now)?;
        let key = ctx.accounts.account.key();
        let a = &mut ctx.accounts.account;
        let nonce = a.key.nonce;
        let msg = wots::intent_hash(
            DOMAIN_TRADING_KEY,
            &key,
            a.key.nonce,
            &[trading_key.as_ref(), &max_position_size.to_le_bytes(), &daily_loss_limit.to_le_bytes()],
            expiry,
            &next_pk_hash,
        );
        wots::verify_and_rotate(&ctx.accounts.sig_buffer, &key, &mut a.key, &msg, next_pk_hash)?;
        if !live {
            emit!(KeyBurned { owner: key, nonce });
            return Ok(());
        }
        a.trading_key = trading_key;
        a.max_position_size = max_position_size;
        a.daily_loss_limit = daily_loss_limit;
        a.frozen = false;
        a.loss_today = 0;
        a.day_start = now - now.rem_euclid(SECONDS_PER_DAY);
        emit!(TradingKeySet { account: key, trading_key, max_position_size, daily_loss_limit });
        Ok(())
    }

    // ---------------- Team pool withdrawals (WOTS, two steps) ----------------

    pub fn commit_pool_withdraw(
        ctx: Context<CommitPoolWithdraw>,
        amount: u64,
        recipient: Pubkey,
        expiry: i64,
        next_pk_hash: [u8; 32],
    ) -> Result<()> {
        require!(amount > 0, QPerpsError::ZeroAmount);
        let now = Clock::get()?.unix_timestamp;
        let live = wots::check_expiry(expiry, now)?;
        let key = ctx.accounts.pool_owner.key();
        let po = &mut ctx.accounts.pool_owner;
        let msg =
            wots::withdraw_intent(DOMAIN_POOL_WITHDRAW, &key, po.key.nonce, amount, &recipient, expiry, &next_pk_hash);
        let nonce = po.key.nonce;
        wots::verify_and_rotate(&ctx.accounts.sig_buffer, &key, &mut po.key, &msg, next_pk_hash)?;
        if !live {
            emit!(KeyBurned { owner: key, nonce });
            return Ok(());
        }
        wots::set_pending(&mut po.pending, amount, recipient, expiry);
        emit!(WithdrawCommitted { owner: key, nonce, amount, recipient, expiry });
        Ok(())
    }

    /// Pays the committed pool withdrawal. The pool must still cover the 50%-per-side OI cap afterwards.
    pub fn execute_pool_withdraw(ctx: Context<ExecutePoolWithdraw>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let pool = ctx.accounts.pool_vault.amount;
        accrue_all(&mut ctx.accounts.asset_sol, &mut ctx.accounts.asset_btc, &mut ctx.accounts.asset_eth, pool, now);
        let po = &mut ctx.accounts.pool_owner;
        let p = po.pending;
        require!(p.active, QPerpsError::NoPendingWithdrawal);
        require!(now <= p.expiry, QPerpsError::IntentExpired);
        require_keys_eq!(ctx.accounts.recipient.key(), p.recipient, QPerpsError::RecipientMismatch);
        let m = &ctx.accounts.market;
        let remaining = pool.checked_sub(p.amount).ok_or(QPerpsError::PoolReserved)?;
        let max_oi = m.long_oi.max(m.short_oi) as u128;
        require!(
            (remaining as u128) * (MAX_SIDE_OI_BPS as u128) >= max_oi * (BPS as u128),
            QPerpsError::PoolReserved
        );
        po.pending = PendingWithdraw::default();
        vault_transfer(
            &ctx.accounts.token_program,
            &ctx.accounts.pool_vault,
            ctx.accounts.recipient.to_account_info(),
            &ctx.accounts.market,
            p.amount,
        )?;
        emit!(WithdrawExecuted { owner: ctx.accounts.pool_owner.key(), amount: p.amount, recipient: p.recipient });
        Ok(())
    }

    /// Team switch for close-only mode, signed by the pool owner WOTS key (one key per switch, like a withdrawal).
    /// On: no new positions, so open interest only shrinks and the whole pool becomes withdrawable once positions close.
    pub fn set_close_only(ctx: Context<SetCloseOnly>, enabled: bool, expiry: i64, next_pk_hash: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let live = wots::check_expiry(expiry, now)?;
        let key = ctx.accounts.pool_owner.key();
        let po = &mut ctx.accounts.pool_owner;
        let nonce = po.key.nonce;
        let msg = wots::intent_hash(DOMAIN_CLOSE_ONLY, &key, nonce, &[&[enabled as u8]], expiry, &next_pk_hash);
        wots::verify_and_rotate(&ctx.accounts.sig_buffer, &key, &mut po.key, &msg, next_pk_hash)?;
        if !live {
            emit!(KeyBurned { owner: key, nonce });
            return Ok(());
        }
        ctx.accounts.market.close_only = if enabled { CLOSE_ONLY_ON } else { 0 };
        emit!(CloseOnlySet { enabled });
        Ok(())
    }

    // ---------------- Trading ----------------

    /// Opens an isolated-margin position. `side`: 0 long, 1 short. `size_usd` and `collateral` in USDC units.
    pub fn open_position(
        ctx: Context<OpenPosition>,
        asset: u8,
        side: u8,
        size_usd: u64,
        collateral: u64,
    ) -> Result<()> {
        require!(side <= SIDE_SHORT, QPerpsError::InvalidSide);
        require!(ctx.accounts.market.close_only != CLOSE_ONLY_ON, QPerpsError::CloseOnly);
        let now = Clock::get()?.unix_timestamp;
        let a = &ctx.accounts.account;
        require!(!a.frozen, QPerpsError::TradingFrozen);
        require!(size_usd >= MIN_POSITION_USD, QPerpsError::PositionTooSmall);
        require!(
            (collateral as u128) * (BPS as u128) >= (size_usd as u128) * (INITIAL_MARGIN_BPS as u128),
            QPerpsError::LeverageTooHigh
        );
        if a.max_position_size > 0 {
            require!(size_usd <= a.max_position_size, QPerpsError::UserPositionLimit);
        }

        let m = &ctx.accounts.market;
        require!(asset < m.live_assets, QPerpsError::InvalidAsset);
        let am = &ctx.accounts.asset_market;
        let price = oracle::read_pyth(&ctx.accounts.oracle, &am.oracle, &am.feed_id, now, ctx.accounts.market.max_price_age)?.price;
        // The on-chain DEX cross-check exists for SOL only (Orca SOL/USDC); BTC and ETH rely on Pyth's age and
        // confidence guards.
        if asset == ASSET_SOL {
            oracle::check_dex(&ctx.accounts.dex_pool, &m.usdc_mint, price)?;
        }

        let pool = ctx.accounts.pool_vault.amount;
        // launch limit: all open positions of one account, both sides, sum to at most max_account_size_usd
        let open_size = ctx.accounts.account.open_size.checked_add(size_usd).ok_or(QPerpsError::MathOverflow)?;
        require!(open_size <= m.max_account_size_usd, QPerpsError::PositionTooLarge);
        let side_oi = if side == SIDE_LONG { m.long_oi } else { m.short_oi };
        let new_oi = side_oi.checked_add(size_usd).ok_or(QPerpsError::MathOverflow)?;
        // Cap on the total of this side across all assets: the pool backs every market at once.
        require!(
            (new_oi as u128) * (BPS as u128) <= (pool as u128) * (MAX_SIDE_OI_BPS as u128),
            QPerpsError::OpenInterestCap
        );

        let exempt = fee_exempt(m, &a.trading_key, &ctx.accounts.ticker_account, &ctx.accounts.ticker_mint)?;
        let fee = math::fee(size_usd, exempt);
        let total = collateral.checked_add(fee).ok_or(QPerpsError::MathOverflow)?;
        require!(a.collateral >= total, QPerpsError::InsufficientCollateral);

        let am = &mut ctx.accounts.asset_market;
        am.accrue_borrow(pool, now);
        let asset_oi = am.side_oi_mut(side);
        *asset_oi = asset_oi.checked_add(size_usd).ok_or(QPerpsError::MathOverflow)?;
        let index = am.borrow_index(side);
        let m = &mut ctx.accounts.market;
        *m.side_oi_mut(side) = new_oi;
        m.collateral_liability = m.collateral_liability.checked_sub(fee).ok_or(QPerpsError::MathOverflow)?;
        let (fee_buyback, fee_pool) = math::split_fee(fee);
        m.total_fees_buyback += fee_buyback;
        m.total_fees_pool += fee_pool;

        let a = &mut ctx.accounts.account;
        a.collateral -= total;
        let seq = a.position_seq;
        a.position_seq += 1;
        a.open_positions += 1;
        a.open_size = open_size;

        let p = &mut ctx.accounts.position;
        p.account = a.key();
        p.seq = seq;
        p.side = side;
        p.size_usd = size_usd;
        p.collateral = collateral;
        p.entry_price = price;
        p.entry_borrow_index = index;
        p.opened_at = now;
        p.payer = ctx.accounts.trading_key.key();
        p.bump = ctx.bumps.position;
        p.asset = asset;

        let tp = &ctx.accounts.token_program;
        let cv = &ctx.accounts.collateral_vault;
        vault_transfer(tp, cv, ctx.accounts.buyback_vault.to_account_info(), &ctx.accounts.market, fee_buyback)?;
        vault_transfer(tp, cv, ctx.accounts.pool_vault.to_account_info(), &ctx.accounts.market, fee_pool)?;

        emit!(PositionOpened {
            account: ctx.accounts.account.key(),
            position: ctx.accounts.position.key(),
            side,
            size_usd,
            collateral,
            price,
            fee,
        });
        Ok(())
    }

    /// Closes a position at the Pyth price. Always allowed (no DEX check, works while frozen); the price must be
    /// published at or after the open.
    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &ctx.accounts.market;
        let am = &ctx.accounts.asset_market;
        let o = oracle::read_pyth(&ctx.accounts.oracle, &am.oracle, &am.feed_id, now, ctx.accounts.market.max_price_age)?;
        // The exit price must be published after the open: otherwise a trader could open at the on-chain price,
        // push an already known newer Pyth update and close in the same transaction for a risk-free profit.
        require!(o.publish_time >= ctx.accounts.position.opened_at, QPerpsError::PriceBeforeOpen);
        let price = o.price;
        let exempt = fee_exempt(
            m,
            &ctx.accounts.account.trading_key,
            &ctx.accounts.ticker_account,
            &ctx.accounts.ticker_mint,
        )?;
        let pool = ctx.accounts.pool_vault.amount;

        let pos = &ctx.accounts.position;
        let am = &mut ctx.accounts.asset_market;
        am.accrue_borrow(pool, now);
        let s = math::settle_close(pos, price, am.borrow_index(pos.side), exempt, pool, m.max_profit_bps);
        *am.side_oi_mut(pos.side) -= pos.size_usd;
        let m = &mut ctx.accounts.market;
        *m.side_oi_mut(pos.side) -= pos.size_usd;
        // liability: position collateral leaves, to_user comes back as free collateral
        m.collateral_liability = m
            .collateral_liability
            .checked_sub(pos.collateral)
            .and_then(|v| v.checked_add(s.to_user))
            .ok_or(QPerpsError::MathOverflow)?;
        let (fee_buyback, fee_pool) = math::split_fee(s.fee);
        m.total_fees_buyback += fee_buyback;
        m.total_fees_pool += fee_pool;

        let a = &mut ctx.accounts.account;
        a.collateral = a.collateral.checked_add(s.to_user).ok_or(QPerpsError::MathOverflow)?;
        a.open_positions -= 1;
        a.open_size = a.open_size.saturating_sub(pos.size_usd);
        a.record_loss(pos.collateral.saturating_sub(s.to_user), now);

        let tp = &ctx.accounts.token_program;
        let cv = &ctx.accounts.collateral_vault;
        let market = &ctx.accounts.market;
        if s.pool_in > s.pool_out {
            vault_transfer(tp, cv, ctx.accounts.pool_vault.to_account_info(), market, s.pool_in - s.pool_out)?;
        } else {
            vault_transfer(tp, &ctx.accounts.pool_vault, cv.to_account_info(), market, s.pool_out - s.pool_in)?;
        }
        vault_transfer(tp, cv, ctx.accounts.buyback_vault.to_account_info(), market, s.buyback_in)?;

        emit!(PositionClosed {
            account: ctx.accounts.account.key(),
            position: ctx.accounts.position.key(),
            price,
            pnl: s.pnl as i64,
            borrow_fee: s.borrow_fee,
            fee: s.fee,
            to_user: s.to_user,
        });
        Ok(())
    }

    /// Permissionless: liquidates a position whose equity (collateral + PnL - borrow fee) is below 10% of size.
    /// The whole collateral goes to the pool; the position rent goes back to whoever paid it.
    pub fn liquidate(ctx: Context<Liquidate>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let am = &ctx.accounts.asset_market;
        let price = oracle::read_pyth(&ctx.accounts.oracle, &am.oracle, &am.feed_id, now, ctx.accounts.market.max_price_age)?.price;
        let pool = ctx.accounts.pool_vault.amount;
        let pos = &ctx.accounts.position;
        let am = &mut ctx.accounts.asset_market;
        am.accrue_borrow(pool, now);
        require!(math::is_liquidatable(pos, price, am.borrow_index(pos.side)), QPerpsError::NotLiquidatable);
        *am.side_oi_mut(pos.side) -= pos.size_usd;
        let m = &mut ctx.accounts.market;
        *m.side_oi_mut(pos.side) -= pos.size_usd;
        m.collateral_liability = m.collateral_liability.checked_sub(pos.collateral).ok_or(QPerpsError::MathOverflow)?;
        let a = &mut ctx.accounts.account;
        a.open_positions -= 1;
        a.open_size = a.open_size.saturating_sub(pos.size_usd);
        a.record_loss(pos.collateral, now);
        vault_transfer(
            &ctx.accounts.token_program,
            &ctx.accounts.collateral_vault,
            ctx.accounts.pool_vault.to_account_info(),
            &ctx.accounts.market,
            pos.collateral,
        )?;
        emit!(PositionLiquidated {
            account: ctx.accounts.account.key(),
            position: ctx.accounts.position.key(),
            price,
            collateral_to_pool: pos.collateral,
        });
        Ok(())
    }

    /// Permissionless crank: brings the borrow indexes up to date.
    pub fn accrue(ctx: Context<Accrue>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let pool = ctx.accounts.pool_vault.amount;
        ctx.accounts.asset_market.accrue_borrow(pool, now);
        Ok(())
    }

    /// Permissionless: burns all $TICKER held by the program's burn vault.
    ///
    /// TODO(buyback route): USDC fees accumulate in `buyback_vault`. The swap USDC -> $TICKER into `burn_vault`
    /// is added after the token launches (StonkFun pool / Jupiter route is unknown today). It must be a
    /// permissionless instruction with an on-chain price bound (e.g. Pyth-free TWAP or max slippage vs. the pool
    /// price), never an admin key.
    pub fn burn_ticker(ctx: Context<BurnTicker>) -> Result<()> {
        let amount = ctx.accounts.burn_vault.amount;
        require!(amount > 0, QPerpsError::ZeroAmount);
        let seeds = market_seeds(&ctx.accounts.market);
        let signer: &[&[&[u8]]] = &[&seeds];
        token_interface::burn(
            CpiContext::new_with_signer(
                ctx.accounts.ticker_token_program.key(),
                Burn {
                    mint: ctx.accounts.ticker_mint.to_account_info(),
                    from: ctx.accounts.burn_vault.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                signer,
            ),
            amount,
        )?;
        ctx.accounts.market.total_burned += amount;
        emit!(TickerBurned { amount });
        Ok(())
    }
}

// ======================= Accounts =======================

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub deployer: Signer<'info>,
    #[account(init, payer = deployer, space = 8 + Market::INIT_SPACE, seeds = [MARKET_SEED], bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(init, payer = deployer, space = 8 + PoolOwner::INIT_SPACE, seeds = [POOL_OWNER_SEED], bump)]
    pub pool_owner: Box<Account<'info, PoolOwner>>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: Pyth PriceUpdateV2 account for SOL/USD. Validated (owner, feed id, freshness) on every read.
    pub oracle: UncheckedAccount<'info>,
    #[account(init, payer = deployer, seeds = [COLLATERAL_VAULT_SEED], bump,
        token::mint = usdc_mint, token::authority = market, token::token_program = token_program)]
    pub collateral_vault: Box<Account<'info, TokenAccount>>,
    #[account(init, payer = deployer, seeds = [POOL_VAULT_SEED], bump,
        token::mint = usdc_mint, token::authority = market, token::token_program = token_program)]
    pub pool_vault: Box<Account<'info, TokenAccount>>,
    #[account(init, payer = deployer, seeds = [BUYBACK_VAULT_SEED], bump,
        token::mint = usdc_mint, token::authority = market, token::token_program = token_program)]
    pub buyback_vault: Box<Account<'info, TokenAccount>>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ QPerpsError::Unauthorized)]
    pub program: Program<'info, crate::program::QPerps>,
    #[account(constraint = program_data.upgrade_authority_address == Some(deployer.key()) @ QPerpsError::Unauthorized)]
    pub program_data: Box<Account<'info, ProgramData>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetToken<'info> {
    #[account(mut)]
    pub deployer: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED], bump = market.bump, has_one = deployer @ QPerpsError::Unauthorized)]
    pub market: Box<Account<'info, Market>>,
    pub ticker_mint: Box<InterfaceAccount<'info, IMint>>,
    #[account(init, payer = deployer, seeds = [BURN_VAULT_SEED], bump,
        token::mint = ticker_mint, token::authority = market, token::token_program = ticker_token_program)]
    pub burn_vault: Box<InterfaceAccount<'info, ITokenAccount>>,
    pub ticker_token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(first_pk_hash: [u8; 32])]
pub struct CreateAccount<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + TraderAccount::INIT_SPACE,
        seeds = [ACCOUNT_SEED, first_pk_hash.as_ref()], bump)]
    pub account: Box<Account<'info, TraderAccount>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    pub depositor: Signer<'info>,
    #[account(mut, token::mint = market.usdc_mint)]
    pub from: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [ACCOUNT_SEED, account.first_pk_hash.as_ref()], bump = account.bump)]
    pub account: Box<Account<'info, TraderAccount>>,
    #[account(mut, seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [COLLATERAL_VAULT_SEED], bump = market.vault_bumps[0])]
    pub collateral_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct DepositPool<'info> {
    pub depositor: Signer<'info>,
    #[account(mut, token::mint = market.usdc_mint)]
    pub from: Box<Account<'info, TokenAccount>>,
    #[account(seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [ASSET_SEED, &[ASSET_SOL]], bump = asset_sol.bump)]
    pub asset_sol: Box<Account<'info, AssetMarket>>,
    #[account(mut, seeds = [ASSET_SEED, &[ASSET_BTC]], bump = asset_btc.bump)]
    pub asset_btc: Box<Account<'info, AssetMarket>>,
    #[account(mut, seeds = [ASSET_SEED, &[ASSET_ETH]], bump = asset_eth.bump)]
    pub asset_eth: Box<Account<'info, AssetMarket>>,
    #[account(mut, seeds = [POOL_VAULT_SEED], bump = market.vault_bumps[1])]
    pub pool_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct InitSigBuffer<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: the TraderAccount or PoolOwner this signature is for; checked against the intent at commit.
    pub wots_owner: UncheckedAccount<'info>,
    #[account(init, payer = authority, space = SIG_BUFFER_SPACE,
        seeds = [SIG_BUFFER_SEED, wots_owner.key().as_ref(), authority.key().as_ref()], bump)]
    pub sig_buffer: AccountLoader<'info, SigBuffer>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WriteSigBuffer<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority)]
    pub sig_buffer: AccountLoader<'info, SigBuffer>,
}

#[derive(Accounts)]
pub struct CloseSigBuffer<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority, close = authority)]
    pub sig_buffer: AccountLoader<'info, SigBuffer>,
}

#[derive(Accounts)]
pub struct CommitWithdraw<'info> {
    #[account(mut, seeds = [ACCOUNT_SEED, account.first_pk_hash.as_ref()], bump = account.bump)]
    pub account: Box<Account<'info, TraderAccount>>,
    #[account(mut, has_one = authority, close = authority)]
    pub sig_buffer: AccountLoader<'info, SigBuffer>,
    /// CHECK: buffer creator, receives the buffer rent back.
    #[account(mut)]
    pub authority: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ExecuteWithdraw<'info> {
    #[account(mut, seeds = [ACCOUNT_SEED, account.first_pk_hash.as_ref()], bump = account.bump)]
    pub account: Box<Account<'info, TraderAccount>>,
    #[account(mut, seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [COLLATERAL_VAULT_SEED], bump = market.vault_bumps[0])]
    pub collateral_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = market.usdc_mint)]
    pub recipient: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SetTradingKey<'info> {
    #[account(mut, seeds = [ACCOUNT_SEED, account.first_pk_hash.as_ref()], bump = account.bump)]
    pub account: Box<Account<'info, TraderAccount>>,
    #[account(mut, has_one = authority, close = authority)]
    pub sig_buffer: AccountLoader<'info, SigBuffer>,
    /// CHECK: buffer creator, receives the buffer rent back.
    #[account(mut)]
    pub authority: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CommitPoolWithdraw<'info> {
    #[account(mut, seeds = [POOL_OWNER_SEED], bump = pool_owner.bump)]
    pub pool_owner: Box<Account<'info, PoolOwner>>,
    #[account(mut, has_one = authority, close = authority)]
    pub sig_buffer: AccountLoader<'info, SigBuffer>,
    /// CHECK: buffer creator, receives the buffer rent back.
    #[account(mut)]
    pub authority: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SetCloseOnly<'info> {
    #[account(mut, seeds = [POOL_OWNER_SEED], bump = pool_owner.bump)]
    pub pool_owner: Box<Account<'info, PoolOwner>>,
    #[account(mut, seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, has_one = authority, close = authority)]
    pub sig_buffer: AccountLoader<'info, SigBuffer>,
    /// CHECK: buffer creator, receives the buffer rent back.
    #[account(mut)]
    pub authority: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ExecutePoolWithdraw<'info> {
    #[account(mut, seeds = [POOL_OWNER_SEED], bump = pool_owner.bump)]
    pub pool_owner: Box<Account<'info, PoolOwner>>,
    #[account(mut, seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [ASSET_SEED, &[ASSET_SOL]], bump = asset_sol.bump)]
    pub asset_sol: Box<Account<'info, AssetMarket>>,
    #[account(mut, seeds = [ASSET_SEED, &[ASSET_BTC]], bump = asset_btc.bump)]
    pub asset_btc: Box<Account<'info, AssetMarket>>,
    #[account(mut, seeds = [ASSET_SEED, &[ASSET_ETH]], bump = asset_eth.bump)]
    pub asset_eth: Box<Account<'info, AssetMarket>>,
    #[account(mut, seeds = [POOL_VAULT_SEED], bump = market.vault_bumps[1])]
    pub pool_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = market.usdc_mint)]
    pub recipient: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(asset: u8)]
pub struct InitAsset<'info> {
    #[account(mut, address = market.deployer @ QPerpsError::Unauthorized)]
    pub payer: Signer<'info>,
    #[account(seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(init, payer = payer, space = 8 + AssetMarket::INIT_SPACE, seeds = [ASSET_SEED, &[asset]], bump)]
    pub asset_market: Box<Account<'info, AssetMarket>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(asset: u8)]
pub struct OpenPosition<'info> {
    /// The bound trading key. Pays the position rent (refunded on close).
    #[account(mut)]
    pub trading_key: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [ACCOUNT_SEED, account.first_pk_hash.as_ref()], bump = account.bump,
        constraint = account.trading_key == trading_key.key() @ QPerpsError::NotTradingKey)]
    pub account: Box<Account<'info, TraderAccount>>,
    #[account(init, payer = trading_key, space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, account.key().as_ref(), &account.position_seq.to_le_bytes()], bump)]
    pub position: Box<Account<'info, Position>>,
    #[account(mut, seeds = [ASSET_SEED, &[asset]], bump = asset_market.bump)]
    pub asset_market: Box<Account<'info, AssetMarket>>,
    /// CHECK: Pyth PriceUpdateV2, validated in `oracle::read_pyth`.
    pub oracle: UncheckedAccount<'info>,
    /// CHECK: Orca SOL/USDC whirlpool, validated in `oracle::check_dex` (ignored by the devnet build).
    pub dex_pool: UncheckedAccount<'info>,
    #[account(mut, seeds = [COLLATERAL_VAULT_SEED], bump = market.vault_bumps[0])]
    pub collateral_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [POOL_VAULT_SEED], bump = market.vault_bumps[1])]
    pub pool_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [BUYBACK_VAULT_SEED], bump = market.vault_bumps[2])]
    pub buyback_vault: Box<Account<'info, TokenAccount>>,
    /// Optional: trading key's $TICKER account, for the holder fee exemption.
    pub ticker_account: Option<Box<InterfaceAccount<'info, ITokenAccount>>>,
    pub ticker_mint: Option<Box<InterfaceAccount<'info, IMint>>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    pub trading_key: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [ACCOUNT_SEED, account.first_pk_hash.as_ref()], bump = account.bump,
        constraint = account.trading_key == trading_key.key() @ QPerpsError::NotTradingKey)]
    pub account: Box<Account<'info, TraderAccount>>,
    #[account(mut, has_one = account, has_one = payer, close = payer,
        seeds = [POSITION_SEED, account.key().as_ref(), &position.seq.to_le_bytes()], bump = position.bump)]
    pub position: Box<Account<'info, Position>>,
    /// CHECK: receives the position rent back (checked by `has_one`).
    #[account(mut)]
    pub payer: UncheckedAccount<'info>,
    #[account(mut, seeds = [ASSET_SEED, &[position.asset]], bump = asset_market.bump)]
    pub asset_market: Box<Account<'info, AssetMarket>>,
    /// CHECK: Pyth PriceUpdateV2, validated in `oracle::read_pyth`.
    pub oracle: UncheckedAccount<'info>,
    #[account(mut, seeds = [COLLATERAL_VAULT_SEED], bump = market.vault_bumps[0])]
    pub collateral_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [POOL_VAULT_SEED], bump = market.vault_bumps[1])]
    pub pool_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [BUYBACK_VAULT_SEED], bump = market.vault_bumps[2])]
    pub buyback_vault: Box<Account<'info, TokenAccount>>,
    pub ticker_account: Option<Box<InterfaceAccount<'info, ITokenAccount>>>,
    pub ticker_mint: Option<Box<InterfaceAccount<'info, IMint>>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Liquidate<'info> {
    pub liquidator: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [ACCOUNT_SEED, account.first_pk_hash.as_ref()], bump = account.bump)]
    pub account: Box<Account<'info, TraderAccount>>,
    #[account(mut, has_one = account, has_one = payer, close = payer,
        seeds = [POSITION_SEED, account.key().as_ref(), &position.seq.to_le_bytes()], bump = position.bump)]
    pub position: Box<Account<'info, Position>>,
    /// CHECK: receives the position rent back (checked by `has_one`).
    #[account(mut)]
    pub payer: UncheckedAccount<'info>,
    #[account(mut, seeds = [ASSET_SEED, &[position.asset]], bump = asset_market.bump)]
    pub asset_market: Box<Account<'info, AssetMarket>>,
    /// CHECK: Pyth PriceUpdateV2, validated in `oracle::read_pyth`.
    pub oracle: UncheckedAccount<'info>,
    #[account(mut, seeds = [COLLATERAL_VAULT_SEED], bump = market.vault_bumps[0])]
    pub collateral_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [POOL_VAULT_SEED], bump = market.vault_bumps[1])]
    pub pool_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Accrue<'info> {
    #[account(seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut)]
    pub asset_market: Box<Account<'info, AssetMarket>>,
    #[account(seeds = [POOL_VAULT_SEED], bump = market.vault_bumps[1])]
    pub pool_vault: Box<Account<'info, TokenAccount>>,
}

#[derive(Accounts)]
pub struct BurnTicker<'info> {
    #[account(mut, seeds = [MARKET_SEED], bump = market.bump,
        constraint = market.ticker_set @ QPerpsError::TickerNotSet)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, address = market.ticker_mint)]
    pub ticker_mint: Box<InterfaceAccount<'info, IMint>>,
    #[account(mut, seeds = [BURN_VAULT_SEED], bump)]
    pub burn_vault: Box<InterfaceAccount<'info, ITokenAccount>>,
    pub ticker_token_program: Interface<'info, TokenInterface>,
}
