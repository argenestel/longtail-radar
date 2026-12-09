use anchor_lang::{
    prelude::{Clock, Pubkey},
    solana_program::instruction::Instruction,
    system_program, AccountDeserialize, InstructionData, ToAccountMetas,
};
use anchor_spl::{associated_token, token};
use litesvm::{types::TransactionResult, LiteSVM};
use paper_perps::{
    accounts, instruction, Market, Session, Trader, ID, MAX_SESSION_TOP_UP_LAMPORTS,
    MAX_SESSION_TTL_SLOTS, MIN_SESSION_TTL_SLOTS, REDUCE_ONLY, SESSION_FEE_RESERVE_LAMPORTS,
};
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

const SYMBOL: [u8; 8] = *b"SOL-PERP";
const INITIAL_MARK: u64 = 100_000_000; // $100
const STALENESS: u64 = 150;
const BUY: u8 = 0;
const SELL: u8 = 1;
const USDC: u64 = 1_000_000;

struct Venue {
    svm: LiteSVM,
    owner: Keypair,
    oracle: Keypair,
    outsider: Keypair,
    market: Pubkey,
    mint: Pubkey,
    vault: Pubkey,
    trader: Pubkey,
    stop: Pubkey,
    publish_ts: i64,
}

fn ata(wallet: &Pubkey, mint: &Pubkey) -> Pubkey {
    associated_token::get_associated_token_address(wallet, mint)
}

fn session_address(trader: Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"session", trader.as_ref()], &ID).0
}

impl Venue {
    /// Market with an oracle authority, a funded house vault, and a registered trader holding `collateral`.
    fn new(collateral: u64) -> Self {
        let mut svm = LiteSVM::new();
        svm.add_program(ID, include_bytes!("../../../target/test-sbf/paper_perps.so")).unwrap();
        let (owner, oracle, outsider) = (Keypair::new(), Keypair::new(), Keypair::new());
        for signer in [&owner, &oracle, &outsider] {
            svm.airdrop(&signer.pubkey(), 10_000_000_000).unwrap();
        }
        let (market, _) = Pubkey::find_program_address(&[b"market", b"v2", &SYMBOL], &ID);
        let (mint, _) = Pubkey::find_program_address(&[b"mint", market.as_ref()], &ID);
        let (vault, _) = Pubkey::find_program_address(&[b"vault", market.as_ref()], &ID);
        let (trader, _) = Pubkey::find_program_address(&[b"trader", market.as_ref(), owner.pubkey().as_ref(), &[0]], &ID);
        let (stop, _) = Pubkey::find_program_address(&[b"stop", trader.as_ref()], &ID);
        let mut venue = Self { svm, owner, oracle, outsider, market, mint, vault, trader, stop, publish_ts: 1_000 };
        let admin = venue.owner.pubkey();
        venue.send_owner(ix(
            accounts::InitMarket { market, admin, collateral_mint: mint, vault, token_program: token::ID, system_program: system_program::ID },
            instruction::InitMarket {
                symbol: SYMBOL, initial_mark: INITIAL_MARK, half_spread_bps: 100, maintenance_margin_bps: 500,
                max_staleness_slots: STALENESS, oracle_authority: venue.oracle.pubkey(),
            },
        )).unwrap();
        venue.send_owner(ix(
            accounts::SeedHouse { market, admin, collateral_mint: mint, vault, token_program: token::ID },
            instruction::SeedHouse { amount: 1_000_000 * USDC },
        )).unwrap();
        venue.send_owner(ix(
            accounts::RegisterTrader { market, trader, authority: admin, system_program: system_program::ID },
            instruction::RegisterTrader { index: 0 },
        )).unwrap();
        if collateral > 0 {
            venue.faucet(&venue.owner.insecure_clone(), collateral.min(10_000 * USDC)).unwrap();
            venue.send_owner(venue.collateral_ix(true, collateral.min(10_000 * USDC))).unwrap();
        }
        venue
    }

    fn read<T: AccountDeserialize>(&self, address: Pubkey) -> T {
        let account = self.svm.get_account(&address).unwrap();
        T::try_deserialize(&mut account.data.as_slice()).unwrap()
    }
    fn token_balance(&self, address: Pubkey) -> u64 {
        self.read::<token::TokenAccount>(address).amount
    }
    fn send_owner(&mut self, instruction: Instruction) -> TransactionResult {
        send(&mut self.svm, &self.owner, instruction)
    }

