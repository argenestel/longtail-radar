//! Shroud Dark: perps with hidden positions. See docs/DARK-PERPS.md.
//!
//! A dark account stores its position only as ciphertext: an MXE-owned copy that the circuits read and replace, and a
//! copy encrypted to the owner. Prices come from the `paper_perps` market accounts. Collateral is one devnet dUSDC mint
//! held in a single vault; deposits are credited by the next computation, withdrawals pay out in the callback.
use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};
use arcium_anchor::prelude::*;
use arcium_client::idl::arcium::types::{CallbackAccount, CircuitSource, OffChainCircuitSource};
use arcium_macros::circuit_hash;
use paper_perps::Market;

const COMP_DEF_OFFSET_EXECUTE: u32 = comp_def_offset("dark_execute_v2");
const COMP_DEF_OFFSET_CHECK: u32 = comp_def_offset("dark_check_v2");
const COMP_DEF_OFFSET_WITHDRAW: u32 = comp_def_offset("dark_withdraw_v2");

pub const CONFIG_SEED: &[u8] = b"dark_config";
pub const MINT_SEED: &[u8] = b"dark_mint";
pub const VAULT_SEED: &[u8] = b"dark_vault";
pub const ACCOUNT_SEED: &[u8] = b"dark";
pub const MARKETS: usize = 8;
pub const MAX_ACCOUNTS_PER_OWNER: u8 = 8;
const STATE_FIELDS: usize = 7;
const VIEW_FIELDS: usize = 10;
/// Byte offset of `DarkAccount::state`, read directly by the Arx nodes.
const STATE_OFFSET: u32 = 8 + 16;
const USDC: u64 = 1_000_000;
const FAUCET_MAX: u64 = 10_000 * USDC;
const DEFAULT_CHECK_COOLDOWN_SLOTS: u64 = 50;
const DEFAULT_PENDING_TIMEOUT_SLOTS: u64 = 300;
pub const SESSION_SEED: &[u8] = b"dark_session";
/// Sessions last at most about 24 h (400 ms slots).
pub const MAX_SESSION_TTL_SLOTS: u64 = 216_000;
pub const MIN_SESSION_TTL_SLOTS: u64 = 150;
/// The most SOL one `open_session` moves to the session key (for its fees): 0.1 SOL.
pub const MAX_SESSION_TOP_UP_LAMPORTS: u64 = 100_000_000;
/// A topped-up session key keeps at least this much above its rent minimum: one computation's fees.
pub const SESSION_FEE_RESERVE_LAMPORTS: u64 = 4_000_000;
/// The most orders one session may send (the owner sets the budget, up to this).
pub const MAX_SESSION_ORDERS: u32 = 1_000;
const ASSOCIATED_TOKEN_PROGRAM: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

/// The owner's associated token account for `mint`: payouts go only there, so a closed one can always be recreated.
fn associated_address(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[owner.as_ref(), token::ID.as_ref(), mint.as_ref()], &ASSOCIATED_TOKEN_PROGRAM).0
}

// Pending kinds.
const IDLE: u8 = 0;
const PENDING_EXECUTE: u8 = 1;
const PENDING_CHECK: u8 = 2;
const PENDING_WITHDRAW: u8 = 3;

declare_id!("G8rNPJTYXfRUmwxJAPnJ39yhfpsaaA6TmLDDHPF6Ez19");

fn source(url: Option<String>, hash: [u8; 32]) -> Option<CircuitSource> {
    url.map(|source| CircuitSource::OffChain(OffChainCircuitSource { source, hash }))
}

struct Prices {
    marks: [u64; MARKETS],
    open: [bool; MARKETS],
    spreads: [u64; MARKETS],
}

/// Marks, freshness and half-spreads of the configured markets, from their `paper_perps` accounts (passed in order as
/// remaining accounts).
fn read_prices(config: &DarkConfig, accounts: &[AccountInfo], slot: u64) -> Result<Prices> {
    let mut prices = Prices { marks: [0; MARKETS], open: [false; MARKETS], spreads: [0; MARKETS] };
    let count = config.market_count as usize;
    require!(accounts.len() >= count, ErrorCode::MissingMarkets);
    for (i, info) in accounts.iter().take(count).enumerate() {
        require_keys_eq!(info.key(), config.markets[i], ErrorCode::WrongMarket);
        require_keys_eq!(*info.owner, paper_perps::ID, ErrorCode::WrongMarket);
        let data = info.try_borrow_data()?;
        let market = Market::try_deserialize(&mut data.as_ref())?;
        prices.marks[i] = market.mark_price;
        prices.open[i] = market.mark_price > 0
            && slot.checked_sub(market.mark_updated_slot).is_some_and(|age| age <= market.max_staleness_slots);
        prices.spreads[i] = u64::from(market.half_spread_bps);
    }
    Ok(prices)
}

/// The args every circuit starts with: stored state, then (after the caller's own input) prices, credit and `fresh`.
fn state_args(account: &DarkAccount, key: Pubkey) -> ArgBuilder {
    ArgBuilder::new()
        .plaintext_u128(account.state_nonce)
        .account(key, STATE_OFFSET, (32 * STATE_FIELDS) as u32)
}

