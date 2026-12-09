//! Checked arithmetic for prices, signed positions, and margin.

pub const LOTS_PER_SOL: i128 = 1_000;
pub const BPS_DENOMINATOR: u16 = 10_000;
pub const INITIAL_MARGIN_BPS: u16 = 1_000;
/// Highest half-spread set_half_spread accepts: under the 2% private-stop slippage ceiling, so stops can still fill.
pub const MAX_HALF_SPREAD_BPS: u16 = 100;

fn pnl_numerator(base_lots: i64, entry_price: u64, exit_price: u64) -> Option<i128> {
    i128::from(exit_price)
        .checked_sub(i128::from(entry_price))?
        .checked_mul(i128::from(base_lots))
}

/// Signed PnL in micro-USD, truncated toward zero to fit collateral units.
pub fn pnl(base_lots: i64, entry_price: u64, exit_price: u64) -> Option<i128> {
    pnl_numerator(base_lots, entry_price, exit_price)?.checked_div(LOTS_PER_SOL)
}

/// Collateral plus unrealized PnL, in whole micro-USD. Equity can be negative.
pub fn equity(collateral: u64, base_lots: i64, entry_price: u64, mark_price: u64) -> Option<i128> {
    i128::from(collateral).checked_add(pnl(base_lots, entry_price, mark_price)?)
}

fn div_ceil(numerator: i128, denominator: i128) -> Option<i128> {
    numerator
        .checked_div(denominator)?
        .checked_add(i128::from(numerator.checked_rem(denominator)? != 0))
}

/// Compares exact equity and margin before rounding either to whole micro-USD.
pub fn has_margin(
    collateral: u64,
    base_lots: i64,
    entry_price: u64,
    mark_price: u64,
    margin_bps: u16,
) -> Option<bool> {
    if margin_bps > BPS_DENOMINATOR {
        return None;
    }

    let bps = i128::from(BPS_DENOMINATOR);
    let margin_bps = i128::from(margin_bps);
    let notional = i128::from(mark_price).checked_mul(i128::from(base_lots).checked_abs()?)?;
    // Divide before multiplying to keep the largest representable positions in range.
    let whole = notional.checked_div(bps)?.checked_mul(margin_bps)?;
    let remainder = notional.checked_rem(bps)?.checked_mul(margin_bps)?;
    let required_margin = whole.checked_add(div_ceil(remainder, bps)?)?;
    let collateral = i128::from(collateral).checked_mul(LOTS_PER_SOL)?;
    let required_pnl = required_margin.checked_sub(collateral)?;
    Some(pnl_numerator(base_lots, entry_price, mark_price)? >= required_pnl)
}

/// Volume-weighted entry price after increasing a position, rounded down.
pub fn weighted_entry(
    old_lots: u64,
    old_entry: u64,
    added_lots: u64,
    fill_price: u64,
) -> Option<u64> {
    let old_lots = i128::from(old_lots);
    let added_lots = i128::from(added_lots);
    let old_value = old_lots.checked_mul(i128::from(old_entry))?;
    let fill_value = added_lots.checked_mul(i128::from(fill_price))?;
    let total_value = old_value.checked_add(fill_value)?;
    let total_lots = old_lots.checked_add(added_lots)?;
    u64::try_from(total_value.checked_div(total_lots)?).ok()
}

/// Applies a basis point increase or decrease to a price, rounded down.
pub fn price_with_bps(price: u64, bps: u16, increase: bool) -> Option<u64> {
    let scale = i128::from(BPS_DENOMINATOR);
    let bps = i128::from(bps);
    let factor = if increase {
        scale.checked_add(bps)?
    } else {
        scale.checked_sub(bps)?
    };
    let adjusted = i128::from(price).checked_mul(factor)?.checked_div(scale)?;
    u64::try_from(adjusted).ok()
}

