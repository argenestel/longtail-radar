use anchor_lang::prelude::*;

use crate::{error::ErrorCode, math, state::*, REDUCE_ONLY};

pub(crate) const LIQUIDATION_PENALTY_BPS: i128 = 50;

#[derive(Clone, Copy)]
pub(crate) enum Side {
    Buy = 0,
    Sell = 1,
}

impl Side {
    pub(crate) fn parse(side: u8) -> Result<Self> {
        match side {
            0 => Ok(Self::Buy),
            1 => Ok(Self::Sell),
            _ => err!(ErrorCode::InvalidSide),
        }
    }

    pub(crate) fn fill_price(self, market: &Market) -> Result<u64> {
        math::price_with_bps(
            market.mark_price,
            market.half_spread_bps,
            matches!(self, Self::Buy),
        )
        .ok_or_else(|| error!(ErrorCode::MathOverflow))
    }

    pub(crate) fn adverse_move(self, price: u64, reference: u64) -> u64 {
        match self {
            Self::Buy => price.saturating_sub(reference),
            Self::Sell => reference.saturating_sub(price),
        }
    }
}

pub(crate) fn within_bps(delta: u64, reference: u64, bps: u16) -> Result<bool> {
    let scaled_delta = i128::from(delta)
        .checked_mul(i128::from(math::BPS_DENOMINATOR))
        .ok_or(ErrorCode::MathOverflow)?;
    let bound = i128::from(reference)
        .checked_mul(i128::from(bps))
        .ok_or(ErrorCode::MathOverflow)?;
    Ok(scaled_delta <= bound)
}

pub(crate) fn require_initial_margin(
    collateral: u64,
    base_lots: i64,
    entry_price: u64,
    mark_price: u64,
) -> Result<()> {
    let sufficient = math::has_margin(
        collateral,
        base_lots,
        entry_price,
        mark_price,
        math::INITIAL_MARGIN_BPS,
    )
    .ok_or(ErrorCode::MathOverflow)?;
    require!(sufficient, ErrorCode::InsufficientMargin);
    Ok(())
}

pub(crate) fn execute_market_order(
    market: &Market,
    trader: &mut Account<Trader>,
    side: u8,
    lots: u64,
    price_limit: u64,
    flags: u8,
    slot: u64,
) -> Result<()> {
    market.require_fresh(slot)?;
    let side = Side::parse(side)?;
    let fill_price = side.fill_price(market)?;
    require!(side.adverse_move(fill_price, price_limit) == 0, ErrorCode::LimitPriceExceeded);
    execute_trade(market, trader, side, lots, fill_price, flags & REDUCE_ONLY != 0)
}