    fn faucet(&mut self, wallet: &Keypair, amount: u64) -> TransactionResult {
        let (claim, _) = Pubkey::find_program_address(&[b"faucet", self.market.as_ref(), wallet.pubkey().as_ref()], &ID);
        let instruction = ix(
            accounts::Faucet {
                market: self.market, collateral_mint: self.mint, claim, ata: ata(&wallet.pubkey(), &self.mint),
                wallet: wallet.pubkey(), token_program: token::ID, associated_token_program: associated_token::ID,
                system_program: system_program::ID,
            },
            instruction::Faucet { amount },
        );
        send(&mut self.svm, wallet, instruction)
    }

    fn collateral_ix(&self, deposit: bool, amount: u64) -> Instruction {
        let accounts = accounts::MoveCollateral {
            market: self.market, trader: self.trader, authority: self.owner.pubkey(), collateral_mint: self.mint,
            vault: self.vault, ata: ata(&self.owner.pubkey(), &self.mint), token_program: token::ID,
        };
        if deposit { ix(accounts, instruction::Deposit { amount }) } else { ix(accounts, instruction::Withdraw { amount }) }
    }

    fn mark_ix(&mut self, signer: Pubkey, price: u64) -> Instruction {
        self.publish_ts += 1;
        ix(accounts::UpdateMark { market: self.market, oracle_authority: signer }, instruction::UpdateMark { price, publish_ts: self.publish_ts })
    }
    fn set_mark(&mut self, price: u64) {
        let instruction = self.mark_ix(self.oracle.pubkey(), price);
        let oracle = self.oracle.insecure_clone();
        send(&mut self.svm, &oracle, instruction).unwrap();
    }

    fn order(&self, signer: Pubkey, side: u8, base_lots: u64, price_limit: u64, flags: u8) -> Instruction {
        ix(accounts::PlaceMarketOrder { market: self.market, trader: self.trader, signer }, instruction::PlaceMarketOrder { side, base_lots, price_limit, flags })
    }
    fn trade(&mut self, side: u8, lots: u64, flags: u8) -> TransactionResult {
        let limit = if side == BUY { u64::MAX } else { 1 };
        let instruction = self.order(self.owner.pubkey(), side, lots, limit, flags);
        self.send_owner(instruction)
    }

    fn open_session_ix(&self, key: Pubkey, ttl_slots: u64, max_lots_per_order: u64, top_up_lamports: u64, lots_budget: u64) -> Instruction {
        ix(
            accounts::OpenSession {
                trader: self.trader,
                authority: self.owner.pubkey(),
                session: session_address(self.trader),
                session_key: key,
                system_program: system_program::ID,
            },
            instruction::OpenSession { key, ttl_slots, max_lots_per_order, top_up_lamports, lots_budget },
        )
    }
    /// Opens a session signed by the owner and the session key.
    fn open_session(&mut self, key: &Keypair, ttl_slots: u64, max_lots_per_order: u64, top_up_lamports: u64, lots_budget: u64) -> TransactionResult {
        let instruction = self.open_session_ix(key.pubkey(), ttl_slots, max_lots_per_order, top_up_lamports, lots_budget);
        let owner = self.owner.insecure_clone();
        send_signed(&mut self.svm, &owner, &[&owner, key], instruction)
    }

    fn session_order(
        &mut self,
        signer: &Keypair,
        side: u8,
        lots: u64,
        price_limit: u64,
        flags: u8,
    ) -> TransactionResult {
        let order = ix(
            accounts::PlaceMarketOrderSession {
                market: self.market,
                trader: self.trader,
                session: session_address(self.trader),
                signer: signer.pubkey(),
            },
            instruction::PlaceMarketOrderSession { side, lots, price_limit, flags },
        );
        send(&mut self.svm, signer, order)
    }

    fn close_session_ix(&self, caller: Pubkey) -> Instruction {
        ix(
            accounts::CloseSession {
                trader: self.trader,
                session: session_address(self.trader),
                authority: self.owner.pubkey(),
                caller,
            },
            instruction::CloseSession {},
        )
    }

    fn warp(&mut self, slots: u64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.slot += slots;
        clock.unix_timestamp += (slots as i64) * 2 / 5 + 1;
        self.svm.set_sysvar(&clock);
        self.svm.expire_blockhash();
    }
    fn advance_secs(&mut self, secs: i64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.unix_timestamp += secs;
        self.svm.set_sysvar(&clock);
        self.svm.expire_blockhash();
    }
    fn trader(&self) -> Trader { self.read(self.trader) }
    fn market(&self) -> Market { self.read(self.market) }
}

fn ix(accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
    Instruction { program_id: ID, accounts: accounts.to_account_metas(None), data: data.data() }
}

