use arcis::*;

/// Shroud Dark: hidden perps positions. See docs/DARK-PERPS.md.
///
/// Every value about a position (market, side, size, entry, stop, take-profit, collateral) stays encrypted. The state is
/// MXE-owned (`Enc<Mxe>`, fresh nonce per update); the owner gets a copy encrypted to their own key (`Enc<Shared>`).
/// Prices are micro-USD, sizes are lots of 0.001 unit, as in `paper_perps`.
#[encrypted]
mod circuits {
    use arcis::*;

    const MARKETS: usize = 8;
    /// "No market": the account holds no position.
    const NONE: u8 = 255;
    const LOTS_PER_UNIT: u128 = 1_000;
    const BPS: u128 = 10_000;
    /// 10x: initial margin 10% of notional.
    const IM_BPS: u128 = 1_000;
    /// Liquidation below 5% of notional.
    const MM_BPS: u128 = 500;
    /// Liquidation penalty, paid to the house.
    const LIQ_PENALTY_BPS: u128 = 100;
    /// Largest position notional, micro-USD ($1M).
    const MAX_NOTIONAL: u128 = 1_000_000_000_000;
    /// Largest order size in lots. Bounds every sum of sizes far below 2^64, so nothing wraps when cast back to u64.
    const MAX_LOTS: u64 = 1_000_000_000_000;

    // Order kinds.
    const TRADE: u8 = 0;
    const SET_TRIGGERS: u8 = 1;
    const CLOSE: u8 = 2;

    // Result codes, in the owner's view. `status` is the request's result, `event` what settlement did first.
    pub const NOTHING: u8 = 0;
    pub const FILLED: u8 = 1;
    pub const REJECT_MARGIN: u8 = 2;
    pub const REJECT_MARKET: u8 = 3;
    pub const LIQUIDATED: u8 = 4;
    pub const STOP_FILLED: u8 = 5;
    pub const TAKE_FILLED: u8 = 6;
    pub const TRIGGERS_SET: u8 = 7;
    pub const WITHDRAWN: u8 = 8;
    pub const REJECT_WITHDRAW: u8 = 9;
    pub const REJECT_SIZE: u8 = 10;
    pub const REJECT_ORDER: u8 = 11;

    #[derive(Copy, Clone)]
    pub struct Position {
        pub collateral: u64,
        pub market: u8,
        pub is_long: bool,
        pub lots: u64,
        pub entry: u64,
        pub stop: u64,
        pub take: u64,
    }

    /// The owner's copy: the position plus what the last computation did.
    pub struct View {
        pub collateral: u64,
        pub market: u8,
        pub is_long: bool,
        pub lots: u64,
        pub entry: u64,
        pub stop: u64,
        pub take: u64,
        pub status: u8,
        pub event: u8,
        pub fill: u64,
    }

    pub struct Order {
        pub kind: u8,
        pub market: u8,
        pub is_long: bool,
        pub lots: u64,
        /// Stop and take-profit after this order; 0 means none.
        pub stop: u64,
        pub take: u64,
    }

    fn empty(collateral: u64) -> Position {
        Position { collateral, market: NONE, is_long: false, lots: 0, entry: 0, stop: 0, take: 0 }
    }

    fn view(p: Position, status: u8, event: u8, fill: u64) -> View {
        View {
            collateral: p.collateral,
            market: p.market,
            is_long: p.is_long,
            lots: p.lots,
            entry: p.entry,
            stop: p.stop,
            take: p.take,
            status,
            event,
            fill,
        }
    }

    fn pick_u64(values: [u64; MARKETS], index: u8) -> u64 {
        let mut out = 0u64;
        for i in 0..MARKETS {
            if index == i as u8 {
                out = values[i];
            }
        }
        out
    }

    fn pick_bool(values: [bool; MARKETS], index: u8) -> bool {
        let mut out = false;
        for i in 0..MARKETS {
            if index == i as u8 {
                out = values[i];
            }
        }
        out
    }