pub(crate) fn execute_trade(
    market: &Market,
    trader: &mut Account<Trader>,
    side: Side,
    lots: u64,
    fill_price: u64,
    reduce_only: bool,
) -> Result<()> {
    require!(lots > 0, ErrorCode::InvalidSize);

    let old_lots = trader.base_lots;
    let old_size = old_lots.unsigned_abs();
    let direction: i128 = match side {
        Side::Buy => 1,
        Side::Sell => -1,
    };
    let opposes_position = i128::from(old_lots.signum()) == -direction;
    if reduce_only {
        require!(
            opposes_position && lots <= old_size,
            ErrorCode::InvalidReduceOnly
        );
    }

    let delta = i128::from(lots)
        .checked_mul(direction)
        .ok_or(ErrorCode::MathOverflow)?;
    let new_lots = i128::from(old_lots)
        .checked_add(delta)
        .and_then(|value| i64::try_from(value).ok())
        .ok_or(ErrorCode::MathOverflow)?;

    let mut collateral = trader.collateral;
    let mut realized_pnl = trader.realized_pnl;
    let entry_price = if opposes_position {
        let closed_lots = i128::from(lots.min(old_size))
            .checked_mul(i128::from(old_lots.signum()))
            .and_then(|value| i64::try_from(value).ok())
            .ok_or(ErrorCode::MathOverflow)?;
        let pnl = math::pnl(closed_lots, trader.entry_price, fill_price)
            .ok_or(ErrorCode::MathOverflow)?;
        collateral = i128::from(collateral)
            .checked_add(pnl)
            .ok_or(ErrorCode::MathOverflow)?
            .try_into()
            .map_err(|_| {
                if pnl < 0 {
                    ErrorCode::InsufficientCollateral
                } else {
                    ErrorCode::MathOverflow
                }
            })?;
        realized_pnl = i128::from(realized_pnl)
            .checked_add(pnl)
            .and_then(|value| i64::try_from(value).ok())
            .ok_or(ErrorCode::MathOverflow)?;

        match lots.cmp(&old_size) {
            std::cmp::Ordering::Less => trader.entry_price,
            std::cmp::Ordering::Equal => 0,
            std::cmp::Ordering::Greater => fill_price,
        }
    } else {
        math::weighted_entry(old_size, trader.entry_price, lots, fill_price)
            .ok_or(ErrorCode::MathOverflow)?
    };

    if !opposes_position || lots > old_size {
        require_initial_margin(collateral, new_lots, entry_price, market.mark_price)?;
    }

    let fill_pnl = i64::try_from(realized_pnl.checked_sub(trader.realized_pnl).ok_or(ErrorCode::MathOverflow)?)
        .map_err(|_| ErrorCode::MathOverflow)?;
    record_fill(trader, lots, fill_price)?;
    if new_lots != 0 && old_lots.signum() != new_lots.signum() {
        trader.position_epoch = trader.position_epoch.checked_add(1).ok_or(ErrorCode::MathOverflow)?;
    }
    trader.collateral = collateral;
    trader.realized_pnl = realized_pnl;
    trader.base_lots = new_lots;
    trader.entry_price = entry_price;
    emit!(Fill {
        trader: trader.key(),
        side: side as u8,
        lots,
        price: fill_price,
        remaining_base_lots: new_lots,
        realized_pnl: fill_pnl,
    });
    Ok(())
}

/// Leaderboard counters shared by every fill path.
pub(crate) fn record_fill(trader: &mut Trader, lots: u64, fill_price: u64) -> Result<()> {
    let notional = u128::from(lots)
        .checked_mul(u128::from(fill_price))
        .and_then(|value| value.checked_div(math::LOTS_PER_SOL as u128))
        .and_then(|value| u64::try_from(value).ok())
        .ok_or(ErrorCode::MathOverflow)?;
    trader.volume_quote = trader.volume_quote.saturating_add(notional);
    trader.trade_count = trader.trade_count.saturating_add(1);
    trader.last_fill_price = fill_price;
    trader.sequence = trader.sequence.checked_add(1).ok_or(ErrorCode::MathOverflow)?;
    Ok(())
}