fn send(svm: &mut LiteSVM, signer: &Keypair, instruction: Instruction) -> TransactionResult {
    send_signed(svm, signer, &[signer], instruction)
}

fn send_signed(svm: &mut LiteSVM, payer: &Keypair, signers: &[&Keypair], instruction: Instruction) -> TransactionResult {
    let message = Message::new_with_blockhash(&[instruction], Some(&payer.pubkey()), &svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(message), signers).unwrap();
    let result = svm.send_transaction(tx);
    svm.expire_blockhash();
    result
}

fn assert_error(result: TransactionResult, code: &str) {
    let failure = result.expect_err("transaction should fail");
    let logs = failure.meta.logs.join("\n");
    assert!(logs.contains(code), "expected {code}, got {:?}:\n{logs}", failure.err);
}

#[test]
fn only_the_oracle_moves_the_mark_with_increasing_publish_time_and_a_sanity_bound() {
    let mut venue = Venue::new(0);
    let owner = venue.owner.pubkey();
    let outsider_ix = venue.mark_ix(owner, 101_000_000);
    assert_error(venue.send_owner(outsider_ix), "Unauthorized");

    venue.set_mark(105_000_000);
    assert_eq!(venue.market().mark_price, 105_000_000);

    // Replaying an old publish time is rejected.
    venue.publish_ts -= 1;
    let replay = venue.mark_ix(venue.oracle.pubkey(), 104_000_000);
    let oracle = venue.oracle.insecure_clone();
    assert_error(send(&mut venue.svm, &oracle, replay), "StalePublishTime");

    // More than 10% in one update is rejected.
    let jump = venue.mark_ix(venue.oracle.pubkey(), 130_000_000);
    assert_error(send(&mut venue.svm, &oracle, jump), "MarkMoveTooLarge");
}

#[test]
fn orders_require_a_fresh_mark() {
    let mut venue = Venue::new(10_000 * USDC);
    venue.warp(STALENESS + 1);
    assert_error(venue.trade(BUY, 1_000, 0), "StaleMark");
    venue.set_mark(INITIAL_MARK);
    venue.trade(BUY, 1_000, 0).unwrap();
    assert_eq!(venue.trader().base_lots, 1_000);
}

#[test]
fn faucet_is_capped_and_rate_limited_per_wallet() {
    let mut venue = Venue::new(0);
    let wallet = venue.outsider.insecure_clone();
    assert_error(venue.faucet(&wallet, 10_001 * USDC), "FaucetTooLarge");
    venue.faucet(&wallet, 10_000 * USDC).unwrap();
    assert_eq!(venue.token_balance(ata(&wallet.pubkey(), &venue.mint)), 10_000 * USDC);
    assert_error(venue.faucet(&wallet, 1 * USDC), "FaucetCooldown");
    venue.advance_secs(12 * 60 * 60);
    venue.faucet(&wallet, 1 * USDC).unwrap();
}

#[test]
fn deposits_and_withdrawals_move_real_tokens_and_respect_margin() {
    let mut venue = Venue::new(1_000 * USDC);
    let wallet_ata = ata(&venue.owner.pubkey(), &venue.mint);
    assert_eq!(venue.trader().collateral, 1_000 * USDC);
    assert_eq!(venue.token_balance(wallet_ata), 0);
    assert_eq!(venue.market().total_collateral, 1_000 * USDC);

    // 50 SOL at $101 needs $505 initial margin; withdrawing $600 of $1,000 would breach it.
    venue.trade(BUY, 50_000, 0).unwrap();
    assert_error(venue.send_owner(venue.collateral_ix(false, 600 * USDC)), "InsufficientMargin");
    venue.send_owner(venue.collateral_ix(false, 400 * USDC)).unwrap();
    assert_eq!(venue.token_balance(wallet_ata), 400 * USDC);
    assert_eq!(venue.trader().collateral, 600 * USDC);
}