fn price_args(mut args: ArgBuilder, prices: &Prices, credit: u64, fresh: bool) -> ArgBuilder {
    for mark in prices.marks {
        args = args.plaintext_u64(mark);
    }
    for open in prices.open {
        args = args.plaintext_bool(open);
    }
    for spread in prices.spreads {
        args = args.plaintext_u64(spread);
    }
    args.plaintext_u64(credit).plaintext_bool(fresh)
}

/// Queues the execute circuit for `$ctx.accounts.account`: the same computation whether the owner or a session key
/// signs (only the payer differs).
macro_rules! queue_order {
    ($ctx:ident, $offset:ident, $nonce:ident, $order:ident) => {{
        let now = Clock::get()?.slot;
        let key = $ctx.accounts.account.key();
        let prices = read_prices(&$ctx.accounts.config, $ctx.remaining_accounts, now)?;
        let account = &mut $ctx.accounts.account;
        account.begin(PENDING_EXECUTE, $offset, now)?;
        let [kind, market, is_long, lots, stop, take] = $order;
        let args = state_args(account, key)
            .x25519_pubkey(account.x25519)
            .plaintext_u128($nonce)
            .encrypted_u8(kind)
            .encrypted_u8(market)
            .encrypted_bool(is_long)
            .encrypted_u64(lots)
            .encrypted_u64(stop)
            .encrypted_u64(take);
        let args = price_args(args, &prices, account.pending_credit, !account.initialized).build();
        let callback = [CallbackAccount { pubkey: key, is_writable: true }];
        queue_computation(
            $ctx.accounts,
            $offset,
            args,
            vec![DarkExecuteV2Callback::callback_ix($offset, &$ctx.accounts.mxe_account, &callback)?],
            1,
            0,
            0,
        )?;
        emit!(DarkRequest { account: key, kind: PENDING_EXECUTE, slot: now });
        Ok(())
    }};
}

#[arcium_program]
pub mod shroud_dark {
    use super::*;

    pub fn init_config(ctx: Context<InitConfig>, markets: Vec<Pubkey>) -> Result<()> {
        require!(!markets.is_empty() && markets.len() <= MARKETS, ErrorCode::MissingMarkets);
        let mut list = [Pubkey::default(); MARKETS];
        list[..markets.len()].copy_from_slice(&markets);
        ctx.accounts.config.set_inner(DarkConfig {
            admin: ctx.accounts.admin.key(),
            mint: ctx.accounts.mint.key(),
            vault: ctx.accounts.vault.key(),
            markets: list,
            market_count: markets.len() as u8,
            check_cooldown_slots: DEFAULT_CHECK_COOLDOWN_SLOTS,
            pending_timeout_slots: DEFAULT_PENDING_TIMEOUT_SLOTS,
            accounts: 0,
            bump: ctx.bumps.config,
            mint_bump: ctx.bumps.mint,
            vault_bump: ctx.bumps.vault,
        });
        Ok(())
    }

    /// Off-chain circuits are fetched from `url` and checked against the hash compiled into this program.
    pub fn init_execute_comp_def(ctx: Context<InitExecuteCompDef>, url: Option<String>) -> Result<()> {
        ctx.accounts.sign_pda_account.bump = ctx.bumps.sign_pda_account;
        init_computation_def(ctx.accounts, source(url, circuit_hash!("dark_execute_v2")))
    }

    pub fn init_check_comp_def(ctx: Context<InitCheckCompDef>, url: Option<String>) -> Result<()> {
        init_computation_def(ctx.accounts, source(url, circuit_hash!("dark_check_v2")))
    }

    pub fn init_withdraw_comp_def(ctx: Context<InitWithdrawCompDef>, url: Option<String>) -> Result<()> {
        init_computation_def(ctx.accounts, source(url, circuit_hash!("dark_withdraw_v2")))
    }