/// Close a position below maintenance margin at the touch, charge the penalty to insurance,
/// and record any shortfall as bad debt. Collateral never goes negative.
pub(crate) fn liquidate_position(market: &mut Account<Market>, trader: &mut Account<Trader>) -> Result<()> {
    let lots = trader.base_lots;
    require!(lots != 0, ErrorCode::NotLiquidatable);
    let healthy = math::has_margin(trader.collateral, lots, trader.entry_price, market.mark_price, market.maintenance_margin_bps)
        .ok_or(ErrorCode::MathOverflow)?;
    require!(!healthy, ErrorCode::NotLiquidatable);

    let side = if lots > 0 { Side::Sell } else { Side::Buy };
    let fill_price = side.fill_price(market)?;
    let size = lots.unsigned_abs();
    let pnl = math::pnl(lots, trader.entry_price, fill_price).ok_or(ErrorCode::MathOverflow)?;
    let notional = i128::from(size)
        .checked_mul(i128::from(fill_price))
        .and_then(|value| value.checked_div(math::LOTS_PER_SOL))
        .ok_or(ErrorCode::MathOverflow)?;
    let penalty = notional.checked_mul(LIQUIDATION_PENALTY_BPS).and_then(|v| v.checked_div(i128::from(math::BPS_DENOMINATOR)))
        .ok_or(ErrorCode::MathOverflow)?;

    let mut remaining = i128::from(trader.collateral).checked_add(pnl).ok_or(ErrorCode::MathOverflow)?;
    let collected = penalty.min(remaining.max(0));
    remaining -= collected;
    let shortfall = (-remaining).max(0);
    let remaining = u64::try_from(remaining.max(0)).map_err(|_| ErrorCode::MathOverflow)?;
    let collected = u64::try_from(collected).map_err(|_| ErrorCode::MathOverflow)?;
    let shortfall = u64::try_from(shortfall).map_err(|_| ErrorCode::MathOverflow)?;

    market.insurance = market.insurance.saturating_add(collected);
    market.bad_debt = market.bad_debt.saturating_add(shortfall);
    market.total_collateral = market.total_collateral
        .saturating_sub(trader.collateral)
        .saturating_add(remaining);

    let fill_pnl = i64::try_from(pnl).map_err(|_| ErrorCode::MathOverflow)?;
    record_fill(trader, size, fill_price)?;
    trader.realized_pnl = trader.realized_pnl.saturating_add(fill_pnl);
    trader.collateral = remaining;
    trader.base_lots = 0;
    trader.entry_price = 0;
    trader.liquidations = trader.liquidations.saturating_add(1);
    emit!(Fill { trader: trader.key(), side: side as u8, lots: size, price: fill_price, remaining_base_lots: 0, realized_pnl: fill_pnl });
    emit!(Liquidation { market: market.key(), trader: trader.key(), penalty: collected, insurance_collected: collected, bad_debt: shortfall });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn position_epoch_tracks_openings_and_flips() {
        const MARK: u64 = 100_000_000;
        let market = Market {
            admin: Pubkey::default(),
            symbol: [0; 8],
            oracle_authority: Pubkey::default(),
            max_staleness_slots: 150,
            mark_price: MARK,
            mark_updated_slot: 1,
            mark_publish_ts: 1,
            half_spread_bps: 0,
            maintenance_margin_bps: 500,
            collateral_mint: Pubkey::default(),
            vault: Pubkey::default(),
            total_collateral: 0,
            insurance: 0,
            bad_debt: 0,
            bump: 0,
        };
        let mut data = Vec::new();
        Trader {
            authority: Pubkey::default(),
            position_authority: Pubkey::default(),
            market: Pubkey::default(),
            collateral: 1_000_000,
            base_lots: 0,
            entry_price: 0,
            realized_pnl: 0,
            sequence: 0,
            position_epoch: 0,
            last_fill_price: 0,
            volume_quote: 0,
            trade_count: 0,
            liquidations: 0,
            created_slot: 1,
            bump: 0,
        }.try_serialize(&mut data).unwrap();
        let mut lamports = 1;
        let trader_key = Pubkey::new_unique();
        let account = AccountInfo::new(&trader_key, false, true, &mut lamports, &mut data, &crate::ID, false);
        let mut trader = Account::<Trader>::try_from(&account).unwrap();

        for (side, lots, expected_position, expected_epoch) in [
            (Side::Buy, 2, 2, 1),
            (Side::Buy, 1, 3, 1),
            (Side::Sell, 1, 2, 1),
            (Side::Sell, 3, -1, 2),
            (Side::Buy, 2, 1, 3),
            (Side::Sell, 1, 0, 3),
            (Side::Sell, 1, -1, 4),
        ] {
            execute_trade(&market, &mut trader, side, lots, MARK, false).unwrap();
            assert_eq!(trader.base_lots, expected_position);
            assert_eq!(trader.position_epoch, expected_epoch);
        }
    }
}