#[test]
fn delegate_can_place_reduce_only_closes_but_cannot_move_collateral() {
    let mut venue = Venue::new(10_000 * USDC);
    let delegate = Keypair::new();
    venue.svm.airdrop(&delegate.pubkey(), 1_000_000_000).unwrap();
    let delegation = ix(
        accounts::DelegateTrader { authority: venue.owner.pubkey(), trader: venue.trader, new_position_authority: delegate.pubkey() },
        instruction::DelegateTrader {},
    );
    venue.send_owner(delegation).unwrap();
    assert_eq!(venue.trader().position_authority, delegate.pubkey());

    venue.trade(BUY, 10_000, 0).unwrap();
    // Reduce-only cannot flip the position.
    let flip = venue.order(delegate.pubkey(), SELL, 10_001, 1, REDUCE_ONLY);
    assert_error(send(&mut venue.svm, &delegate, flip), "InvalidReduceOnly");
    let close = venue.order(delegate.pubkey(), SELL, 10_000, 1, REDUCE_ONLY);
    send(&mut venue.svm, &delegate, close).unwrap();
    assert_eq!(venue.trader().base_lots, 0);

    // The delegate signs as `authority` in MoveCollateral and is rejected.
    let mut withdraw = venue.collateral_ix(false, USDC);
    withdraw.accounts[2].pubkey = delegate.pubkey();
    assert_error(send(&mut venue.svm, &delegate, withdraw), "Error");
}

#[test]
fn price_limit_bounds_the_fill() {
    let mut venue = Venue::new(10_000 * USDC);
    let owner = venue.owner.pubkey();
    // Ask is $101 (1% half spread); a $100.50 limit cannot fill.
    assert_error(venue.send_owner(venue.order(owner, BUY, 1_000, 100_500_000, 0)), "LimitPriceExceeded");
    venue.send_owner(venue.order(owner, BUY, 1_000, 101_000_000, 0)).unwrap();
}

const TTL: u64 = MIN_SESSION_TTL_SLOTS;

fn delegate_to(venue: &mut Venue, delegate: Pubkey) {
    let instruction = ix(
        accounts::DelegateTrader { authority: venue.owner.pubkey(), trader: venue.trader, new_position_authority: delegate },
        instruction::DelegateTrader {},
    );
    venue.send_owner(instruction).unwrap();
}

#[test]
fn session_orders_share_market_order_checks_and_fills() {
    let mut venue = Venue::new(1_000 * USDC);
    let key = Keypair::new();
    venue.open_session(&key, TTL.max(STALENESS + 10), 0, 10_000_000, 0).unwrap();
    assert_eq!(venue.svm.get_balance(&key.pubkey()), Some(10_000_000));
    assert_error(venue.session_order(&key, BUY, 1_000, 100_500_000, 0), "LimitPriceExceeded");
    let fill = venue.session_order(&key, BUY, 1_000, 101_000_000, 0).unwrap();
    assert!(fill.logs.iter().any(|line| line.starts_with("Program data: ")));
    let trader = venue.trader();
    assert_eq!(trader.base_lots, 1_000);
    assert_eq!(trader.last_fill_price, 101_000_000);

    // The session key is not a trader authority for the regular instruction.
    let legacy_order = venue.order(key.pubkey(), SELL, 400, 1, REDUCE_ONLY);
    assert_error(send(&mut venue.svm, &key, legacy_order), "Unauthorized");
    venue.warp(1);
    assert_error(venue.session_order(&key, SELL, 1_001, 1, REDUCE_ONLY), "InvalidReduceOnly");
    venue.session_order(&key, SELL, 400, 1, REDUCE_ONLY).unwrap();
    assert_eq!(venue.trader().base_lots, 600);

    venue.warp(STALENESS + 1);
    assert_error(venue.session_order(&key, BUY, 1_000, u64::MAX, 0), "StaleMark");
}

#[test]
fn session_orders_are_refused_while_a_private_stop_delegate_is_installed() {
    let mut venue = Venue::new(1_000 * USDC);
    let key = Keypair::new();
    venue.open_session(&key, TTL, 0, 10_000_000, 0).unwrap();
    venue.trade(BUY, 1_000, 0).unwrap();
    let delegate = venue.oracle.insecure_clone();
    delegate_to(&mut venue, delegate.pubkey());
    assert_error(venue.session_order(&key, BUY, 100, u64::MAX, 0), "SessionStopActive");
    // The delegate (the ghostline stop path) and the owner still trade.
    let delegate_close = venue.order(delegate.pubkey(), SELL, 500, 1, REDUCE_ONLY);
    send(&mut venue.svm, &delegate, delegate_close).unwrap();
    venue.trade(SELL, 500, REDUCE_ONLY).unwrap();
    assert_eq!(venue.trader().base_lots, 0);
    // Handing position authority back to the owner re-enables the session.
    let owner = venue.owner.pubkey();
    delegate_to(&mut venue, owner);
    venue.session_order(&key, BUY, 100, u64::MAX, 0).unwrap();
}

