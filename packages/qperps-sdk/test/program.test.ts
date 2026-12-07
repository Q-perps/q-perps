/**
 * End-to-end program tests on LiteSVM. Build first: `anchor build` (default = mainnet build, DEX check on).
 */
import { beforeAll, describe, expect, test } from 'bun:test';
import { ComputeBudgetProgram, Keypair, PublicKey } from '@solana/web3.js';
import { WOTS_SIG_LEN, deriveKey, sign, verifyHashCount, withdrawIntentHash } from '@qperps/wots';
import {
  PROGRAM_ID,
  PYTH_SOL_USD_PRICE_ACCOUNT,
  PYTH_BTC_USD_PRICE_ACCOUNT,
  PYTH_ETH_USD_PRICE_ACCOUNT,
  BTC_USD_FEED_ID,
  ETH_USD_FEED_ID,
  ASSETS,
  Side,
  USD,
  WOTS_COMMIT_CU,
  borrowFee,
  pnl,
  projectedBorrowIndex,
} from '../src/index.ts';
import { existsSync } from 'node:fs';
import { Env, SO_PATH, expectError } from './env.ts';
import { journalKey, memoryJournal, planIntent } from '../src/journal.ts';

// The program binary comes from `anchor build` (target/ is not in git): skip on machines without it, e.g. a
// CI build, instead of failing.
const suite = existsSync(SO_PATH) ? describe : describe.skip;

const PRICE = 150n * USD;
const POOL = 1_000_000n * USD;
/** Test market limits: one account holds at most $2,000,000 open (above anything the other tests open), profit up to
 * 100% of size. The launch market uses $30. */
const MAX_POS = 2_000_000n * USD;
const MAX_PROFIT = 10_000n;
const oracle = PYTH_SOL_USD_PRICE_ACCOUNT;
const traderSeed = new Uint8Array(32).fill(11);
const teamSeed = new Uint8Array(32).fill(22);
const cu: Record<string, bigint> = {};

let env: Env;
let trading: Keypair;
let relayer: Keypair;
let account: PublicKey;
let funderUsdc: PublicKey;

function nonce(): bigint {
  return env.account(account).key.nonce;
}

function expiry(secs = 600n) {
  return env.now + secs;
}

function checkInvariant() {
  // every USDC owed to traders sits in the collateral vault
  expect(env.balance(env.pda.collateralVault)).toBe(env.market().collateralLiability);
}

async function bindTradingKey(key: PublicKey, maxPositionSize = 0n, dailyLossLimit = 0n) {
  const b = await env.client.buildSetTradingKey({
    seed: traderSeed,
    account,
    nonce: nonce(),
    tradingKey: key,
    maxPositionSize,
    dailyLossLimit,
    expiry: expiry(),
    authority: relayer.publicKey,
  });
  return env.sendGroups(b.groups, [relayer]);
}

async function open(side: Side, size: bigint, collateral: bigint, signer = trading, extra: object = {}) {
  const seq = env.account(account).positionSeq;
  const ix = await env.client.openPosition({
    tradingKey: signer.publicKey,
    account,
    seq,
    asset: 0,
    side,
    sizeUsd: size,
    collateral,
    ...extra,
  });
  cu.openPosition = env.send([ix], [signer]).computeUnitsConsumed();
  return env.pda.position(account, seq);
}

async function close(position: PublicKey, signer = trading) {
  const p = env.position(position);
  const ix = await env.client.closePosition({
    tradingKey: signer.publicKey,
    account,
    position,
    payer: p.payer,
    asset: p.asset,
  });
  const r = env.send([ix], [signer]);
  cu.closePosition = r.computeUnitsConsumed();
  return r;
}

beforeAll(async () => {
  if (!existsSync(SO_PATH)) return;
  env = new Env();
  env.setPrice(PRICE);
  trading = Keypair.generate();
  relayer = Keypair.generate();
  env.svm.airdrop(trading.publicKey, 10_000_000_000n);
  env.svm.airdrop(relayer.publicKey, 10_000_000_000n);
  funderUsdc = env.tokenAccount(env.funder.publicKey, env.usdcMint, 10_000_000n * USD);
});

