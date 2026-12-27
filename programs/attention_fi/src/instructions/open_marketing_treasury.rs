use anchor_lang::prelude::*;

use crate::constants::{CURVE_SEED, FEATUREGATE_SEED, MKTREASURY_SEED, VERIFY_SEED};
use crate::error::AttentionError;
use crate::events::MarketingTreasuryEvent;
use crate::features::{self, FEATURE_MARKETING};
use crate::state::{BondingCurve, MarketingTreasury, Verification};

/// Turn a token's creator fees into a marketing budget. One-way.
///
/// Only the token's creator, verified the same way `claim_creator_fee`
/// requires, may open it. From then on `claim_creator_fee` refuses to pay that
/// creator, and fees reach the treasury through `sweep_to_treasury`. There is
/// no close: a founder who could close the treasury could take the budget.
#[derive(Accounts)]
pub struct OpenMarketingTreasury<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    /// CHECK: only used as a seed; `curve` pins it with `has_one`.
    pub mint: UncheckedAccount<'info>,

    #[account(
        seeds = [CURVE_SEED, mint.key().as_ref()],
        bump = curve.bump,
        has_one = mint,
        has_one = creator,
    )]
    pub curve: Account<'info, BondingCurve>,

    #[account(
        seeds = [VERIFY_SEED, creator.key().as_ref()],
        bump = verification.bump,
        constraint = verification.subject == creator.key() @ AttentionError::Unauthorized,
    )]
    pub verification: Account<'info, Verification>,

    #[account(
        init,
        payer = creator,
        space = 8 + MarketingTreasury::INIT_SPACE,
        seeds = [MKTREASURY_SEED, mint.key().as_ref()],
        bump,
    )]
    pub treasury: Account<'info, MarketingTreasury>,

    /// Whether marketing still accepts new entries.
    ///
    /// CHECK: seeds pin the address; `features::require_enabled` validates it.
    #[account(seeds = [FEATUREGATE_SEED], bump)]
    pub feature_gate: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn open_marketing_treasury_handler(ctx: Context<OpenMarketingTreasury>) -> Result<()> {
    features::require_enabled(
        &ctx.accounts.feature_gate.to_account_info(),
        FEATURE_MARKETING,
    )?;

    let bump = ctx.bumps.treasury;
    let treasury = &mut ctx.accounts.treasury;
    treasury.mint = ctx.accounts.mint.key();
    treasury.startup = ctx.accounts.creator.key();
    treasury.total_received = 0;
    treasury.total_paid = 0;
    treasury.next_campaign_id = 0;
    treasury.bump = bump;

    emit!(MarketingTreasuryEvent {
        mint: treasury.mint,
        startup: treasury.startup,
        kind: 0,
        amount: 0,
        total_received: 0,
        timestamp: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