    /// Devnet test dollars, up to 10,000 per call.
    pub fn faucet(ctx: Context<Faucet>, amount: u64) -> Result<()> {
        require!(amount > 0 && amount <= FAUCET_MAX, ErrorCode::FaucetTooLarge);
        let config = &ctx.accounts.config;
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                MintTo { mint: ctx.accounts.mint.to_account_info(), to: ctx.accounts.destination.to_account_info(), authority: config.to_account_info() },
                &[&[CONFIG_SEED, &[config.bump]]],
            ),
            amount,
        )
    }

    /// Admin: the house's capital in the vault, which pays traders' profits.
    pub fn seed_vault(ctx: Context<SeedVault>, amount: u64) -> Result<()> {
        let config = &ctx.accounts.config;
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                MintTo { mint: ctx.accounts.mint.to_account_info(), to: ctx.accounts.vault.to_account_info(), authority: config.to_account_info() },
                &[&[CONFIG_SEED, &[config.bump]]],
            ),
            amount,
        )
    }

    pub fn set_params(ctx: Context<SetParams>, check_cooldown_slots: u64, pending_timeout_slots: u64) -> Result<()> {
        require!(pending_timeout_slots >= 50, ErrorCode::InvalidParams);
        let config = &mut ctx.accounts.config;
        config.check_cooldown_slots = check_cooldown_slots;
        config.pending_timeout_slots = pending_timeout_slots;
        Ok(())
    }

    /// A new dark account. `x25519` is the owner's encryption key, derived in the browser from a wallet signature.
    pub fn open_account(ctx: Context<OpenAccount>, index: u8, x25519: [u8; 32]) -> Result<()> {
        require!(index < MAX_ACCOUNTS_PER_OWNER, ErrorCode::InvalidIndex);
        require!(x25519 != [0; 32], ErrorCode::InvalidKey);
        let account = &mut ctx.accounts.account;
        account.owner = ctx.accounts.owner.key();
        account.x25519 = x25519;
        account.index = index;
        account.bump = ctx.bumps.account;
        ctx.accounts.config.accounts += 1;
        emit!(DarkOpened { account: account.key(), owner: account.owner, index });
        Ok(())
    }

    /// Moves collateral into the vault. It is credited (inside the encryption) by the next computation.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer { from: ctx.accounts.source.to_account_info(), to: ctx.accounts.vault.to_account_info(), authority: ctx.accounts.owner.to_account_info() },
            ),
            amount,
        )?;
        let account = &mut ctx.accounts.account;
        account.uncredited = account.uncredited.checked_add(amount).ok_or(ErrorCode::MathOverflow)?;
        emit!(DarkDeposit { account: account.key(), amount });
        Ok(())
    }

    /// An encrypted order (kind, market, side, lots, stop, take-profit), encrypted to the MXE with the owner's key.
    pub fn execute(
        ctx: Context<Execute>,
        computation_offset: u64,
        nonce: u128,
        order: [[u8; 32]; 6],
    ) -> Result<()> {
        queue_order!(ctx, computation_offset, nonce, order)
    }

    /// `execute` signed by the owner's session key instead of the owner (see `open_session`).
    ///
    /// Replay protection: the order's nonce must be the session key's tag (its first 8 bytes) in the high 64 bits and
    /// a sequence above every earlier one in the low 64 bits. A stolen session key could otherwise resend ciphertexts
    /// from the owner's public history (it cannot make new ones without the viewing key). The rising sequence also
    /// keeps nonces unique under the owner's encryption key, across all of their accounts.
    pub fn execute_session(
        ctx: Context<ExecuteSession>,
        computation_offset: u64,
        nonce: u128,
        order: [[u8; 32]; 6],
    ) -> Result<()> {
        let now = Clock::get()?.slot;
        let session = &mut ctx.accounts.session;
        require!(now < session.expires_slot, ErrorCode::SessionExpired);
        require!(now >= session.next_order_slot, ErrorCode::SessionRateLimited);
        require!(session.orders_left > 0, ErrorCode::SessionBudgetExhausted);
        let seq = nonce as u64;
        require!((nonce >> 64) as u64 == session_tag(&session.key) && seq > session.seq, ErrorCode::StaleSessionNonce);
        session.seq = seq;
        session.orders_left -= 1;
        session.next_order_slot = now.saturating_add(1);
        queue_order!(ctx, computation_offset, nonce, order)
    }

    /// Authorizes `session_key`, a key held in the owner's browser (it signs too), to send `execute_session` orders
    /// (trades, triggers, closes) on all of the owner's dark accounts for `ttl_slots`, at most `order_budget` of them and
    /// one per slot. It cannot open accounts, deposit, withdraw or claim: funds only ever leave to the owner's own token
    /// account. `top_up_lamports` pays the key's fees (zero skips the transfer). Replaces any current session; the same
    /// key keeps its nonce sequence and rate limit.
    pub fn open_session(ctx: Context<OpenSession>, ttl_slots: u64, top_up_lamports: u64, order_budget: u32) -> Result<()> {
        require!((MIN_SESSION_TTL_SLOTS..=MAX_SESSION_TTL_SLOTS).contains(&ttl_slots), ErrorCode::InvalidParams);
        require!(top_up_lamports <= MAX_SESSION_TOP_UP_LAMPORTS, ErrorCode::InvalidParams);
        require!((1..=MAX_SESSION_ORDERS).contains(&order_budget), ErrorCode::InvalidParams);
        let now = Clock::get()?.slot;
        if top_up_lamports > 0 {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.key(),
                    system_program::Transfer {
                        from: ctx.accounts.owner.to_account_info(),
                        to: ctx.accounts.session_key.to_account_info(),
                    },
                ),
                top_up_lamports,
            )?;
            require!(
                ctx.accounts.session_key.lamports()
                    >= Rent::get()?.minimum_balance(0).saturating_add(SESSION_FEE_RESERVE_LAMPORTS),
                ErrorCode::SessionUnderfunded
            );
        }
        let key = ctx.accounts.session_key.key();
        let session = &ctx.accounts.session;
        // A new key starts a new nonce space (its own tag); the same key must never restart its sequence.
        let seq = if session.key == key { session.seq } else { 0 };
        let next_order_slot = session.next_order_slot;
        ctx.accounts.session.set_inner(DarkSession {
            owner: ctx.accounts.owner.key(),
            key,
            expires_slot: now.checked_add(ttl_slots).ok_or(ErrorCode::MathOverflow)?,
            seq,
            next_order_slot,
            orders_left: order_budget,
            bump: ctx.bumps.session,
        });
        Ok(())
    }

    /// The owner can end the session any time; anyone can once it expired. The rent returns to the owner. If the
    /// session key signs too, its SOL goes back to the owner in the same instruction.
    pub fn close_session(ctx: Context<CloseSession>) -> Result<()> {
        require!(
            ctx.accounts.caller.key() == ctx.accounts.owner.key()
                || Clock::get()?.slot >= ctx.accounts.session.expires_slot,
            ErrorCode::Unauthorized
        );
        if let (Some(key), Some(system)) = (&ctx.accounts.session_key, &ctx.accounts.system_program) {
            require_keys_eq!(key.key(), ctx.accounts.session.key, ErrorCode::InvalidSessionKey);
            let lamports = key.lamports();
            if lamports > 0 {
                system_program::transfer(
                    CpiContext::new(
                        system.key(),
                        system_program::Transfer { from: key.to_account_info(), to: ctx.accounts.owner.to_account_info() },
                    ),
                    lamports,
                )?;
            }
        }
        Ok(())
    }

    /// Settles an account: credits deposits, fires stops and take-profits, liquidates. Anyone may call it (the keeper
    /// does, for every account); others than the owner wait `check_cooldown_slots` after the last update.
    pub fn check(ctx: Context<Check>, computation_offset: u64) -> Result<()> {
        let now = Clock::get()?.slot;
        let key = ctx.accounts.account.key();
        let config = &ctx.accounts.config;
        let prices = read_prices(config, ctx.remaining_accounts, now)?;
        let account = &mut ctx.accounts.account;
        if ctx.accounts.payer.key() != account.owner {
            let next = account.last_update_slot.saturating_add(config.check_cooldown_slots);
            require!(now >= next, ErrorCode::CheckCooldown);
        }
        account.begin(PENDING_CHECK, computation_offset, now)?;
        // The viewer's nonce is unused: the circuits encrypt the view under a fresh MPC-random nonce.
        let args = state_args(account, key).x25519_pubkey(account.x25519).plaintext_u128(0);
        let args = price_args(args, &prices, account.pending_credit, !account.initialized).build();
        let callback = [CallbackAccount { pubkey: key, is_writable: true }];
        queue_computation(
            ctx.accounts,
            computation_offset,
            args,
            vec![DarkCheckV2Callback::callback_ix(computation_offset, &ctx.accounts.mxe_account, &callback)?],
            1,
            0,
            0,
        )?;
        emit!(DarkRequest { account: key, kind: PENDING_CHECK, slot: now });
        Ok(())
    }

    /// Asks the circuit to release `amount` to the owner's token account. If it allows it, the callback records the
    /// payout and `claim` transfers it (the callback itself cannot carry the token accounts: Arcium callbacks are
    /// limited to one transaction).
    pub fn withdraw(ctx: Context<Withdraw>, computation_offset: u64, amount: u64) -> Result<()> {
        require!(amount > 0, ErrorCode::InvalidAmount);
        require!(ctx.accounts.account.payout == 0, ErrorCode::UnclaimedPayout);
        let now = Clock::get()?.slot;
        let key = ctx.accounts.account.key();
        let prices = read_prices(&ctx.accounts.config, ctx.remaining_accounts, now)?;
        let destination = ctx.accounts.destination.key();
        let account = &mut ctx.accounts.account;
        account.begin(PENDING_WITHDRAW, computation_offset, now)?;
        account.pending_amount = amount;
        account.pending_destination = destination;
        // The viewer's nonce is unused: the circuits encrypt the view under a fresh MPC-random nonce.
        let args = state_args(account, key).x25519_pubkey(account.x25519).plaintext_u128(0);
        let args = price_args(args, &prices, account.pending_credit, !account.initialized).plaintext_u64(amount).build();
        let callback = [CallbackAccount { pubkey: key, is_writable: true }];
        queue_computation(
            ctx.accounts,
            computation_offset,
            args,
            vec![DarkWithdrawV2Callback::callback_ix(computation_offset, &ctx.accounts.mxe_account, &callback)?],
            1,
            0,
            0,
        )?;
        emit!(DarkRequest { account: key, kind: PENDING_WITHDRAW, slot: now });
        Ok(())
    }

    /// After the timeout, anyone may clear a computation that never came back. Nothing is lost: the state is unchanged
    /// and uncredited deposits stay uncredited.
    pub fn clear_pending(ctx: Context<ClearPending>) -> Result<()> {
        let now = Clock::get()?.slot;
        let account = &mut ctx.accounts.account;
        require!(account.pending != IDLE, ErrorCode::NotPending);
        require!(
            now >= account.pending_since.saturating_add(ctx.accounts.config.pending_timeout_slots),
            ErrorCode::PendingNotTimedOut
        );
        account.clear();
        Ok(())
    }

    #[arcium_callback(encrypted_ix = "dark_execute_v2")]
    pub fn dark_execute_v2_callback(
        ctx: Context<DarkExecuteV2Callback>,
        output: SignedComputationOutputs<DarkExecuteV2Output>,
    ) -> Result<()> {
        let account = &mut ctx.accounts.account;
        if !account.is_pending(PENDING_EXECUTE, &ctx.accounts.computation_account, &ctx.accounts.mxe_account) {
            return Ok(());
        }
        match output.verify_output(&ctx.accounts.cluster_account, &ctx.accounts.computation_account) {
            Ok(DarkExecuteV2Output { field_0: DarkExecuteV2OutputStruct0 { field_0: state, field_1: view } }) => {
                account.store(state, view)
            }
            Err(_) => account.clear(),
        }
        Ok(())
    }

    #[arcium_callback(encrypted_ix = "dark_check_v2")]
    pub fn dark_check_v2_callback(
        ctx: Context<DarkCheckV2Callback>,
        output: SignedComputationOutputs<DarkCheckV2Output>,
    ) -> Result<()> {
        let account = &mut ctx.accounts.account;
        if !account.is_pending(PENDING_CHECK, &ctx.accounts.computation_account, &ctx.accounts.mxe_account) {
            return Ok(());
        }
        match output.verify_output(&ctx.accounts.cluster_account, &ctx.accounts.computation_account) {
            Ok(DarkCheckV2Output { field_0: DarkCheckV2OutputStruct0 { field_0: state, field_1: view } }) => {
                account.store(state, view)
            }
            Err(_) => account.clear(),
        }
        Ok(())
    }

    #[arcium_callback(encrypted_ix = "dark_withdraw_v2")]
    pub fn dark_withdraw_v2_callback(
        ctx: Context<DarkWithdrawV2Callback>,
        output: SignedComputationOutputs<DarkWithdrawV2Output>,
    ) -> Result<()> {
        let account = &mut ctx.accounts.account;
        if !account.is_pending(PENDING_WITHDRAW, &ctx.accounts.computation_account, &ctx.accounts.mxe_account) {
            return Ok(());
        }
        let Ok(DarkWithdrawV2Output { field_0: DarkWithdrawV2OutputStruct0 { field_0: state, field_1: view, field_2: ok } }) =
            output.verify_output(&ctx.accounts.cluster_account, &ctx.accounts.computation_account)
        else {
            account.clear();
            return Ok(());
        };
        let amount = account.pending_amount;
        let destination = account.pending_destination;
        account.store(state, view);
        if ok {
            account.payout = amount;
            account.payout_destination = destination;
        }
        Ok(())
    }

    /// Pays an approved withdrawal from the vault to the destination the owner named. Anyone may send it.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let amount = ctx.accounts.account.payout;
        require!(amount > 0, ErrorCode::NothingToClaim);
        let config = &ctx.accounts.config;
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.destination.to_account_info(),
                    authority: config.to_account_info(),
                },
                &[&[CONFIG_SEED, &[config.bump]]],
            ),
            amount,
        )?;
        let account = &mut ctx.accounts.account;
        account.payout = 0;
        account.payout_destination = Pubkey::default();
        emit!(DarkWithdrawal { account: account.key(), amount });
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct DarkConfig {
    pub admin: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    /// `paper_perps` market accounts, in market-index order (the circuits' market numbers).
    pub markets: [Pubkey; MARKETS],
    pub market_count: u8,
    pub check_cooldown_slots: u64,
    pub pending_timeout_slots: u64,
    pub accounts: u64,
    pub bump: u8,
    pub mint_bump: u8,
    pub vault_bump: u8,
}