suite('setup', () => {
  test('initialize only by the upgrade authority', async () => {
    const poolOwnerPkHash = deriveKey(teamSeed, 0, 'pool').pkHash;
    const stranger = Keypair.generate();
    env.svm.airdrop(stranger.publicKey, 10_000_000_000n);
    const bad = await env.client.initialize({
      deployer: stranger.publicKey,
      usdcMint: env.usdcMint,
      oracle,
      poolOwnerPkHash,
      maxAccountSizeUsd: MAX_POS,
      maxProfitBps: MAX_PROFIT,
      liveAssets: 3,
      maxPriceAge: 10,
    });
    expectError(() => env.send([bad], [stranger]), 'Unauthorized');

    const zero = await env.client.initialize({
      deployer: env.deployer.publicKey,
      usdcMint: env.usdcMint,
      oracle,
      poolOwnerPkHash,
      maxAccountSizeUsd: 0n,
      maxProfitBps: MAX_PROFIT,
      liveAssets: 3,
      maxPriceAge: 10,
    });
    expectError(() => env.send([zero], [env.deployer]), 'InvalidLimits');
    const tooMany = await env.client.initialize({
      deployer: env.deployer.publicKey,
      usdcMint: env.usdcMint,
      oracle,
      poolOwnerPkHash,
      maxAccountSizeUsd: MAX_POS,
      maxProfitBps: MAX_PROFIT,
      liveAssets: 4,
      maxPriceAge: 10,
    });
    expectError(() => env.send([tooMany], [env.deployer]), 'InvalidLimits');
    const ix = await env.client.initialize({
      deployer: env.deployer.publicKey,
      usdcMint: env.usdcMint,
      oracle,
      poolOwnerPkHash,
      maxAccountSizeUsd: MAX_POS,
      maxProfitBps: MAX_PROFIT,
      liveAssets: 3,
      maxPriceAge: 10,
    });
    env.send([ix], [env.deployer]);
    const m = env.market();
    expect(m.maxAccountSizeUsd).toBe(MAX_POS);
    expect(m.maxProfitBps).toBe(MAX_PROFIT);
    expect(m.liveAssets).toBe(3);
    expect(m.maxPriceAge).toBe(10n);
    expect(m.deployer.equals(env.deployer.publicKey)).toBe(true);
    expect(m.tickerSet).toBe(false);
    expect(m.oracle.equals(oracle)).toBe(true);
    // second init fails (account already in use)
    expectError(() => env.send([ix], [env.deployer]), 'already in use');
  });

  test('asset markets: deployer only, feed and oracle fixed in code', async () => {
    const stranger = Keypair.generate();
    env.svm.airdrop(stranger.publicKey, 10_000_000_000n);
    const strangerIx = await env.client.initAsset({ payer: stranger.publicKey, asset: 0 });
    expectError(() => env.send([strangerIx], [stranger]), 'Unauthorized');
    const payer = env.deployer;
    for (const a of ASSETS) env.send([await env.client.initAsset({ payer: payer.publicKey, asset: a.id })], [payer]);
    for (const a of ASSETS) {
      const am = env.assetMarket(a.id);
      expect(am.id).toBe(a.id);
      expect(am.oracle.equals(a.oracle)).toBe(true);
      expect(Buffer.from(am.feedId).toString('hex')).toBe(a.feedId);
    }
    await expect(
      (async () => env.send([await env.client.initAsset({ payer: payer.publicKey, asset: 3 })], [payer]))(),
    ).rejects.toThrow('InvalidAsset');
  });

  test('team seeds the pool (anyone may deposit into the pool)', async () => {
    env.send(
      [await env.client.depositPool({ depositor: env.funder.publicKey, from: funderUsdc, amount: POOL })],
      [env.funder],
    );
    expect(env.balance(env.pda.poolVault)).toBe(POOL);
  });

  test('set_token: deployer only, once', async () => {
    const stranger = Keypair.generate();
    env.svm.airdrop(stranger.publicKey, 10_000_000_000n);
    const bad = await env.client.setToken({ deployer: stranger.publicKey, tickerMint: env.tickerMint });
    expectError(() => env.send([bad], [stranger]), 'Unauthorized');
    env.send(
      [await env.client.setToken({ deployer: env.deployer.publicKey, tickerMint: env.tickerMint })],
      [env.deployer],
    );
    expect(env.market().tickerSet).toBe(true);
    expect(env.market().tickerMint.equals(env.tickerMint)).toBe(true);
    const again = await env.client.setToken({
      deployer: env.deployer.publicKey,
      tickerMint: Keypair.generate().publicKey,
    });
    expect(() => env.send([again], [env.deployer])).toThrow();
  });
});

suite('accounts and WOTS', () => {
  test('create keyless account from the seed file and deposit from any wallet', async () => {
    const first = deriveKey(traderSeed, 0).pkHash;
    env.send([await env.client.createAccount({ payer: env.funder.publicKey, firstPkHash: first })], [env.funder]);
    account = env.pda.account(first);
    expect(env.account(account).key.nonce).toBe(0n);
    env.send(
      [await env.client.deposit({ depositor: env.funder.publicKey, from: funderUsdc, account, amount: 20_000n * USD })],
      [env.funder],
    );
    expect(env.account(account).collateral).toBe(20_000n * USD);
    checkInvariant();
  });

  test('no trading key yet: cannot open', async () => {
    await expect(open(Side.Long, 100n * USD, 50n * USD)).rejects.toThrow('NotTradingKey');
  });

  test('bind trading key with a WOTS signature (measure CU of verification)', async () => {
    const b = await env.client.buildSetTradingKey({
      seed: traderSeed,
      account,
      nonce: 0n,
      tradingKey: trading.publicKey,
      maxPositionSize: 0n,
      dailyLossLimit: 0n,
      expiry: expiry(),
      authority: relayer.publicKey,
    });
    expect(b.signature.length).toBe(WOTS_SIG_LEN);
    expect(b.groups.length).toBe(3);
    // send the upload groups, then the verifying instruction alone to measure its CU
    const last = b.groups[2]!;
    env.sendGroups([b.groups[0]!, b.groups[1]!, last.slice(0, 2)], [relayer]);
    const r = env.send([ComputeBudgetProgram.setComputeUnitLimit({ units: WOTS_COMMIT_CU }), last[2]!], [relayer]);
    cu.setTradingKey = r.computeUnitsConsumed();
    const a = env.account(account);
    expect(a.tradingKey.equals(trading.publicKey)).toBe(true);
    expect(a.key.nonce).toBe(1n);
    expect(a.key.pkHash).toEqual(deriveKey(traderSeed, 1).pkHash);
    // buffer consumed and its rent returned
    expect(env.svm.getAccount(b.sigBuffer)?.lamports ?? 0).toBe(0);
  });

  test('replaying a used signature is rejected (key rotated)', async () => {
    const b = await env.client.buildSetTradingKey({
      seed: traderSeed,
      account,
      nonce: 0n, // stale nonce -> old key, old intent
      tradingKey: relayer.publicKey,
      maxPositionSize: 0n,
      dailyLossLimit: 0n,
      expiry: expiry(),
      authority: relayer.publicKey,
    });
    env.sendGroups(b.groups.slice(0, 2), [relayer]);
    expectError(() => env.send(b.groups[2]!, [relayer]), 'InvalidSignature');
    env.send([await env.client.closeSigBuffer({ authority: relayer.publicKey, wotsOwner: account })], [relayer]);
  });

  test('trading key cannot withdraw: no WOTS key -> InvalidSignature', async () => {
    const recipient = env.tokenAccount(trading.publicKey, env.usdcMint, 0n);
    // the trading key signs with keys from a seed it controls; the account only accepts its own key chain
    const b = await env.client.buildWithdraw({
      seed: new Uint8Array(32).fill(99),
      account,
      nonce: nonce(),
      amount: 1n * USD,
      recipient,
      expiry: expiry(),
      authority: trading.publicKey,
    });
    env.sendGroups(b.groups.slice(0, 2), [trading]);
    expectError(() => env.send(b.groups[2]!, [trading]), 'InvalidSignature');
    expectError(() => env.send(b.groups[3]!, [trading]), 'NoPendingWithdrawal');
    expect(env.balance(recipient)).toBe(0n);
  });
});