#[test]
fn session_orders_require_the_session_key_and_expire_at_the_expiry_slot() {
    let mut venue = Venue::new(1_000 * USDC);
    let key = Keypair::new();
    venue.open_session(&key, TTL, 0, 10_000_000, 0).unwrap();
    let outsider = venue.outsider.insecure_clone();
    assert_error(venue.session_order(&outsider, BUY, 1_000, u64::MAX, 0), "Unauthorized");
    venue.warp(TTL - 1);
    venue.set_mark(INITIAL_MARK);
    venue.session_order(&key, BUY, 1_000, u64::MAX, 0).unwrap();
    venue.warp(1);
    assert_error(venue.session_order(&key, BUY, 1_000, u64::MAX, 0), "SessionExpired");
    assert_eq!(venue.trader().base_lots, 1_000);
}

#[test]
fn session_orders_are_limited_to_one_per_slot_and_to_the_lots_budget() {
    let mut venue = Venue::new(1_000 * USDC);
    let key = Keypair::new();
    venue.open_session(&key, TTL, 0, 10_000_000, 1_000).unwrap();
    venue.session_order(&key, BUY, 600, u64::MAX, 0).unwrap();
    assert_error(venue.session_order(&key, BUY, 100, u64::MAX, 0), "SessionRateLimited");
    venue.warp(1);
    assert_error(venue.session_order(&key, BUY, 401, u64::MAX, 0), "SessionBudgetExhausted");
    venue.session_order(&key, BUY, 400, u64::MAX, 0).unwrap();
    let session: Session = venue.read(session_address(venue.trader));
    assert_eq!(session.lots_budget, 0);
    assert!(session.has_lots_budget);
    venue.warp(1);
    assert_error(venue.session_order(&key, BUY, 1, u64::MAX, 0), "SessionBudgetExhausted");
    // Reduce-only exits ignore the exhausted budget and leave it unchanged.
    venue.session_order(&key, SELL, 1_000, 1, REDUCE_ONLY).unwrap();
    assert_eq!(venue.trader().base_lots, 0);
    let session: Session = venue.read(session_address(venue.trader));
    assert_eq!(session.lots_budget, 0);
}

#[test]
fn the_session_rate_limit_holds_at_slot_zero() {
    let mut venue = Venue::new(1_000 * USDC);
    let key = Keypair::new();
    venue.open_session(&key, TTL, 0, 10_000_000, 0).unwrap();
    assert_eq!(venue.svm.get_sysvar::<Clock>().slot, 0);
    venue.session_order(&key, BUY, 100, u64::MAX, 0).unwrap();
    assert_error(venue.session_order(&key, BUY, 100, u64::MAX, 0), "SessionRateLimited");
    let session: Session = venue.read(session_address(venue.trader));
    assert_eq!(session.next_order_slot, 1);
}

#[test]
fn reduce_only_session_exits_ignore_the_per_order_cap() {
    let mut venue = Venue::new(1_000 * USDC);
    let key = Keypair::new();
    venue.open_session(&key, TTL, 500, 10_000_000, 0).unwrap();
    venue.trade(BUY, 2_000, 0).unwrap();
    assert_error(venue.session_order(&key, BUY, 501, u64::MAX, 0), "SessionOrderTooLarge");
    venue.session_order(&key, SELL, 2_000, 1, REDUCE_ONLY).unwrap();
    assert_eq!(venue.trader().base_lots, 0);
}

#[test]
fn a_session_cannot_open_while_a_position_authority_is_installed() {
    let mut venue = Venue::new(1_000 * USDC);
    let key = Keypair::new();
    let delegate = venue.oracle.pubkey();
    delegate_to(&mut venue, delegate);
    assert_error(venue.open_session(&key, TTL, 0, 10_000_000, 0), "SessionStopActive");
    // Revoking the stale delegate in the same transaction lets it open.
    let owner = venue.owner.pubkey();
    let revoke = ix(
        accounts::DelegateTrader { authority: owner, trader: venue.trader, new_position_authority: owner },
        instruction::DelegateTrader {},
    );
    let open = venue.open_session_ix(key.pubkey(), TTL, 0, 10_000_000, 0);
    let signer = venue.owner.insecure_clone();
    let message = Message::new_with_blockhash(&[revoke, open], Some(&owner), &venue.svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(message), &[&signer, &key]).unwrap();
    venue.svm.send_transaction(tx).unwrap();
    venue.svm.expire_blockhash();
    venue.session_order(&key, BUY, 100, u64::MAX, 0).unwrap();
}

