use anchor_lang::prelude::*;

use crate::constants::{CAMPAIGN_SEED, FEATUREGATE_SEED, VERIFY_SEED};
use crate::error::AttentionError;
use crate::events::CampaignEvent;
use crate::features::{self, FEATURE_MARKETING};
use crate::marketing::check_accept;
use crate::state::{Campaign, CampaignState, Verification};

/// Take an open campaign. The creator must hold a verified X handle.
///
/// A verified identity is the on-chain part of vetting; anything further
/// (audience, past work) stays off-chain, and the startup's approval at payout
/// is the final check.
#[derive(Accounts)]
pub struct AcceptCampaign<'info> {
    pub creator: Signer<'info>,

    #[account(
        seeds = [VERIFY_SEED, creator.key().as_ref()],
        bump = verification.bump,
        constraint = verification.subject == creator.key() @ AttentionError::Unauthorized,
    )]
    pub verification: Account<'info, Verification>,

    #[account(
        mut,
        seeds = [CAMPAIGN_SEED, campaign.mint.as_ref(), &campaign.id.to_le_bytes()],
        bump = campaign.bump,
    )]
    pub campaign: Account<'info, Campaign>,

    /// Whether marketing still accepts new entries.
    ///
    /// CHECK: seeds pin the address; `features::require_enabled` validates it.
    #[account(seeds = [FEATUREGATE_SEED], bump)]
    pub feature_gate: UncheckedAccount<'info>,
}

pub fn accept_campaign_handler(ctx: Context<AcceptCampaign>) -> Result<()> {
    features::require_enabled(
        &ctx.accounts.feature_gate.to_account_info(),
        FEATURE_MARKETING,
    )?;

    let now = Clock::get()?.unix_timestamp;
    let creator = ctx.accounts.creator.key();
    let campaign_key = ctx.accounts.campaign.key();
    let campaign = &mut ctx.accounts.campaign;
    check_accept(
        campaign.state,
        now,
        campaign.deadline,
        creator == campaign.startup,
    )?;

    campaign.creator = creator;
    campaign.state = CampaignState::Accepted;

    emit!(CampaignEvent {
        mint: campaign.mint,
        campaign: campaign_key,
        id: campaign.id,
        kind: 1,
        creator,
        budget: campaign.budget,
        timestamp: now,
    });
    Ok(())
}