/// An owner's order session: `key` may send `execute_session` for the owner's accounts until `expires_slot`.
#[account]
#[derive(InitSpace)]
pub struct DarkSession {
    pub owner: Pubkey,
    pub key: Pubkey,
    pub expires_slot: u64,
    /// The last order nonce's sequence (see `execute_session`).
    pub seq: u64,
    pub next_order_slot: u64,
    pub orders_left: u32,
    pub bump: u8,
}

/// The high 64 bits a session order's nonce must carry: the session key's first 8 bytes.
fn session_tag(key: &Pubkey) -> u64 {
    let bytes = key.to_bytes();
    u64::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7]])
}

/// `state` must stay first: the Arx nodes read it at `STATE_OFFSET`.
#[account]
#[derive(InitSpace)]
pub struct DarkAccount {
    pub state_nonce: u128,
    pub state: [[u8; 32]; STATE_FIELDS],
    /// The owner's copy: collateral, market, side, lots, entry, stop, take, status, event, fill.
    pub view_nonce: u128,
    pub view: [[u8; 32]; VIEW_FIELDS],
    pub owner: Pubkey,
    pub x25519: [u8; 32],
    pub index: u8,
    pub initialized: bool,
    /// Deposited but not yet credited inside the encryption.
    pub uncredited: u64,
    pub pending: u8,
    pub pending_offset: u64,
    pub pending_since: u64,
    pub pending_credit: u64,
    pub pending_amount: u64,
    pub pending_destination: Pubkey,
    pub updates: u64,
    pub last_update_slot: u64,
    pub bump: u8,
    /// A withdrawal the circuit approved, waiting for `claim`.
    pub payout: u64,
    pub payout_destination: Pubkey,
}