#[test]
fn a_session_applies_only_to_its_trader_and_caps_each_order() {
    let mut venue = Venue::new(1_000 * USDC);
    let owner = venue.owner.pubkey();
    let (other_trader, _) = Pubkey::find_program_address(
        &[b"trader", venue.market.as_ref(), owner.as_ref(), &[1]],
        &ID,
    );
    venue.send_owner(ix(
        accounts::RegisterTrader { market: venue.market, trader: other_trader, authority: owner, system_program: system_program::ID },
        instruction::RegisterTrader { index: 1 },
    )).unwrap();

    let key = Keypair::new();
    venue.open_session(&key, TTL, 500, 10_000_000, 0).unwrap();
    // The other trader also has a session, with a different key.
    let other_key = Keypair::new();
    let main_trader = venue.trader;
    venue.trader = other_trader;
    venue.open_session(&other_key, TTL, 0, 0, 0).unwrap();
    venue.trader = main_trader;

    let order_with = |trader: Pubkey, session: Pubkey, signer: Pubkey| ix(
        accounts::PlaceMarketOrderSession { market: venue.market, trader, session, signer },
        instruction::PlaceMarketOrderSession { side: BUY, lots: 500, price_limit: u64::MAX, flags: 0 },
    );
    // This session cannot trade the other trader, and its key cannot use the other trader's session.
    let wrong_trader = order_with(other_trader, session_address(main_trader), key.pubkey());
    assert_error(send(&mut venue.svm, &key, wrong_trader), "ConstraintSeeds");
    let wrong_session = order_with(other_trader, session_address(other_trader), key.pubkey());
    assert_error(send(&mut venue.svm, &key, wrong_session), "Unauthorized");
    assert_error(venue.session_order(&key, BUY, 501, u64::MAX, 0), "SessionOrderTooLarge");
    venue.session_order(&key, BUY, 500, u64::MAX, 0).unwrap();
    assert_eq!(venue.trader().base_lots, 500);
}

#[test]
fn a_session_key_cannot_move_collateral_delegate_or_open_sessions() {
    let mut venue = Venue::new(1_000 * USDC);
    let key = Keypair::new();
    venue.open_session(&key, TTL, 0, 10_000_000, 0).unwrap();
    let mut withdraw = venue.collateral_ix(false, USDC);
    withdraw.accounts[2].pubkey = key.pubkey();
    assert_error(send(&mut venue.svm, &key, withdraw), "Error");
    let delegation = ix(
        accounts::DelegateTrader { authority: key.pubkey(), trader: venue.trader, new_position_authority: key.pubkey() },
        instruction::DelegateTrader {},
    );
    assert_error(send(&mut venue.svm, &key, delegation), "Error");
    let mut reopen = venue.open_session_ix(key.pubkey(), TTL, 0, 0, 0);
    reopen.accounts[1].pubkey = key.pubkey();
    assert_error(send(&mut venue.svm, &key, reopen), "Unauthorized");
    assert_eq!(venue.trader().position_authority, venue.owner.pubkey());
}

#[test]
fn reopening_a_session_rotates_the_key_and_updates_its_limits() {
    let mut venue = Venue::new(1_000 * USDC);
    let old_key = Keypair::new();
    let new_key = Keypair::new();
    let session = session_address(venue.trader);
    venue.open_session(&old_key, TTL, 0, 10_000_000, 0).unwrap();
    venue.session_order(&old_key, BUY, 100, u64::MAX, 0).unwrap();
    let rent = venue.svm.get_balance(&session);
    let clock: Clock = venue.svm.get_sysvar();
    venue.open_session(&new_key, TTL + 20, 500, 10_000_000, 2_000).unwrap();

    let updated: Session = venue.read(session);
    assert_eq!(updated.trader, venue.trader);
    assert_eq!(updated.key, new_key.pubkey());
    assert_eq!(updated.created_slot, clock.slot);
    assert_eq!(updated.expires_slot, clock.slot + TTL + 20);
    assert_eq!(updated.max_lots_per_order, 500);
    assert_eq!(updated.lots_budget, 2_000);
    // The rate limit carries across rotation.
    assert_eq!(updated.next_order_slot, clock.slot + 1);
    assert_eq!(venue.svm.get_balance(&session), rent);
    assert_error(venue.session_order(&new_key, BUY, 100, u64::MAX, 0), "SessionRateLimited");
    venue.warp(1);
    assert_error(venue.session_order(&old_key, BUY, 500, u64::MAX, 0), "Unauthorized");
    venue.session_order(&new_key, BUY, 500, u64::MAX, 0).unwrap();
}