    /// Price after the half-spread: buys pay above the mark, sells receive below it.
    fn quote(mark: u64, half_spread_bps: u64, buy: bool) -> u64 {
        let m = mark as u128;
        let hs = half_spread_bps as u128;
        let up = m * (BPS + hs) / BPS;
        let down = m * (BPS - hs) / BPS;
        (if buy { up } else { down }) as u64
    }

    /// PnL of `lots` from `entry` to `price`: (amount, is_profit).
    fn pnl(lots: u64, entry: u64, price: u64, is_long: bool) -> (u128, bool) {
        let up = price >= entry;
        let diff = if up { (price - entry) as u128 } else { (entry - price) as u128 };
        let amount = (lots as u128) * diff / LOTS_PER_UNIT;
        (amount, up == is_long)
    }

    /// Collateral after realizing a PnL; a loss larger than the collateral leaves 0 (the house absorbs the rest).
    fn realize(collateral: u64, amount: u128, profit: bool) -> u64 {
        let c = collateral as u128;
        let after = if profit { c + amount } else if amount < c { c - amount } else { 0 };
        after as u64
    }

    /// Equity at `price`: (value, is_negative).
    fn equity(p: Position, price: u64) -> (u128, bool) {
        let (amount, profit) = pnl(p.lots, p.entry, price, p.is_long);
        let c = p.collateral as u128;
        let negative = !profit && amount > c;
        let value = if profit { c + amount } else if negative { amount - c } else { c - amount };
        (value, negative)
    }

    fn notional(lots: u64, price: u64) -> u128 {
        (lots as u128) * (price as u128) / LOTS_PER_UNIT
    }

    /// Credits deposits, then (if the position's market is open) fires a crossed stop or take-profit at the exit
    /// quote, else liquidates below maintenance margin at the mark. Returns (position, event, fill price).
    fn settle(
        stored: Position,
        credit: u64,
        marks: [u64; MARKETS],
        open: [bool; MARKETS],
        spreads: [u64; MARKETS],
    ) -> (Position, u8, u64) {
        let p = Position { collateral: stored.collateral + credit, ..stored };
        let mark = pick_u64(marks, p.market);
        let live = p.lots > 0 && pick_bool(open, p.market) && mark > 0;

        let stop_hit = p.stop > 0 && (if p.is_long { mark <= p.stop } else { mark >= p.stop });
        let take_hit = p.take > 0 && (if p.is_long { mark >= p.take } else { mark <= p.take });
        let exit = quote(mark, pick_u64(spreads, p.market), !p.is_long);
        let (amount, profit) = pnl(p.lots, p.entry, exit, p.is_long);
        let triggered = empty(realize(p.collateral, amount, profit));

        let (value, negative) = equity(p, mark);
        let size = notional(p.lots, mark);
        let below = negative || value * BPS < size * MM_BPS;
        let penalty = size * LIQ_PENALTY_BPS / BPS;
        let left = if negative { 0 } else if penalty < value { value - penalty } else { 0 };
        let liquidated = empty(left as u64);

        // Below maintenance, liquidation comes first: a trigger cannot be used to skip the penalty.
        let liquidate = live & below;
        let fire = live & !below & (stop_hit | take_hit);
        let out = if fire { triggered } else if liquidate { liquidated } else { p };
        let event = if fire {
            if stop_hit { STOP_FILLED } else { TAKE_FILLED }
        } else if liquidate {
            LIQUIDATED
        } else {
            NOTHING
        };
        let fill = if fire { exit } else if liquidate { mark } else { 0 };
        (out, event, fill)
    }