impl DarkAccount {
    fn begin(&mut self, kind: u8, offset: u64, now: u64) -> Result<()> {
        require!(self.pending == IDLE, ErrorCode::Pending);
        self.pending = kind;
        self.pending_offset = offset;
        self.pending_since = now;
        self.pending_credit = self.uncredited;
        Ok(())
    }

    fn is_pending(&self, kind: u8, computation: &AccountInfo, mxe: &Account<MXEAccount>) -> bool {
        self.pending == kind && computation.key() == derive_comp_pda!(self.pending_offset, mxe)
    }

    fn clear(&mut self) {
        self.pending = IDLE;
        self.pending_offset = 0;
        self.pending_since = 0;
        self.pending_credit = 0;
        self.pending_amount = 0;
        self.pending_destination = Pubkey::default();
    }

    fn store(&mut self, state: MXEEncryptedStruct<STATE_FIELDS>, view: SharedEncryptedStruct<VIEW_FIELDS>) {
        self.state_nonce = state.nonce;
        self.state = state.ciphertexts;
        self.view_nonce = view.nonce;
        self.view = view.ciphertexts;
        self.initialized = true;
        self.uncredited = self.uncredited.saturating_sub(self.pending_credit);
        self.updates += 1;
        self.last_update_slot = Clock::get().map(|clock| clock.slot).unwrap_or(self.last_update_slot);
        self.clear();
    }
}