#[test]
fn session_closure_refunds_the_owner_and_becomes_permissionless_at_expiry() {
    let mut venue = Venue::new(1_000 * USDC);
    let owner = venue.owner.pubkey();
    let outsider = venue.outsider.insecure_clone();
    let key = Keypair::new();
    let session = session_address(venue.trader);
    venue.open_session(&key, TTL, 0, 10_000_000, 0).unwrap();
    let outsider_close = venue.close_session_ix(outsider.pubkey());
    assert_error(send(&mut venue.svm, &outsider, outsider_close.clone()), "Unauthorized");
    // Rent cannot be redirected to another account.
    let mut redirected = venue.close_session_ix(outsider.pubkey());
    redirected.accounts[2].pubkey = outsider.pubkey();
    assert_error(send(&mut venue.svm, &outsider, redirected), "Unauthorized");

    let rent = venue.svm.get_balance(&session).unwrap();
    let owner_balance = venue.svm.get_balance(&owner).unwrap();
    let close = venue.send_owner(venue.close_session_ix(owner)).unwrap();
    assert!(venue.svm.get_account(&session).is_none());
    assert_eq!(venue.svm.get_balance(&owner), Some(owner_balance + rent - close.fee));
    assert_error(venue.session_order(&key, BUY, 100, u64::MAX, 0), "AccountNotInitialized");

    venue.open_session(&key, TTL, 0, 0, 0).unwrap();
    let owner_balance = venue.svm.get_balance(&owner).unwrap();
    venue.warp(TTL);
    send(&mut venue.svm, &outsider, outsider_close).unwrap();
    assert!(venue.svm.get_account(&session).is_none());
    assert_eq!(venue.svm.get_balance(&owner), Some(owner_balance + rent));
}

#[test]
fn opening_a_session_checks_the_owner_key_ttl_and_top_up() {
    let mut venue = Venue::new(0);
    let key = Keypair::new();
    let session = session_address(venue.trader);
    let outsider = venue.outsider.insecure_clone();
    let mut unauthorized = venue.open_session_ix(key.pubkey(), TTL, 0, 0, 0);
    unauthorized.accounts[1].pubkey = outsider.pubkey();
    assert_error(send_signed(&mut venue.svm, &outsider, &[&outsider, &key], unauthorized), "Unauthorized");
    // The session key must sign.
    let mut unsigned = venue.open_session_ix(key.pubkey(), TTL, 0, 0, 0);
    unsigned.accounts[3].is_signer = false;
    assert!(venue.send_owner(unsigned).is_err());
    // The account must be the key named in the arguments.
    let other = Keypair::new();
    let mut mismatched = venue.open_session_ix(key.pubkey(), TTL, 0, 0, 0);
    mismatched.accounts[3].pubkey = other.pubkey();
    let owner = venue.owner.insecure_clone();
    assert_error(send_signed(&mut venue.svm, &owner, &[&owner, &other], mismatched), "Unauthorized");

    assert_error(venue.open_session(&key, TTL - 1, 0, 0, 0), "SessionTtlTooShort");
    assert_error(venue.open_session(&key, MAX_SESSION_TTL_SLOTS + 1, 0, 0, 0), "SessionTtlTooLong");
    assert_error(venue.open_session(&key, TTL, 0, MAX_SESSION_TOP_UP_LAMPORTS + 1, 0), "SessionTopUpTooLarge");
    assert_error(venue.open_session(&key, TTL, 0, 1, 0), "SessionTopUpBelowRentMinimum");
    // The rent minimum alone leaves nothing for fees; the reserve on top is the exact floor.
    let rent_minimum = venue.svm.minimum_balance_for_rent_exemption(0);
    assert_error(venue.open_session(&key, TTL, 0, rent_minimum, 0), "SessionTopUpBelowRentMinimum");
    assert_error(venue.open_session(&key, TTL, 0, rent_minimum + SESSION_FEE_RESERVE_LAMPORTS - 1, 0), "SessionTopUpBelowRentMinimum");
    assert!(venue.svm.get_account(&session).is_none());
    let floor = Keypair::new();
    venue.open_session(&floor, TTL, 0, rent_minimum + SESSION_FEE_RESERVE_LAMPORTS, 0).unwrap();
    let session_account: Session = venue.read(session);
    assert_eq!(session_account.key, floor.pubkey());
    venue.open_session(&key, MAX_SESSION_TTL_SLOTS, 0, MAX_SESSION_TOP_UP_LAMPORTS, 0).unwrap();
    assert_eq!(venue.svm.get_balance(&key.pubkey()), Some(MAX_SESSION_TOP_UP_LAMPORTS));
}