    /// Applies an order to a settled position. Returns (position, status, fill price).
    fn apply(
        p: Position,
        order: Order,
        marks: [u64; MARKETS],
        open: [bool; MARKETS],
        spreads: [u64; MARKETS],
    ) -> (Position, u8, u64) {
        let has = p.lots > 0;
        let closing = order.kind == CLOSE;
        let trading = order.kind == TRADE || closing;
        // A close sells a long or buys back a short, on the position's own market.
        let market = if closing { p.market } else { order.market };
        let buy = if closing { !p.is_long } else { order.is_long };
        let lots = if closing { p.lots } else { order.lots };

        let mark = pick_u64(marks, market);
        let market_ok = market < MARKETS as u8 && pick_bool(open, market) && mark > 0 && (!has || market == p.market);
        let fill = quote(mark, pick_u64(spreads, market), buy);

        // Same side (or flat): add to the position at a weighted entry.
        let same = !has || p.is_long == buy;
        let added = p.lots as u128 + lots as u128;
        let divisor = if added > 0 { added } else { 1 };
        let added_entry = ((p.lots as u128) * (p.entry as u128) + (lots as u128) * (fill as u128)) / divisor;
        // Opposite side: reduce, close or flip, realizing PnL on the closed part.
        let closed = if lots < p.lots { lots } else { p.lots };
        let (amount, profit) = pnl(closed, p.entry, fill, p.is_long);
        let left = p.lots - closed;
        let flipped = lots - closed;

        let new_lots = if same { added as u64 } else if left > 0 { left } else { flipped };
        let new_long = if same { buy } else if left > 0 { p.is_long } else { buy };
        let new_entry = if same { added_entry as u64 } else if left > 0 { p.entry } else { fill };
        let collateral = if same { p.collateral } else { realize(p.collateral, amount, profit) };
        let open_after = new_lots > 0;
        let traded = Position {
            collateral,
            market: if open_after { market } else { NONE },
            is_long: open_after & new_long,
            lots: new_lots,
            entry: if open_after { new_entry } else { 0 },
            stop: if open_after { order.stop } else { 0 },
            take: if open_after { order.take } else { 0 },
        };

        // Margin at the mark after the trade. Pure reductions are always allowed.
        let (value, negative) = equity(traded, mark);
        let size = notional(new_lots, mark);
        let margin_ok = !negative && value * BPS >= size * IM_BPS;
        let size_ok = size <= MAX_NOTIONAL;
        let reducing = has & !same & (flipped == 0);
        let lots_ok = lots <= MAX_LOTS;
        let trade_ok = trading & (lots > 0) & lots_ok & market_ok & (reducing | (margin_ok & size_ok));
        let trade_status = if lots == 0 {
            REJECT_ORDER
        } else if !lots_ok {
            REJECT_SIZE
        } else if !market_ok {
            REJECT_MARKET
        } else if !(reducing | size_ok) {
            REJECT_SIZE
        } else if !(reducing | margin_ok) {
            REJECT_MARGIN
        } else {
            FILLED
        };

        // Stop and take-profit only.
        let triggers_ok = order.kind == SET_TRIGGERS && has;
        let with_triggers = Position { stop: order.stop, take: order.take, ..p };

        let out = if trade_ok { traded } else if triggers_ok { with_triggers } else { p };
        let status = if trading {
            trade_status
        } else if triggers_ok {
            TRIGGERS_SET
        } else {
            REJECT_ORDER
        };
        (out, status, if trade_ok { fill } else { 0 })
    }

    /// A trader's order. `fresh` is true for a new account, whose stored state is ignored.
    #[instruction]
    pub fn dark_execute_v2(
        state: Enc<Mxe, Position>,
        order: Enc<Shared, Order>,
        marks: [u64; 8],
        open: [bool; 8],
        spreads: [u64; 8],
        credit: u64,
        fresh: bool,
    ) -> (Enc<Mxe, Position>, Enc<Shared, View>) {
        let stored = state.to_arcis();
        let start = if fresh { empty(0) } else { stored };
        let (settled, event, settle_fill) = settle(start, credit, marks, open, spreads);
        let (out, status, fill) = apply(settled, order.to_arcis(), marks, open, spreads);
        let shown = view(out, status, event, if status == FILLED { fill } else { settle_fill });
        // A fresh random nonce for the owner's copy, never derived from a caller-chosen nonce: reusing a nonce under the
        // same key would let two views be subtracted.
        (Mxe::get().from_arcis(out), Shared::new(order.owner.public_key).from_arcis(shown))
    }