#[event]
pub struct DarkOpened {
    pub account: Pubkey,
    pub owner: Pubkey,
    pub index: u8,
}

#[event]
pub struct DarkDeposit {
    pub account: Pubkey,
    pub amount: u64,
}

/// A computation was queued. Says only which kind; the order itself is encrypted.
#[event]
pub struct DarkRequest {
    pub account: Pubkey,
    pub kind: u8,
    pub slot: u64,
}

#[event]
pub struct DarkWithdrawal {
    pub account: Pubkey,
    pub amount: u64,
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + DarkConfig::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(init, payer = admin, seeds = [MINT_SEED], bump, mint::decimals = 6, mint::authority = config)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(init, payer = admin, seeds = [VAULT_SEED], bump, token::mint = mint, token::authority = config)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct Faucet<'info> {
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(mut)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = mint)]
    pub destination: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SeedVault<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::Unauthorized, has_one = mint, has_one = vault)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(mut)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SetParams<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::Unauthorized)]
    pub config: Box<Account<'info, DarkConfig>>,
}

#[derive(Accounts)]
#[instruction(index: u8)]
pub struct OpenAccount<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(
        init,
        payer = owner,
        space = 8 + DarkAccount::INIT_SPACE,
        seeds = [ACCOUNT_SEED, owner.key().as_ref(), &[index]],
        bump,
    )]
    pub account: Box<Account<'info, DarkAccount>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = vault)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(mut, has_one = owner @ ErrorCode::Unauthorized)]
    pub account: Box<Account<'info, DarkAccount>>,
    #[account(mut, token::mint = config.mint, token::authority = owner)]
    pub source: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ClearPending<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(mut)]
    pub account: Box<Account<'info, DarkAccount>>,
}

#[queue_computation_accounts("dark_execute_v2", owner)]
#[derive(Accounts)]
#[instruction(computation_offset: u64)]
pub struct Execute<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(mut, has_one = owner @ ErrorCode::Unauthorized)]
    pub account: Box<Account<'info, DarkAccount>>,
    #[account(mut, seeds = [&SIGN_PDA_SEED], bump = sign_pda_account.bump, address = derive_sign_pda!())]
    pub sign_pda_account: Account<'info, ArciumSignerAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_mempool_pda!(mxe_account))]
    pub mempool_account: UncheckedAccount<'info>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_execpool_pda!(mxe_account))]
    pub executing_pool: UncheckedAccount<'info>,
    /// CHECK: Arcium initializes the computation account here.
    #[account(mut, address = derive_comp_pda!(computation_offset, mxe_account))]
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_EXECUTE))]
    pub comp_def_account: Box<Account<'info, ComputationDefinitionAccount>>,
    #[account(mut, address = derive_cluster_pda!(mxe_account))]
    pub cluster_account: Box<Account<'info, Cluster>>,
    #[account(mut, address = ARCIUM_FEE_POOL_ACCOUNT_ADDRESS)]
    pub pool_account: Box<Account<'info, FeePool>>,
    #[account(mut, address = ARCIUM_CLOCK_ACCOUNT_ADDRESS)]
    pub clock_account: Box<Account<'info, ClockAccount>>,
    pub system_program: Program<'info, System>,
    pub arcium_program: Program<'info, Arcium>,
}

#[queue_computation_accounts("dark_execute_v2", session_key)]
#[derive(Accounts)]
#[instruction(computation_offset: u64)]
pub struct ExecuteSession<'info> {
    #[account(mut)]
    pub session_key: Signer<'info>,
    #[account(mut, seeds = [SESSION_SEED, account.owner.as_ref()], bump = session.bump,
        constraint = session.key == session_key.key() @ ErrorCode::Unauthorized)]
    pub session: Box<Account<'info, DarkSession>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(mut)]
    pub account: Box<Account<'info, DarkAccount>>,
    #[account(mut, seeds = [&SIGN_PDA_SEED], bump = sign_pda_account.bump, address = derive_sign_pda!())]
    pub sign_pda_account: Account<'info, ArciumSignerAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_mempool_pda!(mxe_account))]
    pub mempool_account: UncheckedAccount<'info>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_execpool_pda!(mxe_account))]
    pub executing_pool: UncheckedAccount<'info>,
    /// CHECK: Arcium initializes the computation account here.
    #[account(mut, address = derive_comp_pda!(computation_offset, mxe_account))]
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_EXECUTE))]
    pub comp_def_account: Box<Account<'info, ComputationDefinitionAccount>>,
    #[account(mut, address = derive_cluster_pda!(mxe_account))]
    pub cluster_account: Box<Account<'info, Cluster>>,
    #[account(mut, address = ARCIUM_FEE_POOL_ACCOUNT_ADDRESS)]
    pub pool_account: Box<Account<'info, FeePool>>,
    #[account(mut, address = ARCIUM_CLOCK_ACCOUNT_ADDRESS)]
    pub clock_account: Box<Account<'info, ClockAccount>>,
    pub system_program: Program<'info, System>,
    pub arcium_program: Program<'info, Arcium>,
}