suite('trading', () => {
  test('risk checks on open', async () => {
    // leverage > 5x
    await expect(open(Side.Long, 1_000n * USD, 199n * USD)).rejects.toThrow('LeverageTooHigh');
    // above the account limit (sum of open positions)
    await expect(open(Side.Long, MAX_POS + USD, (MAX_POS + USD) / 5n + USD)).rejects.toThrow('PositionTooLarge');
    // below minimum
    await expect(open(Side.Long, USD - 1n, USD)).rejects.toThrow('PositionTooSmall');
    // signer is not the trading key
    await expect(open(Side.Long, 100n * USD, 50n * USD, relayer)).rejects.toThrow('NotTradingKey');
  });

  test('oracle guards: stale, uncertain, wrong feed, partial verification, DEX deviation', async () => {
    env.setPythPrice(PRICE, { age: 11n });
    await expect(open(Side.Long, 100n * USD, 50n * USD)).rejects.toThrow('StalePrice');
    env.setPythPrice(PRICE, { confBps: 101n });
    await expect(open(Side.Long, 100n * USD, 50n * USD)).rejects.toThrow('PriceUncertain');
    env.setPythPrice(PRICE, { feedId: 'ff'.repeat(32) });
    await expect(open(Side.Long, 100n * USD, 50n * USD)).rejects.toThrow('OracleFeedMismatch');
    env.setPythPrice(PRICE, { full: false });
    await expect(open(Side.Long, 100n * USD, 50n * USD)).rejects.toThrow('OracleNotVerified');
    env.setPythPrice(PRICE);
    env.setDexPrice((PRICE * 1012n) / 1000n); // +1.2%
    await expect(open(Side.Long, 100n * USD, 50n * USD)).rejects.toThrow('DexPriceDeviation');
    env.setDexPrice((PRICE * 1009n) / 1000n); // +0.9% is fine
    const p = await open(Side.Long, 100n * USD, 50n * USD);
    // closing ignores the DEX entirely
    env.setDexPrice(PRICE * 2n);
    await close(p);
    env.setPrice(PRICE);
    checkInvariant();
  });

  test('long: open, accrue borrow fee for 10h, close with profit', async () => {
    const size = 10_000n * USD;
    const coll = 5_000n * USD;
    const before = env.account(account).collateral;
    const buyback0 = env.balance(env.pda.buybackVault);
    const pool0 = env.balance(env.pda.poolVault);
    const p = await open(Side.Long, size, coll);
    const fee = size / 1000n; // 0.1%
    expect(env.account(account).collateral).toBe(before - coll - fee);
    expect(env.balance(env.pda.buybackVault) - buyback0).toBe(fee / 2n);
    expect(env.balance(env.pda.poolVault) - pool0).toBe(fee / 2n);
    expect(env.market().longOi).toBe(size);
    const pos = env.position(p);
    expect(pos.entryPrice).toBe(PRICE);

    env.advance(10n * 3600n);
    env.setPrice(165n * USD); // +10%
    const pool = env.balance(env.pda.poolVault);
    const idx = projectedBorrowIndex(env.assetMarket(0), Side.Long, pool, env.now);
    const borrow = borrowFee(size, pos.entryBorrowIndex, idx);
    // utilization = 10k / (pool / 2) ~ 2% -> 0.001% + 0.01% * 2% = 0.0012%/h -> 10h = 0.012% of 10k ~ 1.2 USDC
    // (pool is slightly above 1,000,000 because of earlier fees, so utilization is slightly below 2%)
    expect(borrow).toBeGreaterThan(1_199_000n);
    expect(borrow).toBeLessThanOrEqual(1_200_000n);
    const profit = pnl(Side.Long, size, PRICE, 165n * USD);
    expect(profit).toBe(1_000n * USD);
    const c1 = env.account(account).collateral;
    await close(p);
    expect(env.account(account).collateral).toBe(c1 + coll + profit - borrow - fee);
    expect(env.svm.getAccount(p)?.lamports ?? 0).toBe(0);
    expect(env.market().longOi).toBe(0n);
    checkInvariant();
  });

  test('short: close with loss, pool takes it', async () => {
    env.setPrice(PRICE);
    const size = 9_000n * USD;
    const coll = 4_500n * USD;
    const p = await open(Side.Short, size, coll);
    env.advance(60n);
    env.setPrice(160n * USD);
    const c1 = env.account(account).collateral;
    const pool1 = env.balance(env.pda.poolVault);
    const pos = env.position(p);
    const idx = projectedBorrowIndex(env.assetMarket(0), Side.Short, pool1, env.now);
    const borrow = borrowFee(size, pos.entryBorrowIndex, idx);
    const loss = -pnl(Side.Short, size, PRICE, 160n * USD); // 600
    expect(loss).toBe(600n * USD);
    const fee = size / 1000n;
    await close(p);
    expect(env.account(account).collateral).toBe(c1 + coll - loss - borrow - fee);
    expect(env.balance(env.pda.poolVault)).toBe(pool1 + loss + borrow + fee / 2n);
    checkInvariant();
  });

  test('close needs a price published after the open (no atomic open, push known update, close)', async () => {
    env.setPrice(PRICE);
    const p = await open(Side.Long, 1_000n * USD, 500n * USD);
    // An update older than the open (already known to the trader at open time) cannot settle the close.
    env.setPythPrice((PRICE * 11n) / 10n, { age: 5n });
    const pos = env.position(p);
    const ix = await env.client.closePosition({
      tradingKey: trading.publicKey,
      account,
      position: p,
      payer: pos.payer,
      asset: pos.asset,
    });
    expectError(() => env.send([ix], [trading]), 'PriceBeforeOpen');
    env.setPrice(PRICE);
    await close(p);
    expect(env.svm.getAccount(p)?.lamports ?? 0).toBe(0);
    checkInvariant();
  });

  test('account limit counts every open position, both sides, and frees on close', async () => {
    env.setPrice(PRICE);
    const base = env.account(account).openSize;
    const a = await open(Side.Long, 1_000n * USD, 500n * USD);
    const b = await open(Side.Short, 2_000n * USD, 1_000n * USD);
    expect(env.account(account).openSize).toBe(base + 3_000n * USD);
    // the next position would pass the limit only by the sum: refused
    const room = MAX_POS - env.account(account).openSize;
    await expect(open(Side.Long, room + USD, room)).rejects.toThrow('PositionTooLarge');
    await close(a);
    await close(b);
    expect(env.account(account).openSize).toBe(base);
    checkInvariant();
  });

  test('profit is capped at 100% of size, losses are not', async () => {
    env.setPrice(PRICE);
    const p = await open(Side.Long, 1_000n * USD, 500n * USD);
    const before = env.account(account).collateral;
    // price x3: raw PnL +$2,000, paid +$1,000 (100% of size)
    env.setPrice(PRICE * 3n);
    await close(p);
    const got = env.account(account).collateral - before;
    expect(got).toBeLessThanOrEqual(1_500n * USD);
    expect(got).toBeGreaterThan(1_498n * USD); // minus the 0.1% fee and a little borrow
    env.setPrice(PRICE);
    checkInvariant();
  });

  test('OI cap per side = 50% of pool', async () => {
    env.setPrice(PRICE);
    // fill longs up to the cap with a second funded account would be long; emulate by checking the math path:
    // pool ~1,000,000 -> cap ~500,000; 2% max position 20,000 -> 25 positions. Open 24 x 20k, then the 26th fails.
    env.send(
      [
        await env.client.deposit({
          depositor: env.funder.publicKey,
          from: funderUsdc,
          account,
          amount: 600_000n * USD,
        }),
      ],
      [env.funder],
    );
    const opened: PublicKey[] = [];
    const pool = env.balance(env.pda.poolVault);
    const cap = pool / 2n;
    const size = (pool * 200n) / 10_000n; // exactly 2% of the pool
    let err = '';
    for (let i = 0; i < 30; i++) {
      try {
        opened.push(await open(Side.Long, size, (size + 1n) / 2n));
      } catch (e) {
        err = String(e);
        break;
      }
    }
    expect(err).toContain('OpenInterestCap');
    expect(env.market().longOi).toBeLessThanOrEqual(cap);
    expect(opened.length).toBe(25);
    expect(env.market().longOi + size).toBeGreaterThan(cap);
    for (const p of opened) await close(p);
    expect(env.market().longOi).toBe(0n);
    checkInvariant();
  });

  test('BTC and ETH: own oracle, 5x leverage, shared pool, OI totals across assets', async () => {
    env.setPrice(PRICE);
    const BTC = 60_000n * USD;
    env.setPythPrice(BTC, { account: PYTH_BTC_USD_PRICE_ACCOUNT, feedId: BTC_USD_FEED_ID });
    env.setPythPrice(3_000n * USD, { account: PYTH_ETH_USD_PRICE_ACCOUNT, feedId: ETH_USD_FEED_ID });
    // the SOL account is refused for BTC, and so is a BTC account with the SOL feed
    await expect(
      open(Side.Long, 1_000n * USD, 200n * USD, trading, { asset: 1, oracle: PYTH_SOL_USD_PRICE_ACCOUNT }),
    ).rejects.toThrow('InvalidOracle');
    env.setPythPrice(BTC, { account: PYTH_BTC_USD_PRICE_ACCOUNT });
    await expect(open(Side.Long, 1_000n * USD, 200n * USD, trading, { asset: 1 })).rejects.toThrow(
      'OracleFeedMismatch',
    );
    env.setPythPrice(BTC, { account: PYTH_BTC_USD_PRICE_ACCOUNT, feedId: BTC_USD_FEED_ID });
    // 5x on BTC with the DEX account far off: the DEX check is SOL-only
    env.setDexPrice(PRICE * 3n);
    const size = 10_000n * USD;
    const p = await open(Side.Long, size, 2_000n * USD, trading, { asset: 1 });
    const pe = await open(Side.Short, 3_000n * USD, 600n * USD, trading, { asset: 2 });
    env.setPrice(PRICE);
    expect(env.position(p).asset).toBe(1);
    expect(env.position(p).entryPrice).toBe(BTC);
    expect(env.assetMarket(1).longOi).toBe(size);
    expect(env.assetMarket(2).shortOi).toBe(3_000n * USD);
    expect(env.assetMarket(0).longOi).toBe(0n);
    expect(env.market().longOi).toBe(size);
    expect(env.market().shortOi).toBe(3_000n * USD);
    // BTC +5% -> +500 on 10k
    env.advance(60n);
    env.setPythPrice((BTC * 105n) / 100n, { account: PYTH_BTC_USD_PRICE_ACCOUNT, feedId: BTC_USD_FEED_ID });
    env.setPythPrice(3_000n * USD, { account: PYTH_ETH_USD_PRICE_ACCOUNT, feedId: ETH_USD_FEED_ID });
    const c1 = env.account(account).collateral;
    await close(p);
    const gained = env.account(account).collateral - c1;
    expect(gained).toBeGreaterThan(2_000n * USD + 489n * USD);
    expect(gained).toBeLessThan(2_000n * USD + 500n * USD);
    await close(pe);
    expect(env.market().longOi).toBe(0n);
    expect(env.market().shortOi).toBe(0n);
    expect(env.assetMarket(1).longOi).toBe(0n);
    checkInvariant();
  });

  test('liquidation below 10% maintenance margin (permissionless)', async () => {
    env.setPrice(PRICE);
    const size = 10_000n * USD;
    const coll = 5_000n * USD;
    const p = await open(Side.Long, size, coll);
    const bot = Keypair.generate();
    env.svm.airdrop(bot.publicKey, 1_000_000_000n);
    const liq = async () =>
      env.send(
        [
          await env.client.liquidate({
            liquidator: bot.publicKey,
            account,
            position: p,
            payer: trading.publicKey,
            asset: 0,
          }),
        ],
        [bot],
      );
    await expect(liq()).rejects.toThrow('NotLiquidatable');
    // equity at $90: 5000 - 4000 = 1000 = maintenance -> still safe; at $89 it is liquidatable
    env.setPrice(90n * USD);
    await expect(liq()).rejects.toThrow('NotLiquidatable');
    env.setPrice(85n * USD);
    const pool = env.balance(env.pda.poolVault);
    const rent0 = env.svm.getBalance(trading.publicKey)!;
    await liq();
    expect(env.balance(env.pda.poolVault)).toBe(pool + coll);
    expect(env.svm.getAccount(p)?.lamports ?? 0).toBe(0);
    expect(env.svm.getBalance(trading.publicKey)! > rent0).toBe(true); // rent back to the payer
    expect(env.market().longOi).toBe(0n);
    checkInvariant();
  });

  test('ticker holders (>= 0.1% supply) pay no platform fee', async () => {
    env.setPrice(PRICE);
    const supply = env.mintSupply(env.tickerMint);
    const holder = env.tokenAccount(trading.publicKey, env.tickerMint, supply / 1000n);
    const small = env.tokenAccount(trading.publicKey, env.tickerMint, supply / 1000n - 1n);
    const size = 1_000n * USD;
    let c = env.account(account).collateral;
    const p1 = await open(Side.Long, size, 500n * USD, trading, { tickerAccount: small, tickerMint: env.tickerMint });
    expect(env.account(account).collateral).toBe(c - 500n * USD - size / 1000n);
    c = env.account(account).collateral;
    const p2 = await open(Side.Long, size, 500n * USD, trading, { tickerAccount: holder, tickerMint: env.tickerMint });
    expect(env.account(account).collateral).toBe(c - 500n * USD);
    // a ticker account owned by someone else does not count
    const foreign = env.tokenAccount(relayer.publicKey, env.tickerMint, supply / 100n);
    await expect(
      open(Side.Long, size, 500n * USD, trading, { tickerAccount: foreign, tickerMint: env.tickerMint }),
    ).rejects.toThrow('InvalidFeeExemption');
    await close(p1);
    await close(p2);
    checkInvariant();
  });
});