    /// The keeper's periodic check: credits deposits and fires stops, take-profits and liquidations. Reveals nothing.
    #[instruction]
    pub fn dark_check_v2(
        state: Enc<Mxe, Position>,
        viewer: Shared,
        marks: [u64; 8],
        open: [bool; 8],
        spreads: [u64; 8],
        credit: u64,
        fresh: bool,
    ) -> (Enc<Mxe, Position>, Enc<Shared, View>) {
        let stored = state.to_arcis();
        let start = if fresh { empty(0) } else { stored };
        let (out, event, fill) = settle(start, credit, marks, open, spreads);
        (Mxe::get().from_arcis(out), Shared::new(viewer.public_key).from_arcis(view(out, NOTHING, event, fill)))
    }

    /// Withdraws `amount` if it leaves initial margin for any open position. Reveals only whether it is allowed.
    #[instruction]
    pub fn dark_withdraw_v2(
        state: Enc<Mxe, Position>,
        viewer: Shared,
        marks: [u64; 8],
        open: [bool; 8],
        spreads: [u64; 8],
        credit: u64,
        fresh: bool,
        amount: u64,
    ) -> (Enc<Mxe, Position>, Enc<Shared, View>, bool) {
        let stored = state.to_arcis();
        let start = if fresh { empty(0) } else { stored };
        let (p, event, fill) = settle(start, credit, marks, open, spreads);
        let mark = pick_u64(marks, p.market);
        let has = p.lots > 0;
        // With a position open, its market must have a current mark to value it.
        let priced = !has || (pick_bool(open, p.market) && mark > 0);
        let (value, negative) = equity(p, mark);
        let required = notional(p.lots, mark) * IM_BPS / BPS;
        let free = if negative { 0 } else if value > required { value - required } else { 0 };
        let limit = if free < p.collateral as u128 { free } else { p.collateral as u128 };
        let ok = priced && amount > 0 && (amount as u128) <= limit;
        let out = if ok { Position { collateral: p.collateral - amount, ..p } } else { p };
        let shown = view(out, if ok { WITHDRAWN } else { REJECT_WITHDRAW }, event, fill);
        (Mxe::get().from_arcis(out), Shared::new(viewer.public_key).from_arcis(shown), ok.reveal())
    }
}

#[cfg(test)]
mod tests {
    use super::circuits::*;
    use arcis::{testing::*, *};

    const USD: u64 = 1_000_000;
    const SOL: u8 = 0;
    const BTC: u8 = 1;
    const NONE: u8 = 255;

    struct Market {
        marks: [u64; 8],
        open: [bool; 8],
        spreads: [u64; 8],
    }

    fn market(sol: u64, spread: u64) -> Market {
        Market { marks: [sol, 40_000 * USD, 0, 0, 0, 0, 0, 0], open: [true, true, false, false, false, false, false, false], spreads: [spread; 8] }
    }

    fn viewer() -> Shared {
        Shared::new(ArcisX25519Pubkey::from_base58(b"test"))
    }

    fn flat(collateral: u64) -> Position {
        Position { collateral, market: NONE, is_long: false, lots: 0, entry: 0, stop: 0, take: 0 }
    }

    fn long(collateral: u64, lots: u64, entry: u64) -> Position {
        Position { collateral, market: SOL, is_long: true, lots, entry, stop: 0, take: 0 }
    }

    fn trade(market: u8, is_long: bool, lots: u64) -> Order {
        Order { kind: 0, market, is_long, lots, stop: 0, take: 0 }
    }

    fn execute(state: Position, order: Order, m: &Market, credit: u64, fresh: bool) -> (Position, View) {
        let out: (Enc<Mxe, Position>, Enc<Shared, View>) = get_instruction("dark_execute_v2").eval((
            Mxe::get().from_arcis(state),
            viewer().from_arcis(order),
            m.marks,
            m.open,
            m.spreads,
            credit,
            fresh,
        ));
        (out.0.to_arcis(), out.1.to_arcis())
    }

    fn check(state: Position, m: &Market) -> (Position, View) {
        let out: (Enc<Mxe, Position>, Enc<Shared, View>) = get_instruction("dark_check_v2")
            .eval((Mxe::get().from_arcis(state), viewer(), m.marks, m.open, m.spreads, 0u64, false));
        (out.0.to_arcis(), out.1.to_arcis())
    }