#[derive(Accounts)]
pub struct OpenSession<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init_if_needed, payer = owner, space = 8 + DarkSession::INIT_SPACE,
        seeds = [SESSION_SEED, owner.key().as_ref()], bump)]
    pub session: Account<'info, DarkSession>,
    /// Signs to prove the browser holds it; a plain system account, so it can only pay fees.
    #[account(mut, owner = system_program::ID @ ErrorCode::InvalidSessionKey,
        constraint = session_key.data_is_empty() @ ErrorCode::InvalidSessionKey)]
    pub session_key: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseSession<'info> {
    #[account(mut, close = owner, seeds = [SESSION_SEED, owner.key().as_ref()], bump = session.bump,
        has_one = owner @ ErrorCode::Unauthorized)]
    pub session: Account<'info, DarkSession>,
    /// CHECK: The session's owner, checked by `has_one`; receives the rent.
    #[account(mut)]
    pub owner: UncheckedAccount<'info>,
    pub caller: Signer<'info>,
    /// Optional: when the session key signs, its SOL returns to the owner.
    #[account(mut)]
    pub session_key: Option<Signer<'info>>,
    pub system_program: Option<Program<'info, System>>,
}

#[queue_computation_accounts("dark_check_v2", payer)]
#[derive(Accounts)]
#[instruction(computation_offset: u64)]
pub struct Check<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(mut)]
    pub account: Box<Account<'info, DarkAccount>>,
    #[account(mut, seeds = [&SIGN_PDA_SEED], bump = sign_pda_account.bump, address = derive_sign_pda!())]
    pub sign_pda_account: Account<'info, ArciumSignerAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_mempool_pda!(mxe_account))]
    pub mempool_account: UncheckedAccount<'info>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_execpool_pda!(mxe_account))]
    pub executing_pool: UncheckedAccount<'info>,
    /// CHECK: Arcium initializes the computation account here.
    #[account(mut, address = derive_comp_pda!(computation_offset, mxe_account))]
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_CHECK))]
    pub comp_def_account: Box<Account<'info, ComputationDefinitionAccount>>,
    #[account(mut, address = derive_cluster_pda!(mxe_account))]
    pub cluster_account: Box<Account<'info, Cluster>>,
    #[account(mut, address = ARCIUM_FEE_POOL_ACCOUNT_ADDRESS)]
    pub pool_account: Box<Account<'info, FeePool>>,
    #[account(mut, address = ARCIUM_CLOCK_ACCOUNT_ADDRESS)]
    pub clock_account: Box<Account<'info, ClockAccount>>,
    pub system_program: Program<'info, System>,
    pub arcium_program: Program<'info, Arcium>,
}

#[queue_computation_accounts("dark_withdraw_v2", owner)]
#[derive(Accounts)]
#[instruction(computation_offset: u64)]
pub struct Withdraw<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(mut, has_one = owner @ ErrorCode::Unauthorized)]
    pub account: Box<Account<'info, DarkAccount>>,
    #[account(
        token::mint = config.mint,
        token::authority = owner,
        address = associated_address(&owner.key(), &config.mint) @ ErrorCode::WrongDestination,
    )]
    pub destination: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [&SIGN_PDA_SEED], bump = sign_pda_account.bump, address = derive_sign_pda!())]
    pub sign_pda_account: Account<'info, ArciumSignerAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_mempool_pda!(mxe_account))]
    pub mempool_account: UncheckedAccount<'info>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_execpool_pda!(mxe_account))]
    pub executing_pool: UncheckedAccount<'info>,
    /// CHECK: Arcium initializes the computation account here.
    #[account(mut, address = derive_comp_pda!(computation_offset, mxe_account))]
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_WITHDRAW))]
    pub comp_def_account: Box<Account<'info, ComputationDefinitionAccount>>,
    #[account(mut, address = derive_cluster_pda!(mxe_account))]
    pub cluster_account: Box<Account<'info, Cluster>>,
    #[account(mut, address = ARCIUM_FEE_POOL_ACCOUNT_ADDRESS)]
    pub pool_account: Box<Account<'info, FeePool>>,
    #[account(mut, address = ARCIUM_CLOCK_ACCOUNT_ADDRESS)]
    pub clock_account: Box<Account<'info, ClockAccount>>,
    pub system_program: Program<'info, System>,
    pub arcium_program: Program<'info, Arcium>,
}

#[callback_accounts("dark_execute_v2")]
#[derive(Accounts)]
pub struct DarkExecuteV2Callback<'info> {
    pub arcium_program: Program<'info, Arcium>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_EXECUTE))]
    pub comp_def_account: Account<'info, ComputationDefinitionAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Account<'info, MXEAccount>,
    /// CHECK: Validated by Arcium; matched against the account's pending offset.
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_cluster_pda!(mxe_account))]
    pub cluster_account: Account<'info, Cluster>,
    /// CHECK: The instructions sysvar.
    #[account(address = ::arcium_anchor::solana_instructions_sysvar::ID)]
    pub instructions_sysvar: UncheckedAccount<'info>,
    #[account(mut)]
    pub account: Box<Account<'info, DarkAccount>>,
}

#[callback_accounts("dark_check_v2")]
#[derive(Accounts)]
pub struct DarkCheckV2Callback<'info> {
    pub arcium_program: Program<'info, Arcium>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_CHECK))]
    pub comp_def_account: Account<'info, ComputationDefinitionAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Account<'info, MXEAccount>,
    /// CHECK: Validated by Arcium; matched against the account's pending offset.
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_cluster_pda!(mxe_account))]
    pub cluster_account: Account<'info, Cluster>,
    /// CHECK: The instructions sysvar.
    #[account(address = ::arcium_anchor::solana_instructions_sysvar::ID)]
    pub instructions_sysvar: UncheckedAccount<'info>,
    #[account(mut)]
    pub account: Box<Account<'info, DarkAccount>>,
}