suite('trading key limits', () => {
  test('max position size and daily loss limit freeze; WOTS re-enables', async () => {
    env.setPrice(PRICE);
    await bindTradingKey(trading.publicKey, 5_000n * USD, 100n * USD);
    await expect(open(Side.Long, 5_001n * USD, 3_000n * USD)).rejects.toThrow('UserPositionLimit');
    const keep = await open(Side.Short, 1_000n * USD, 500n * USD);
    const p = await open(Side.Long, 5_000n * USD, 2_500n * USD);
    env.setPrice(145n * USD); // -3.33% on 5,000 = -166 > 100 limit
    await close(p);
    const a = env.account(account);
    expect(a.frozen).toBe(true);
    expect(a.lossToday > 100n * USD).toBe(true);
    await expect(open(Side.Long, 1_000n * USD, 500n * USD)).rejects.toThrow('TradingFrozen');
    // closing is always allowed, even while frozen
    await close(keep);
    // one WOTS signature unfreezes (and could rotate the trading key)
    await bindTradingKey(trading.publicKey, 0n, 0n);
    expect(env.account(account).frozen).toBe(false);
    const p2 = await open(Side.Long, 1_000n * USD, 500n * USD);
    await close(p2);
    checkInvariant();
  });

  test('disabling the trading key blocks it', async () => {
    await bindTradingKey(PublicKey.default);
    await expect(open(Side.Long, 1_000n * USD, 500n * USD)).rejects.toThrow('NotTradingKey');
    await bindTradingKey(trading.publicKey);
  });
});