/// Price where equity equals maintenance margin, rounded down for longs and up for shorts.
/// Returns `None` when there is no position or no unique, representable threshold.
pub fn liquidation_price(
    collateral: u64,
    base_lots: i64,
    entry_price: u64,
    maintenance_margin_bps: u16,
) -> Option<u64> {
    if base_lots == 0 || maintenance_margin_bps > BPS_DENOMINATOR {
        return None;
    }

    let scale = i128::from(BPS_DENOMINATOR);
    let margin_bps = i128::from(maintenance_margin_bps);
    let lots = i128::from(base_lots).checked_abs()?;
    let entry = i128::from(entry_price).checked_mul(scale)?;
    let collateral = i128::from(collateral)
        .checked_mul(LOTS_PER_SOL)?
        .checked_mul(scale)?;
    // Ceiling the per-lot collateral preserves the final price rounding in either direction.
    let collateral_per_lot = div_ceil(collateral, lots)?;
    let price = if base_lots > 0 {
        let numerator = entry.checked_sub(collateral_per_lot)?;
        if numerator < 0 {
            return None;
        }
        numerator.checked_div(scale.checked_sub(margin_bps)?)?
    } else {
        div_ceil(
            entry.checked_add(collateral_per_lot)?,
            scale.checked_add(margin_bps)?,
        )?
    };
    u64::try_from(price).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_round_trip() {
        let entry = weighted_entry(1_000, 100_000_000, 1_000, 120_000_000);
        assert_eq!(entry, Some(110_000_000));
        assert_eq!(pnl(2_000, 110_000_000, 130_000_000), Some(40_000_000));
        assert_eq!(
            equity(15_000_000, 2_000, 110_000_000, 100_000_000),
            Some(-5_000_000)
        );
    }

    #[test]
    fn short_round_trip() {
        let entry = weighted_entry(500, 100_000_000, 1_000, 130_000_000);
        assert_eq!(entry, Some(120_000_000));
        assert_eq!(pnl(-1_500, 120_000_000, 100_000_000), Some(30_000_000));
        assert_eq!(
            equity(20_000_000, -1_500, 120_000_000, 130_000_000),
            Some(5_000_000)
        );
    }

    #[test]
    fn margin_checks_fractional_micros() {
        assert_eq!(pnl(1, 10_000, 9_999), Some(0));
        assert_eq!(
            has_margin(1, 1, 10_000, 9_999, INITIAL_MARGIN_BPS),
            Some(false)
        );
        assert_eq!(
            has_margin(1, 1, 10_000, 10_000, INITIAL_MARGIN_BPS),
            Some(true)
        );
        assert_eq!(
            has_margin(1, 1, 10_001, 10_001, INITIAL_MARGIN_BPS),
            Some(false)
        );
    }

    #[test]
    fn liquidation_prices_round_toward_the_unsafe_mark() {
        let long_price = 84_210_526;
        assert_eq!(
            liquidation_price(20_000_000, 1_000, 100_000_000, 500),
            Some(long_price)
        );
        assert_eq!(
            has_margin(20_000_000, 1_000, 100_000_000, long_price, 500),
            Some(false)
        );
        assert_eq!(
            has_margin(20_000_000, 1_000, 100_000_000, long_price + 1, 500),
            Some(true)
        );

        let short_price = 114_285_715;
        assert_eq!(
            liquidation_price(20_000_000, -1_000, 100_000_000, 500),
            Some(short_price)
        );
        assert_eq!(
            has_margin(20_000_000, -1_000, 100_000_000, short_price, 500),
            Some(false)
        );
        assert_eq!(
            has_margin(20_000_000, -1_000, 100_000_000, short_price - 1, 500),
            Some(true)
        );
    }

    #[test]
    fn liquidation_prices_handle_fractional_lots_value_and_missing_thresholds() {
        assert_eq!(liquidation_price(1, 3, 1_000, 500), Some(701));
        assert_eq!(liquidation_price(1, -3, 1_000, 500), Some(1_270));
        assert_eq!(liquidation_price(1_000, 1_000, 1_000, 500), Some(0));
        assert_eq!(liquidation_price(1_001, 1_000, 1_000, 500), None);
        assert_eq!(liquidation_price(0, 0, 1_000, 500), None);
        assert_eq!(liquidation_price(0, 1_000, 1_000, BPS_DENOMINATOR), None);
    }

    #[test]
    fn large_inputs_stay_checked() {
        assert_eq!(
            has_margin(u64::MAX, i64::MAX, 0, u64::MAX, INITIAL_MARGIN_BPS),
            Some(true)
        );
        assert_eq!(
            has_margin(0, i64::MIN, 0, u64::MAX, INITIAL_MARGIN_BPS),
            Some(false)
        );
        assert_eq!(weighted_entry(0, 0, 0, 0), None);
        assert_eq!(price_with_bps(u64::MAX, 10, true), None);
        assert_eq!(price_with_bps(100_001, 50, false), Some(99_500));
    }
}