#[callback_accounts("dark_withdraw_v2")]
#[derive(Accounts)]
pub struct DarkWithdrawV2Callback<'info> {
    pub arcium_program: Program<'info, Arcium>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_WITHDRAW))]
    pub comp_def_account: Account<'info, ComputationDefinitionAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Account<'info, MXEAccount>,
    /// CHECK: Validated by Arcium; matched against the account's pending offset.
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_cluster_pda!(mxe_account))]
    pub cluster_account: Account<'info, Cluster>,
    /// CHECK: The instructions sysvar.
    #[account(address = ::arcium_anchor::solana_instructions_sysvar::ID)]
    pub instructions_sysvar: UncheckedAccount<'info>,
    #[account(mut)]
    pub account: Box<Account<'info, DarkAccount>>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = vault)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(mut)]
    pub account: Box<Account<'info, DarkAccount>>,
    #[account(mut)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = account.payout_destination @ ErrorCode::WrongDestination)]
    pub destination: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

macro_rules! init_comp_def_accounts {
    ($name:ident, $circuit:literal) => {
        #[init_computation_definition_accounts($circuit, payer)]
        #[derive(Accounts)]
        pub struct $name<'info> {
            #[account(mut)]
            pub payer: Signer<'info>,
            #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.admin == payer.key() @ ErrorCode::Unauthorized)]
            pub config: Box<Account<'info, DarkConfig>>,
            #[account(mut, address = derive_mxe_pda!())]
            pub mxe_account: Box<Account<'info, MXEAccount>>,
            /// CHECK: Initialized and validated by the Arcium program.
            #[account(mut)]
            pub comp_def_account: UncheckedAccount<'info>,
            /// CHECK: Validated by the Arcium program.
            #[account(mut, address = derive_mxe_lut_pda!(mxe_account.lut_offset_slot))]
            pub address_lookup_table: UncheckedAccount<'info>,
            /// CHECK: The Address Lookup Table program.
            #[account(address = LUT_PROGRAM_ID)]
            pub lut_program: UncheckedAccount<'info>,
            pub arcium_program: Program<'info, Arcium>,
            pub system_program: Program<'info, System>,
        }
    };
}

#[init_computation_definition_accounts("dark_execute_v2", payer)]
#[derive(Accounts)]
pub struct InitExecuteCompDef<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.admin == payer.key() @ ErrorCode::Unauthorized)]
    pub config: Box<Account<'info, DarkConfig>>,
    #[account(init_if_needed, space = 9, payer = payer, seeds = [&SIGN_PDA_SEED], bump, address = derive_sign_pda!())]
    pub sign_pda_account: Account<'info, ArciumSignerAccount>,
    #[account(mut, address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    /// CHECK: Initialized and validated by the Arcium program.
    #[account(mut)]
    pub comp_def_account: UncheckedAccount<'info>,
    /// CHECK: Validated by the Arcium program.
    #[account(mut, address = derive_mxe_lut_pda!(mxe_account.lut_offset_slot))]
    pub address_lookup_table: UncheckedAccount<'info>,
    /// CHECK: The Address Lookup Table program.
    #[account(address = LUT_PROGRAM_ID)]
    pub lut_program: UncheckedAccount<'info>,
    pub arcium_program: Program<'info, Arcium>,
    pub system_program: Program<'info, System>,
}

init_comp_def_accounts!(InitCheckCompDef, "dark_check_v2");
init_comp_def_accounts!(InitWithdrawCompDef, "dark_withdraw_v2");

#[error_code]
pub enum ErrorCode {
    #[msg("Another computation for this account is pending")]
    Pending,
    #[msg("No computation is pending")]
    NotPending,
    #[msg("The pending computation has not timed out yet")]
    PendingNotTimedOut,
    #[msg("Checked too recently; the owner can check any time")]
    CheckCooldown,
    #[msg("Market accounts are missing")]
    MissingMarkets,
    #[msg("Wrong market account")]
    WrongMarket,
    #[msg("Not the owner or admin")]
    Unauthorized,
    #[msg("Faucet amount must be 1 to 10,000 dUSDC")]
    FaucetTooLarge,
    #[msg("Amount must be positive")]
    InvalidAmount,
    #[msg("Account index too large")]
    InvalidIndex,
    #[msg("Invalid encryption key")]
    InvalidKey,
    #[msg("Invalid parameters")]
    InvalidParams,
    #[msg("Withdrawal destination changed")]
    WrongDestination,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Claim the approved withdrawal first")]
    UnclaimedPayout,
    #[msg("No approved withdrawal to claim")]
    NothingToClaim,
    #[msg("The session has expired")]
    SessionExpired,
    #[msg("The session key needs more SOL for fees")]
    SessionUnderfunded,
    #[msg("The session key must be an empty system account that signs")]
    InvalidSessionKey,
    #[msg("One session order per slot")]
    SessionRateLimited,
    #[msg("The session's order budget is used up")]
    SessionBudgetExhausted,
    #[msg("Session order nonce is stale or not from this session")]
    StaleSessionNonce,
}