#[test]
fn fills_update_leaderboard_counters_and_realized_pnl() {
    let mut venue = Venue::new(10_000 * USDC);
    venue.trade(BUY, 10_000, 0).unwrap(); // 10 SOL at the $101 ask
    venue.set_mark(110_000_000);
    venue.trade(SELL, 10_000, REDUCE_ONLY).unwrap(); // closes at the $108.90 bid
    let trader = venue.trader();
    assert_eq!(trader.trade_count, 2);
    assert_eq!(trader.volume_quote, 1_010 * USDC + 1_089 * USDC);
    assert_eq!(trader.realized_pnl, 79 * USDC as i64);
    assert_eq!(trader.collateral, 10_079 * USDC);
    assert_eq!(trader.base_lots, 0);
}

#[test]
fn liquidation_closes_unhealthy_positions_and_charges_insurance() {
    let mut venue = Venue::new(1_000 * USDC);
    let liquidate = ix(accounts::Liquidate { market: venue.market, trader: venue.trader }, instruction::Liquidate {});
    venue.trade(BUY, 90_000, 0).unwrap(); // 90 SOL at $101: ~9x leverage
    assert_error(venue.send_owner(liquidate.clone()), "NotLiquidatable");

    // A 7% drop puts equity below 5% maintenance.
    venue.set_mark(93_000_000);
    venue.send_outsider_ix(liquidate);
    let trader = venue.trader();
    let market = venue.market();
    assert_eq!(trader.base_lots, 0);
    assert_eq!(trader.liquidations, 1);
    assert!(market.insurance > 0);
    assert_eq!(market.bad_debt, 0);
    assert!(trader.collateral < 1_000 * USDC);
}

#[test]
fn liquidation_records_bad_debt_instead_of_negative_collateral() {
    let mut venue = Venue::new(1_000 * USDC);
    venue.trade(BUY, 85_000, 0).unwrap();
    // Each relayer update stays under the 10% sanity bound; the position goes underwater before anyone liquidates.
    for price in [92_000_000, 85_000_000, 80_000_000] {
        venue.set_mark(price);
    }
    let liquidate = ix(accounts::Liquidate { market: venue.market, trader: venue.trader }, instruction::Liquidate {});
    venue.send_outsider_ix(liquidate);
    assert_eq!(venue.trader().collateral, 0);
    assert!(venue.market().bad_debt > 0);
}

#[test]
fn native_stop_is_public_and_cranks_at_its_trigger() {
    let mut venue = Venue::new(10_000 * USDC);
    let owner = venue.owner.pubkey();
    venue.trade(BUY, 10_000, 0).unwrap();
    let place = ix(
        accounts::PlaceNativeStop { market: venue.market, trader: venue.trader, native_stop: venue.stop, signer: owner, system_program: system_program::ID },
        instruction::PlaceNativeStop { trigger_price: 95_000_000, kind: 1, slippage_bps: 200 },
    );
    venue.send_owner(place).unwrap();
    let crank = ix(accounts::CrankNativeStop { market: venue.market, trader: venue.trader, native_stop: venue.stop }, instruction::CrankNativeStop {});
    assert_error(venue.send_owner(crank.clone()), "NotTriggered");
    venue.set_mark(95_000_000);
    venue.send_outsider_ix(crank);
    assert_eq!(venue.trader().base_lots, 0);
}

impl Venue {
    fn send_outsider_ix(&mut self, instruction: Instruction) {
        let outsider = self.outsider.insecure_clone();
        send(&mut self.svm, &outsider, instruction).unwrap();
    }
}

#[test]
fn only_the_admin_sets_the_half_spread_and_fills_use_it() {
    let mut venue = Venue::new(10_000 * USDC);
    let admin = venue.owner.pubkey();
    let outsider = venue.outsider.pubkey();
    let market = venue.market;
    let set = move |admin: Pubkey, half_spread_bps: u16| ix(
        accounts::SetHalfSpread { market, admin },
        instruction::SetHalfSpread { half_spread_bps },
    );
    let by_outsider = set(outsider, 5);
    let outsider_key = venue.outsider.insecure_clone();
    assert_error(send(&mut venue.svm, &outsider_key, by_outsider), "Unauthorized");
    assert_error(venue.send_owner(set(admin, 10_000)), "InvalidMarketConfig");
    assert_error(venue.send_owner(set(admin, 101)), "InvalidMarketConfig");
    venue.send_owner(set(admin, 100)).unwrap();
    venue.send_owner(set(admin, 5)).unwrap();
    assert_eq!(venue.market().half_spread_bps, 5);
    venue.trade(BUY, 1_000, 0).unwrap();
    // Buys fill at the mark plus 5 bps.
    assert_eq!(venue.trader().entry_price, INITIAL_MARK + INITIAL_MARK * 5 / 10_000);
}