    fn withdraw(state: Position, m: &Market, amount: u64) -> (Position, View, bool) {
        let out: (Enc<Mxe, Position>, Enc<Shared, View>, bool) = get_instruction("dark_withdraw_v2")
            .eval((Mxe::get().from_arcis(state), viewer(), m.marks, m.open, m.spreads, 0u64, false, amount));
        (out.0.to_arcis(), out.1.to_arcis(), out.2)
    }

    fn same(a: &Position, b: &Position) {
        assert_eq!(
            (a.collateral, a.market, a.is_long, a.lots, a.entry, a.stop, a.take),
            (b.collateral, b.market, b.is_long, b.lots, b.entry, b.stop, b.take)
        );
    }

    fn matches_view(p: &Position, v: &View) {
        assert_eq!(
            (p.collateral, p.market, p.is_long, p.lots, p.entry, p.stop, p.take),
            (v.collateral, v.market, v.is_long, v.lots, v.entry, v.stop, v.take)
        );
    }

    #[test]
    fn fresh_account_credits_and_opens_at_the_ask() {
        // Stored ciphertext of a fresh account is ignored.
        let garbage = long(999 * USD, 77, 1);
        let (p, v) = execute(garbage, trade(SOL, true, 10_000), &market(100 * USD, 25), 200 * USD, true);
        same(&p, &Position { collateral: 200 * USD, market: SOL, is_long: true, lots: 10_000, entry: 100_250_000, stop: 0, take: 0 });
        matches_view(&p, &v);
        assert_eq!((v.status, v.event, v.fill), (FILLED, NOTHING, 100_250_000));
    }

    #[test]
    fn rejects_without_margin_but_keeps_the_credit() {
        let (p, v) = execute(flat(0), trade(SOL, true, 10_000), &market(100 * USD, 0), 99 * USD, true);
        same(&p, &flat(99 * USD));
        assert_eq!((v.status, v.fill), (REJECT_MARGIN, 0));
        // Exactly 10% initial margin is enough.
        let (p, v) = execute(flat(100 * USD), trade(SOL, true, 10_000), &market(100 * USD, 0), 0, false);
        assert_eq!((v.status, p.lots), (FILLED, 10_000));
    }

    #[test]
    fn adds_at_a_weighted_entry() {
        let (p, _) = execute(long(500 * USD, 10_000, 100 * USD), trade(SOL, true, 10_000), &market(110 * USD, 0), 0, false);
        assert_eq!((p.lots, p.entry, p.is_long), (20_000, 105 * USD, true));
    }

    #[test]
    fn reduces_flips_and_closes_realizing_pnl() {
        let m = market(110 * USD, 0);
        let (p, v) = execute(long(200 * USD, 10_000, 100 * USD), trade(SOL, false, 4_000), &m, 0, false);
        same(&p, &Position { collateral: 240 * USD, market: SOL, is_long: true, lots: 6_000, entry: 100 * USD, stop: 0, take: 0 });
        assert_eq!(v.status, FILLED);

        let (p, _) = execute(long(200 * USD, 10_000, 100 * USD), trade(SOL, false, 15_000), &m, 0, false);
        same(&p, &Position { collateral: 300 * USD, market: SOL, is_long: false, lots: 5_000, entry: 110 * USD, stop: 0, take: 0 });

        let close = Order { kind: 2, market: BTC, is_long: true, lots: 0, stop: 0, take: 0 };
        let (p, v) = execute(long(200 * USD, 10_000, 100 * USD), close, &m, 0, false);
        same(&p, &flat(300 * USD));
        assert_eq!((v.status, v.fill), (FILLED, 110 * USD));
    }

    #[test]
    fn a_reduction_is_allowed_even_below_initial_margin() {
        // Underwater but above maintenance: adding is refused, reducing is not.
        let state = long(100 * USD, 10_000, 100 * USD);
        let m = market(96 * USD, 0);
        assert_eq!(execute(state, trade(SOL, true, 1_000), &m, 0, false).1.status, REJECT_MARGIN);
        let (p, v) = execute(state, trade(SOL, false, 5_000), &m, 0, false);
        assert_eq!((v.status, p.lots, p.collateral), (FILLED, 5_000, 80 * USD));
    }

