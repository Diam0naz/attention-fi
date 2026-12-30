use anchor_lang::prelude::*;

use crate::constants::{CAMPAIGN_SEED, MKTREASURY_SEED};
use crate::error::AttentionError;
use crate::events::CampaignEvent;
use crate::marketing::check_approve;
use crate::state::{Campaign, CampaignState, MarketingTreasury};

/// Release an accepted campaign's budget to its creator. Startup-only.
///
/// Not gated by the feature switch: switching marketing off must not trap a
/// budget a creator has already earned.
#[derive(Accounts)]
pub struct ApprovePayout<'info> {
    pub startup: Signer<'info>,

    #[account(
        mut,
        seeds = [MKTREASURY_SEED, campaign.mint.as_ref()],
        bump = treasury.bump,
        constraint = campaign.treasury == treasury.key() @ AttentionError::InvalidCampaign,
    )]
    pub treasury: Account<'info, MarketingTreasury>,

    #[account(
        mut,
        seeds = [CAMPAIGN_SEED, campaign.mint.as_ref(), &campaign.id.to_le_bytes()],
        bump = campaign.bump,
        has_one = startup @ AttentionError::Unauthorized,
    )]
    pub campaign: Account<'info, Campaign>,

    /// CHECK: receives lamports only; pinned to the creator who accepted.
    #[account(mut, address = campaign.creator @ AttentionError::Unauthorized)]
    pub creator: UncheckedAccount<'info>,
}

pub fn approve_payout_handler(ctx: Context<ApprovePayout>) -> Result<()> {
    check_approve(ctx.accounts.campaign.state)?;

    let budget = ctx.accounts.campaign.budget;
    **ctx
        .accounts
        .campaign
        .to_account_info()
        .try_borrow_mut_lamports()? -= budget;
    **ctx
        .accounts
        .creator
        .to_account_info()
        .try_borrow_mut_lamports()? += budget;

    let treasury = &mut ctx.accounts.treasury;
    treasury.total_paid = treasury
        .total_paid
        .checked_add(budget)
        .ok_or(AttentionError::MathOverflow)?;

    let campaign_key = ctx.accounts.campaign.key();
    let campaign = &mut ctx.accounts.campaign;
    campaign.state = CampaignState::Paid;

    emit!(CampaignEvent {
        mint: campaign.mint,
        campaign: campaign_key,
        id: campaign.id,
        kind: 2,
        creator: campaign.creator,
        budget,
        timestamp: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