suite('withdrawals (WOTS commit / execute)', () => {
  test('happy path, CU measured, relayer submits', async () => {
    const recipient = env.tokenAccount(Keypair.generate().publicKey, env.usdcMint, 0n);
    const n = nonce();
    const amount = 1_234n * USD;
    const b = await env.client.buildWithdraw({
      seed: traderSeed,
      account,
      nonce: n,
      amount,
      recipient,
      expiry: expiry(),
      authority: relayer.publicKey,
    });
    expect(b.groups.length).toBe(4);
    const commitGroup = b.groups[2]!;
    env.sendGroups([b.groups[0]!, b.groups[1]!, commitGroup.slice(0, 2)], [relayer]);
    const r = env.send(
      [ComputeBudgetProgram.setComputeUnitLimit({ units: WOTS_COMMIT_CU }), commitGroup[2]!],
      [relayer],
    );
    cu.commitWithdraw = r.computeUnitsConsumed();
    const a = env.account(account);
    expect(a.key.nonce).toBe(n + 1n);
    expect(a.pending.active).toBe(true);
    expect(a.pending.amount).toBe(amount);
    const c = a.collateral;
    const ex = env.send(b.groups[3]!, [relayer]);
    cu.executeWithdraw = ex.computeUnitsConsumed();
    expect(env.balance(recipient)).toBe(amount);
    expect(env.account(account).collateral).toBe(c - amount);
    expect(env.account(account).pending.active).toBe(false);
    // execute twice -> nothing pending
    expectError(() => env.send(b.groups[3]!, [relayer]), 'NoPendingWithdrawal');
    checkInvariant();
  });

  test('full 4-transaction flow as the SDK builds it', async () => {
    const recipient = env.tokenAccount(Keypair.generate().publicKey, env.usdcMint, 0n);
    const b = await env.client.buildWithdraw({
      seed: traderSeed,
      account,
      nonce: nonce(),
      amount: 10n * USD,
      recipient,
      expiry: expiry(),
      authority: env.funder.publicKey,
    });
    env.sendGroups(b.groups, [env.funder]);
    expect(env.balance(recipient)).toBe(10n * USD);
  });

  test('replay of an executed withdrawal is rejected', async () => {
    const recipient = env.tokenAccount(Keypair.generate().publicKey, env.usdcMint, 0n);
    const n = nonce();
    const params = {
      seed: traderSeed,
      account,
      nonce: n,
      amount: 5n * USD,
      recipient,
      expiry: expiry(),
      authority: relayer.publicKey,
    };
    const b = await env.client.buildWithdraw(params);
    env.sendGroups(b.groups, [relayer]);
    // same signed intent again
    const again = await env.client.buildWithdraw(params);
    env.sendGroups(again.groups.slice(0, 2), [relayer]);
    expectError(() => env.send(again.groups[2]!, [relayer]), 'InvalidSignature');
    env.send([await env.client.closeSigBuffer({ authority: relayer.publicKey, wotsOwner: account })], [relayer]);
    expect(env.balance(recipient)).toBe(5n * USD);
  });

  test('tampered intent (amount / recipient changed after signing) is rejected', async () => {
    const recipient = env.tokenAccount(Keypair.generate().publicKey, env.usdcMint, 0n);
    const n = nonce();
    const exp = expiry();
    const next = deriveKey(traderSeed, Number(n) + 1).pkHash;
    const msg = withdrawIntentHash({
      programId: PROGRAM_ID.toBytes(),
      target: account.toBytes(),
      nonce: n,
      amount: 1n * USD,
      recipient: recipient.toBytes(),
      expiry: exp,
      nextPkHash: next,
    });
    const sig = sign(deriveKey(traderSeed, Number(n)), msg);
    const attacker = Keypair.generate().publicKey;
    const commit = await env.client.commitWithdraw({
      authority: relayer.publicKey,
      account,
      amount: 1_000n * USD,
      recipient: attacker,
      expiry: exp,
      nextPkHash: next,
    });
    const up = await env.client.sigUploadGroups(relayer.publicKey, account, sig, [commit]);
    env.sendGroups(up.groups.slice(0, 2), [relayer]);
    expectError(() => env.send(up.groups[2]!, [relayer]), 'InvalidSignature');
    // a corrupted signature byte also fails
    const bad = sig.slice();
    bad[2000]! ^= 0xff;
    const good = await env.client.commitWithdraw({
      authority: relayer.publicKey,
      account,
      amount: 1n * USD,
      recipient,
      expiry: exp,
      nextPkHash: next,
    });
    env.send(
      [
        await env.client.writeSigBuffer({
          authority: relayer.publicKey,
          wotsOwner: account,
          offset: 1800,
          data: bad.subarray(1800),
        }),
      ],
      [relayer],
    );
    expectError(
      () => env.send([ComputeBudgetProgram.setComputeUnitLimit({ units: WOTS_COMMIT_CU }), good], [relayer]),
      'InvalidSignature',
    );
    env.send([await env.client.closeSigBuffer({ authority: relayer.publicKey, wotsOwner: account })], [relayer]);
    expect(nonce()).toBe(n); // nothing rotated
  });

  test('expired intent at commit only retires the key; expired pending is refused at execute', async () => {
    const recipient = env.tokenAccount(Keypair.generate().publicKey, env.usdcMint, 0n);
    const n0 = nonce();
    const c0 = env.account(account).collateral;
    const past = await env.client.buildWithdraw({
      seed: traderSeed,
      account,
      nonce: n0,
      amount: 1n * USD,
      recipient,
      expiry: env.now - 1n,
      authority: relayer.publicKey,
    });
    // The commit verifies the signature and burns key n0, nothing else: no pending withdrawal, collateral intact.
    env.sendGroups(past.groups.slice(0, 3), [relayer]);
    expect(nonce()).toBe(n0 + 1n);
    expect(env.account(account).pending.active).toBe(false);
    expect(env.account(account).collateral).toBe(c0);
    expectError(() => env.send(past.groups[3]!, [relayer]), 'NoPendingWithdrawal');

    const ok = await env.client.buildWithdraw({
      seed: traderSeed,
      account,
      nonce: nonce(),
      amount: 1n * USD,
      recipient,
      expiry: env.now + 60n,
      authority: relayer.publicKey,
    });
    env.sendGroups(ok.groups.slice(0, 3), [relayer]);
    env.advance(61n);
    expectError(() => env.send(ok.groups[3]!, [relayer]), 'IntentExpired');
    expect(env.balance(recipient)).toBe(0n);
  });

  test('journal: an interrupted withdrawal is never re-signed with another intent under the same key', async () => {
    const store = memoryJournal();
    const owner = account.toBase58();
    const recipient = env.tokenAccount(Keypair.generate().publicKey, env.usdcMint, 0n);
    const n0 = nonce();
    const req = (amount: bigint) => ({
      owner,
      nonce: n0,
      kind: 'withdraw' as const,
      params: { amount: `${amount}`, recipient: recipient.toBase58() },
    });
    const first = planIntent(store, req(1n * USD), env.now, 60n);
    expect(first.action).toBe('sign');
    const built = await env.client.buildWithdraw({
      seed: traderSeed,
      account,
      nonce: n0,
      amount: 1n * USD,
      recipient,
      expiry: BigInt(first.record.expiry),
      authority: relayer.publicKey,
    });
    // Uploads land, the commit never does: the signature for key n0 is public now.
    env.sendGroups(built.groups.slice(0, 2), [relayer]);
    env.send([await env.client.closeSigBuffer({ authority: relayer.publicKey, wotsOwner: account })], [relayer]);
    // Same request again: the exact recorded intent, so the same signature bytes.
    const again = planIntent(store, req(1n * USD), env.now, 60n);
    expect(again.action).toBe('sign');
    expect(again.record.expiry).toBe(first.record.expiry);
    const rebuilt = await env.client.buildWithdraw({
      seed: traderSeed,
      account,
      nonce: n0,
      amount: 1n * USD,
      recipient,
      expiry: BigInt(again.record.expiry),
      authority: relayer.publicKey,
    });
    expect(Buffer.from(rebuilt.signature).equals(Buffer.from(built.signature))).toBe(true);
    // A different amount while the old intent is live: refused, nothing gets signed.
    expect(planIntent(store, req(2n * USD), env.now, 60n).action).toBe('blocked');
    // After expiry the old intent is committed as is: the key is retired, then the next key signs.
    env.advance(61n);
    const plan = planIntent(store, req(2n * USD), env.now, 60n);
    expect(plan.action).toBe('burn');
    const burn = await env.client.buildWithdraw({
      seed: traderSeed,
      account,
      nonce: n0,
      amount: BigInt(plan.record.params.amount!),
      recipient,
      expiry: BigInt(plan.record.expiry),
      authority: relayer.publicKey,
    });
    env.sendGroups(burn.groups.slice(0, 3), [relayer]);
    expect(nonce()).toBe(n0 + 1n);
    expect(env.balance(recipient)).toBe(0n);
    const next = planIntent(store, { ...req(2n * USD), nonce: n0 + 1n }, env.now, 60n);
    expect(next.action).toBe('sign');
    expect(store.data.has(journalKey(owner, n0))).toBe(false);
  });

  test('WOTS verify CU over many random intents', async () => {
    const samples: { cu: bigint; hashes: number }[] = [];
    for (let i = 0; i < 24; i++) {
      const recipient = env.tokenAccount(Keypair.generate().publicKey, env.usdcMint, 0n);
      const b = await env.client.buildWithdraw({
        seed: traderSeed,
        account,
        nonce: nonce(),
        amount: BigInt(1 + i),
        recipient,
        expiry: expiry(),
        authority: relayer.publicKey,
      });
      const g = b.groups[2]!;
      env.sendGroups([b.groups[0]!, b.groups[1]!, g.slice(0, 2)], [relayer]);
      const r = env.send([ComputeBudgetProgram.setComputeUnitLimit({ units: WOTS_COMMIT_CU }), g[2]!], [relayer]);
      env.send(b.groups[3]!, [relayer]);
      samples.push({ cu: r.computeUnitsConsumed(), hashes: verifyHashCount(b.msgHash) });
    }
    const cus = samples.map((s) => Number(s.cu)).sort((a, b) => a - b);
    cu.commitMin = BigInt(cus[0]!);
    cu.commitMax = BigInt(cus[cus.length - 1]!);
    cu.commitAvg = BigInt(Math.round(cus.reduce((a, b) => a + b, 0) / cus.length));
    // per-hash cost from a linear fit of two extremes
    const lo = samples.reduce((a, b) => (a.hashes < b.hashes ? a : b));
    const hi = samples.reduce((a, b) => (a.hashes > b.hashes ? a : b));
    if (hi.hashes > lo.hashes) cu.perSha256 = (hi.cu - lo.cu) / BigInt(hi.hashes - lo.hashes);
    // worst case (all-zero digest, 1006 hashes) must still fit the commit CU limit
    expect(Number(lo.cu) + (1006 - lo.hashes) * Number(cu.perSha256 ?? 120n)).toBeLessThan(WOTS_COMMIT_CU);
    checkInvariant();
  });

  test('cannot withdraw more than free collateral', async () => {
    const recipient = env.tokenAccount(Keypair.generate().publicKey, env.usdcMint, 0n);
    const b = await env.client.buildWithdraw({
      seed: traderSeed,
      account,
      nonce: nonce(),
      amount: env.account(account).collateral + 1n,
      recipient,
      expiry: expiry(),
      authority: relayer.publicKey,
    });
    env.sendGroups(b.groups.slice(0, 3), [relayer]);
    expectError(() => env.send(b.groups[3]!, [relayer]), 'InsufficientCollateral');
  });
});