    #[test]
    fn rejects_other_markets_closed_markets_and_oversize() {
        let state = long(500 * USD, 1_000, 100 * USD);
        let (p, v) = execute(state, trade(BTC, true, 1), &market(100 * USD, 0), 0, false);
        same(&p, &state);
        assert_eq!(v.status, REJECT_MARKET);

        let mut closed = market(100 * USD, 0);
        closed.open[0] = false;
        assert_eq!(execute(flat(500 * USD), trade(SOL, true, 1_000), &closed, 0, false).1.status, REJECT_MARKET);
        assert_eq!(execute(flat(500 * USD), trade(9, true, 1_000), &market(100 * USD, 0), 0, false).1.status, REJECT_MARKET);
        assert_eq!(execute(flat(500 * USD), trade(SOL, true, 0), &market(100 * USD, 0), 0, false).1.status, REJECT_ORDER);
        // $1.1M notional with enough margin is still refused.
        assert_eq!(execute(flat(200_000 * USD), trade(SOL, true, 11_000_000), &market(100 * USD, 0), 0, false).1.status, REJECT_SIZE);
    }

    #[test]
    fn triggers_are_set_and_fire_privately_in_checks() {
        let set = || Order { kind: 1, market: 0, is_long: false, lots: 0, stop: 95 * USD, take: 120 * USD };
        let (p, v) = execute(long(200 * USD, 10_000, 100 * USD), set(), &market(100 * USD, 0), 0, false);
        assert_eq!((v.status, p.stop, p.take), (TRIGGERS_SET, 95 * USD, 120 * USD));
        assert_eq!(execute(flat(10), set(), &market(100 * USD, 0), 0, false).1.status, REJECT_ORDER);

        // Not crossed: nothing happens.
        let (q, v) = check(p, &market(96 * USD, 0));
        same(&q, &p);
        assert_eq!(v.event, NOTHING);
        // Stop: sells at the bid (mark minus 25 bps).
        let (q, v) = check(p, &market(95 * USD, 25));
        assert_eq!((v.event, v.fill, q.lots, q.market), (STOP_FILLED, 94_762_500, 0, NONE));
        assert_eq!(q.collateral, 200 * USD - 52_375_000);
        // Take-profit.
        let (q, v) = check(p, &market(121 * USD, 0));
        assert_eq!((v.event, q.collateral), (TAKE_FILLED, 410 * USD));
        // A short's stop fires above.
        let short = Position { is_long: false, stop: 105 * USD, ..long(200 * USD, 10_000, 100 * USD) };
        assert_eq!(check(short, &market(105 * USD, 0)).1.event, STOP_FILLED);
        assert_eq!(check(short, &market(104 * USD, 0)).1.event, NOTHING);
    }

    #[test]
    fn liquidates_below_maintenance_with_a_penalty() {
        let p = long(100 * USD, 10_000, 100 * USD);
        assert_eq!(check(p, &market(95 * USD, 0)).1.event, NOTHING);
        // At $94.70: equity $47 < 5% of $947.
        let (q, v) = check(p, &market(94_700_000, 0));
        assert_eq!((v.event, q.lots, q.collateral), (LIQUIDATED, 0, 47 * USD - 9_470_000));
        // Bankrupt: nothing left, the house absorbs the rest.
        let (q, v) = check(p, &market(80 * USD, 0));
        assert_eq!((v.event, q.collateral, q.market), (LIQUIDATED, 0, NONE));
        // A closed market is not settled on a stale mark.
        let mut stale = market(80 * USD, 0);
        stale.open[0] = false;
        same(&check(p, &stale).0, &p);
    }

    #[test]
    fn a_trade_settles_first() {
        // The stop fires before the new order, which then opens from flat.
        let p = Position { stop: 95 * USD, ..long(200 * USD, 10_000, 100 * USD) };
        let (q, v) = execute(p, trade(SOL, false, 1_000), &market(94 * USD, 0), 0, false);
        assert_eq!((v.event, v.status), (STOP_FILLED, FILLED));
        assert_eq!((q.is_long, q.lots, q.entry, q.collateral), (false, 1_000, 94 * USD, 140 * USD));
    }

