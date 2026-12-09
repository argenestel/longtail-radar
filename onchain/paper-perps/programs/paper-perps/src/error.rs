use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("The signer is not authorized for this account")]
    Unauthorized,
    #[msg("The trader belongs to a different market")]
    WrongMarket,
    #[msg("The price must be positive")]
    InvalidPrice,
    #[msg("The spread and maintenance margin must be below 10,000 bps")]
    InvalidMarketConfig,
    #[msg("The mark update moves more than the per-update sanity bound")]
    MarkMoveTooLarge,
    #[msg("Mark updates must have a strictly increasing publish time")]
    StalePublishTime,
    #[msg("The mark price is stale; wait for the price relayer")]
    StaleMark,
    #[msg("A faucet claim cannot exceed 10,000 dUSDC")]
    FaucetTooLarge,
    #[msg("This wallet claimed from the faucet recently")]
    FaucetCooldown,
    #[msg("Insufficient collateral")]
    InsufficientCollateral,
    #[msg("Equity is below the initial margin requirement")]
    InsufficientMargin,
    #[msg("Order side must be 0 (buy) or 1 (sell)")]
    InvalidSide,
    #[msg("Order size must be positive")]
    InvalidSize,
    #[msg("Reduce-only orders must oppose the position and fit within its size")]
    InvalidReduceOnly,
    #[msg("The fill price is worse than the order's limit")]
    LimitPriceExceeded,
    #[msg("Stop kind must be 1 (stop-loss) or 2 (take-profit)")]
    InvalidStopKind,
    #[msg("The native stop is inactive, flat, or has not reached its trigger")]
    NotTriggered,
    #[msg("The trader is above maintenance margin")]
    NotLiquidatable,
    #[msg("The arithmetic result is out of range")]
    MathOverflow,
    #[msg("The session TTL exceeds seven days of slots")]
    SessionTtlTooLong,
    #[msg("The session fee top-up cannot exceed 0.02 SOL")]
    SessionTopUpTooLarge,
    #[msg("The trading session has expired")]
    SessionExpired,
    #[msg("The order size exceeds the session's per-order cap")]
    SessionOrderTooLarge,
    #[msg("The session TTL must be at least 150 slots")]
    SessionTtlTooShort,
    #[msg("The session key must be a system-owned account with no data")]
    InvalidSessionKey,
    #[msg("The session fee top-up must leave the key rent-exempt with room for fees")]
    SessionTopUpBelowRentMinimum,
    #[msg("Only one order per slot is allowed for this session")]
    SessionRateLimited,
    #[msg("The order size exceeds the session's remaining lots budget")]
    SessionBudgetExhausted,
    #[msg("The session cannot trade while a private stop is active")]
    SessionStopActive,
}