suite('team pool', () => {
  test('pool withdrawal only via the pool owner WOTS key, keeps OI covered', async () => {
    env.setPrice(PRICE);
    const team = env.tokenAccount(env.funder.publicKey, env.usdcMint, 0n);
    // a trader account key cannot sign for the pool
    const wrong = await env.client.buildWithdraw({
      seed: traderSeed,
      account: env.pda.poolOwner,
      nonce: 0n,
      amount: 1n * USD,
      recipient: team,
      expiry: expiry(),
      authority: relayer.publicKey,
      label: 'pool',
    });
    env.sendGroups(wrong.groups.slice(0, 2), [relayer]);
    expectError(() => env.send(wrong.groups[2]!, [relayer]), 'InvalidSignature');
    env.send(
      [await env.client.closeSigBuffer({ authority: relayer.publicKey, wotsOwner: env.pda.poolOwner })],
      [relayer],
    );

    // open interest reserves part of the pool
    const p = await open(Side.Long, 20_000n * USD, 10_000n * USD);
    const pool = env.balance(env.pda.poolVault);
    const tooMuch = await env.client.buildWithdraw({
      seed: teamSeed,
      account: env.pda.poolOwner,
      nonce: 0n,
      amount: pool - 39_999n * USD, // leaves < 2 * 20,000 OI
      recipient: team,
      expiry: expiry(),
      authority: relayer.publicKey,
      label: 'pool',
    });
    env.sendGroups(tooMuch.groups.slice(0, 3), [relayer]);
    expectError(() => env.send(tooMuch.groups[3]!, [relayer]), 'PoolReserved');
    await close(p);

    const amount = 100_000n * USD;
    const b = await env.client.buildWithdraw({
      seed: teamSeed,
      account: env.pda.poolOwner,
      nonce: env.poolOwner().key.nonce,
      amount,
      recipient: team,
      expiry: expiry(),
      authority: relayer.publicKey,
      label: 'pool',
    });
    const p0 = env.balance(env.pda.poolVault);
    env.sendGroups(b.groups, [relayer]);
    expect(env.balance(team)).toBe(amount);
    expect(env.balance(env.pda.poolVault)).toBe(p0 - amount);
    expect(env.poolOwner().key.nonce).toBe(2n);
  });

  test('close-only: team key pauses new positions, closing still works, the switch turns back', async () => {
    env.setPrice(PRICE);
    const p = await open(Side.Long, 1_000n * USD, 500n * USD);
    // a trader key cannot flip the switch
    const wrong = await env.client.buildSetCloseOnly({
      seed: traderSeed,
      nonce: env.poolOwner().key.nonce,
      enabled: true,
      expiry: expiry(),
      authority: relayer.publicKey,
    });
    env.sendGroups(wrong.groups.slice(0, -1), [relayer]);
    expectError(() => env.send(wrong.groups.at(-1)!, [relayer]), 'InvalidSignature');
    env.send(
      [await env.client.closeSigBuffer({ authority: relayer.publicKey, wotsOwner: env.pda.poolOwner })],
      [relayer],
    );

    const nonce = env.poolOwner().key.nonce;
    const on = await env.client.buildSetCloseOnly({
      seed: teamSeed,
      nonce,
      enabled: true,
      expiry: expiry(),
      authority: relayer.publicKey,
    });
    env.sendGroups(on.groups, [relayer]);
    expect(env.market().closeOnly).toBe(1n);
    expect(env.poolOwner().key.nonce).toBe(nonce + 1n);
    await expect(open(Side.Short, 1_000n * USD, 500n * USD)).rejects.toThrow('CloseOnly');
    await close(p); // closing keeps working

    const off = await env.client.buildSetCloseOnly({
      seed: teamSeed,
      nonce: nonce + 1n,
      enabled: false,
      expiry: expiry(),
      authority: relayer.publicKey,
    });
    env.sendGroups(off.groups, [relayer]);
    expect(env.market().closeOnly).toBe(0n);
    await close(await open(Side.Short, 1_000n * USD, 500n * USD));
  });
});

suite('buyback and burn', () => {
  test('burn_ticker burns everything in the program burn vault', async () => {
    const supply = env.mintSupply(env.tickerMint);
    // stand-in for the future swap route: tickers land in the burn vault
    env.tokenAccount(env.pda.market, env.tickerMint, 5_000n * USD, env.pda.burnVault);
    env.send([await env.client.burnTicker({ tickerMint: env.tickerMint })], [env.funder]);
    expect(env.mintSupply(env.tickerMint)).toBe(supply - 5_000n * USD);
    expect(env.balance(env.pda.burnVault)).toBe(0n);
    expect(env.market().totalBurned).toBe(5_000n * USD);
    await expect(
      env.client.burnTicker({ tickerMint: env.tickerMint }).then((ix) => env.send([ix], [env.funder])),
    ).rejects.toThrow('ZeroAmount');
    expect(env.balance(env.pda.buybackVault)).toBe(env.market().totalFeesBuyback);
  });

  test('report', () => {
    console.log('\nCU:', Object.fromEntries(Object.entries(cu).map(([k, v]) => [k, Number(v)])));
    console.log('WOTS signature bytes:', WOTS_SIG_LEN);
  });
});