    #[test]
    fn withdrawals_keep_initial_margin() {
        let (p, v, ok) = withdraw(flat(100 * USD), &market(100 * USD, 0), 100 * USD);
        assert!(ok);
        assert_eq!((p.collateral, v.status), (0, WITHDRAWN));
        assert!(!withdraw(flat(100 * USD), &market(100 * USD, 0), 100 * USD + 1).2);
        assert!(!withdraw(flat(100 * USD), &market(100 * USD, 0), 0).2);

        // $1000 notional needs $100; $250 collateral at entry leaves $150.
        let p = long(250 * USD, 10_000, 100 * USD);
        assert!(withdraw(p, &market(100 * USD, 0), 150 * USD).2);
        let (q, v, ok) = withdraw(p, &market(100 * USD, 0), 150 * USD + 1);
        assert!(!ok);
        same(&q, &p);
        assert_eq!(v.status, REJECT_WITHDRAW);
        // Unrealized profit is not withdrawable beyond the collateral.
        assert!(!withdraw(p, &market(200 * USD, 0), 251 * USD).2);
        // A position on a stale market blocks withdrawals.
        let mut stale = market(100 * USD, 0);
        stale.open[0] = false;
        assert!(!withdraw(p, &stale, 1).2);
    }

    #[test]
    fn state_is_re_encrypted_with_a_fresh_nonce() {
        let state = Mxe::get().from_arcis(flat(5));
        let a: (Enc<Mxe, Position>, Enc<Shared, View>) = get_instruction("dark_check_v2")
            .eval((&state, viewer(), market(100 * USD, 0).marks, [true; 8], [0u64; 8], 0u64, false));
        let b: (Enc<Mxe, Position>, Enc<Shared, View>) = get_instruction("dark_check_v2")
            .eval((&state, viewer(), market(100 * USD, 0).marks, [true; 8], [0u64; 8], 0u64, false));
        assert_ne!(a.0.owner, b.0.owner, "same input, different output nonces");
        same(&a.0.to_arcis(), &b.0.to_arcis());
    }

    #[test]
    fn views_never_reuse_a_callers_nonce() {
        // The same viewer (same key and nonce) twice: each view must still get its own nonce.
        let state = Mxe::get().from_arcis(flat(5));
        let who = viewer();
        let a: (Enc<Mxe, Position>, Enc<Shared, View>) = get_instruction("dark_check_v2")
            .eval((&state, &who, market(100 * USD, 0).marks, [true; 8], [0u64; 8], 0u64, false));
        let b: (Enc<Mxe, Position>, Enc<Shared, View>) = get_instruction("dark_check_v2")
            .eval((&state, &who, market(100 * USD, 0).marks, [true; 8], [0u64; 8], 0u64, false));
        assert_ne!(a.1.owner, b.1.owner, "two views under one key must not share a nonce");
    }

    #[test]
    fn an_order_size_that_would_wrap_is_rejected() {
        // Adding u64::MAX - lots + 1 to a position would wrap the size to 0 and erase its loss.
        let p = long(100 * USD, 10_000, 100 * USD);
        let (q, v) = execute(p, trade(SOL, true, u64::MAX - 10_000 + 1), &market(96 * USD, 0), 0, false);
        same(&q, &p);
        assert_eq!(v.status, REJECT_SIZE);
        let (q, v) = execute(p, trade(SOL, true, 1_000_000_000_001), &market(96 * USD, 0), 0, false);
        same(&q, &p);
        assert_eq!(v.status, REJECT_SIZE);
    }

    #[test]
    fn liquidation_beats_a_crossed_trigger() {
        // A crossed take-profit set to dodge the penalty: below maintenance, the position is liquidated instead.
        let p = Position { take: 1, ..long(100 * USD, 10_000, 100 * USD) };
        let (q, v) = check(p, &market(91 * USD, 0));
        assert_eq!(v.event, LIQUIDATED);
        assert_eq!(q.lots, 0);
        // Above maintenance the trigger still fires.
        let (_, v) = check(p, &market(99 * USD, 0));
        assert_eq!(v.event, TAKE_FILLED);
    }
}
