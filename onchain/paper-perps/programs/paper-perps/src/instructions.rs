use anchor_lang::{prelude::*, system_program};
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{error::ErrorCode, state::*};

pub const MARKET_SEED: &[u8] = b"market";
pub const MARKET_VERSION: &[u8] = b"v2";
pub const SESSION_SEED: &[u8] = b"session";

#[derive(Accounts)]
#[instruction(symbol: [u8; 8])]
pub struct InitMarket<'info> {
    #[account(init, payer = admin, space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, MARKET_VERSION, symbol.as_ref()], bump)]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, seeds = [b"mint", market.key().as_ref()], bump,
        mint::decimals = 6, mint::authority = market)]
    pub collateral_mint: Account<'info, Mint>,
    #[account(init, payer = admin, seeds = [b"vault", market.key().as_ref()], bump,
        token::mint = collateral_mint, token::authority = market)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateMark<'info> {
    #[account(mut, has_one = oracle_authority @ ErrorCode::Unauthorized)]
    pub market: Account<'info, Market>,
    pub oracle_authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct SetOracleAuthority<'info> {
    #[account(mut, has_one = admin @ ErrorCode::Unauthorized)]
    pub market: Account<'info, Market>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct SetHalfSpread<'info> {
    #[account(mut, has_one = admin @ ErrorCode::Unauthorized)]
    pub market: Account<'info, Market>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(index: u8)]
pub struct RegisterTrader<'info> {
    pub market: Account<'info, Market>,
    #[account(init, payer = authority, space = 8 + Trader::INIT_SPACE,
        seeds = [b"trader", market.key().as_ref(), authority.key().as_ref(), &[index]], bump)]
    pub trader: Account<'info, Trader>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

/// Devnet only: mint test collateral to a wallet, rate-limited per wallet.
#[derive(Accounts)]
pub struct Faucet<'info> {
    #[account(has_one = collateral_mint)]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub collateral_mint: Account<'info, Mint>,
    #[account(init_if_needed, payer = wallet, space = 8 + FaucetClaim::INIT_SPACE,
        seeds = [b"faucet", market.key().as_ref(), wallet.key().as_ref()], bump)]
    pub claim: Account<'info, FaucetClaim>,
    #[account(init_if_needed, payer = wallet,
        associated_token::mint = collateral_mint, associated_token::authority = wallet)]
    pub ata: Account<'info, TokenAccount>,
    #[account(mut)]
    pub wallet: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

/// Devnet only: the admin funds the venue's counterparty liquidity in the vault.
#[derive(Accounts)]
pub struct SeedHouse<'info> {
    #[account(mut, has_one = admin @ ErrorCode::Unauthorized, has_one = collateral_mint, has_one = vault)]
    pub market: Account<'info, Market>,
    pub admin: Signer<'info>,
    #[account(mut)]
    pub collateral_mint: Account<'info, Mint>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct MoveCollateral<'info> {
    #[account(mut, has_one = collateral_mint, has_one = vault)]
    pub market: Account<'info, Market>,
    #[account(mut, has_one = authority @ ErrorCode::Unauthorized, has_one = market @ ErrorCode::WrongMarket)]
    pub trader: Account<'info, Trader>,
    pub authority: Signer<'info>,
    pub collateral_mint: Account<'info, Mint>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, associated_token::mint = collateral_mint, associated_token::authority = authority)]
    pub ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

/// Phoenix `DelegateTrader`: the owner names a position authority that may trade (not withdraw).
#[derive(Accounts)]
pub struct DelegateTrader<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority @ ErrorCode::Unauthorized)]
    pub trader: Account<'info, Trader>,
    /// CHECK: The owner can designate any key, including a program-derived address.
    pub new_position_authority: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(key: Pubkey)]
pub struct OpenSession<'info> {
    #[account(has_one = authority @ ErrorCode::Unauthorized)]
    pub trader: Account<'info, Trader>,
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init_if_needed, payer = authority, space = 8 + Session::INIT_SPACE,
        seeds = [SESSION_SEED, trader.key().as_ref()], bump)]
    pub session: Account<'info, Session>,
    #[account(mut, address = key @ ErrorCode::Unauthorized,
        owner = system_program::ID @ ErrorCode::InvalidSessionKey,
        constraint = session_key.data_is_empty() @ ErrorCode::InvalidSessionKey)]
    pub session_key: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseSession<'info> {
    #[account(has_one = authority @ ErrorCode::Unauthorized)]
    pub trader: Account<'info, Trader>,
    #[account(mut, close = authority, seeds = [SESSION_SEED, trader.key().as_ref()],
        bump = session.bump, has_one = trader @ ErrorCode::Unauthorized)]
    pub session: Account<'info, Session>,
    /// CHECK: The trader's authority receives the session rent.
    #[account(mut)]
    pub authority: UncheckedAccount<'info>,
    pub caller: Signer<'info>,
}

/// Phoenix `PlaceMarketOrder`: signed by the trader authority or its position authority.
#[derive(Accounts)]
pub struct PlaceMarketOrder<'info> {
    pub market: Account<'info, Market>,
    #[account(mut, has_one = market @ ErrorCode::WrongMarket,
        constraint = trader.can_trade(signer.key()) @ ErrorCode::Unauthorized)]
    pub trader: Account<'info, Trader>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct PlaceMarketOrderSession<'info> {
    pub market: Account<'info, Market>,
    #[account(mut, has_one = market @ ErrorCode::WrongMarket)]
    pub trader: Account<'info, Trader>,
    #[account(mut, seeds = [SESSION_SEED, trader.key().as_ref()], bump = session.bump,
        has_one = trader @ ErrorCode::Unauthorized,
        constraint = session.key == signer.key() @ ErrorCode::Unauthorized)]
    pub session: Account<'info, Session>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct Liquidate<'info> {
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(mut, has_one = market @ ErrorCode::WrongMarket)]
    pub trader: Account<'info, Trader>,
}

#[derive(Accounts)]
pub struct PlaceNativeStop<'info> {
    pub market: Account<'info, Market>,
    #[account(has_one = market @ ErrorCode::WrongMarket,
        constraint = trader.can_trade(signer.key()) @ ErrorCode::Unauthorized)]
    pub trader: Account<'info, Trader>,
    #[account(init_if_needed, payer = signer, space = 8 + NativeStop::INIT_SPACE,
        seeds = [b"stop", trader.key().as_ref()], bump)]
    pub native_stop: Account<'info, NativeStop>,
    #[account(mut)]
    pub signer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelNativeStop<'info> {
    #[account(constraint = trader.can_trade(signer.key()) @ ErrorCode::Unauthorized)]
    pub trader: Account<'info, Trader>,
    #[account(mut, seeds = [b"stop", trader.key().as_ref()], bump = native_stop.bump)]
    pub native_stop: Account<'info, NativeStop>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct CrankNativeStop<'info> {
    pub market: Account<'info, Market>,
    #[account(mut, has_one = market @ ErrorCode::WrongMarket)]
    pub trader: Account<'info, Trader>,
    #[account(mut, seeds = [b"stop", trader.key().as_ref()], bump = native_stop.bump)]
    pub native_stop: Account<'info, NativeStop>,
}
