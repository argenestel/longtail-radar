use anchor_lang::prelude::*;

use crate::error::ErrorCode;

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub admin: Pubkey,
    pub symbol: [u8; 8],
    pub oracle_authority: Pubkey,
    pub max_staleness_slots: u64,
    pub mark_price: u64,
    pub mark_updated_slot: u64,
    pub mark_publish_ts: i64,
    pub half_spread_bps: u16,
    pub maintenance_margin_bps: u16,
    pub collateral_mint: Pubkey,
    pub vault: Pubkey,
    pub total_collateral: u64,
    pub insurance: u64,
    pub bad_debt: u64,
    pub bump: u8,
}

impl Market {
    pub fn require_fresh(&self, slot: u64) -> Result<()> {
        require!(self.mark_price != 0 && slot.checked_sub(self.mark_updated_slot)
            .is_some_and(|age| age <= self.max_staleness_slots), ErrorCode::StaleMark);
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Trader {
    pub authority: Pubkey,
    pub position_authority: Pubkey,
    pub market: Pubkey,
    pub collateral: u64,
    pub base_lots: i64,
    pub entry_price: u64,
    pub realized_pnl: i64,
    pub sequence: u64,
    pub position_epoch: u64,
    pub last_fill_price: u64,
    pub volume_quote: u64,
    pub trade_count: u32,
    pub liquidations: u16,
    pub created_slot: u64,
    pub bump: u8,
}

impl Trader {
    pub(crate) fn can_trade(&self, signer: Pubkey) -> bool {
        signer == self.authority || signer == self.position_authority
    }
}

#[account]
#[derive(InitSpace)]
pub struct Session {
    pub trader: Pubkey,
    pub key: Pubkey,
    pub expires_slot: u64,
    pub max_lots_per_order: u64,
    pub created_slot: u64,
    /// First slot the next order may land in: one order per slot, and 0 for a session that has not traded.
    pub next_order_slot: u64,
    pub lots_budget: u64,
    /// A capped session keeps this flag set when its remaining budget reaches zero.
    pub has_lots_budget: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct FaucetClaim {
    pub next_claim_ts: i64,
}

#[account]
#[derive(InitSpace)]
pub struct NativeStop {
    pub trader: Pubkey,
    pub trigger_price: u64,
    pub kind: u8,
    pub slippage_bps: u16,
    pub active: bool,
    pub bump: u8,
}

#[event]
pub struct HalfSpreadUpdated {
    pub market: Pubkey,
    pub previous_bps: u16,
    pub new_bps: u16,
}

#[event]
pub struct MarkUpdated {
    pub market: Pubkey,
    pub previous_mark: u64,
    pub new_mark: u64,
    pub slot: u64,
    pub publish_ts: i64,
}

#[event]
pub struct Fill {
    pub trader: Pubkey,
    pub side: u8,
    pub lots: u64,
    pub price: u64,
    pub remaining_base_lots: i64,
    pub realized_pnl: i64,
}

#[event]
pub struct Liquidation {
    pub market: Pubkey,
    pub trader: Pubkey,
    pub penalty: u64,
    pub insurance_collected: u64,
    pub bad_debt: u64,
}
