use anchor_lang::prelude::*;

#[error_code]
pub enum QPerpsError {
    #[msg("Only the deployer can call this")]
    Unauthorized,
    #[msg("Ticker mint is already set and frozen forever")]
    TickerAlreadySet,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("WOTS signature buffer: write out of bounds")]
    BufferOutOfBounds,
    #[msg("WOTS signature buffer belongs to another account")]
    BufferMismatch,
    #[msg("WOTS signature does not match the account key")]
    InvalidSignature,
    #[msg("Intent expired")]
    IntentExpired,
    #[msg("Intent expiry is too far in the future")]
    ExpiryTooFar,
    #[msg("No pending withdrawal")]
    NoPendingWithdrawal,
    #[msg("Recipient does not match the signed intent")]
    RecipientMismatch,
    #[msg("Insufficient free collateral")]
    InsufficientCollateral,
    #[msg("Signer is not the bound trading key")]
    NotTradingKey,
    #[msg("Trading is frozen: daily loss limit hit, re-enable with a WOTS signature")]
    TradingFrozen,
    #[msg("Position too small")]
    PositionTooSmall,
    #[msg("Leverage above 5x: collateral must be at least 20% of size")]
    LeverageTooHigh,
    #[msg("Open positions of this account would exceed the market limit")]
    PositionTooLarge,
    #[msg("Open interest cap for this side reached (50% of the pool)")]
    OpenInterestCap,
    #[msg("Position larger than the trading key limit")]
    UserPositionLimit,
    #[msg("Invalid side")]
    InvalidSide,
    #[msg("Unknown market")]
    InvalidAsset,
    #[msg("Oracle account is not this market's Pyth price account")]
    InvalidOracle,
    #[msg("Oracle price update is not fully verified")]
    OracleNotVerified,
    #[msg("Oracle feed id mismatch")]
    OracleFeedMismatch,
    #[msg("Oracle price is stale")]
    StalePrice,
    #[msg("Oracle confidence interval too wide")]
    PriceUncertain,
    #[msg("Oracle price is not positive")]
    InvalidPrice,
    #[msg("Invalid DEX pool account")]
    InvalidDexPool,
    #[msg("Pyth and DEX prices differ by more than 1%: new positions are paused until they converge")]
    DexPriceDeviation,
    #[msg("Position is not liquidatable")]
    NotLiquidatable,
    #[msg("Fee exemption accounts are invalid")]
    InvalidFeeExemption,
    #[msg("Pool withdrawal would leave the pool unable to cover open interest")]
    PoolReserved,
    #[msg("Ticker mint is not set")]
    TickerNotSet,
    #[msg("Market is close-only: new positions are paused, closing works")]
    CloseOnly,
    #[msg("Closing needs a Pyth price published after the position opened: refresh the oracle and retry")]
    PriceBeforeOpen,
    #[msg("Launch limits must be positive")]
    InvalidLimits,
}
