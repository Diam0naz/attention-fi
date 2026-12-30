use anchor_lang::prelude::*;

use crate::constants::{CAMPAIGN_SEED, MKTREASURY_SEED};
use crate::error::AttentionError;
use crate::events::CampaignEvent;
use crate::marketing::check_refund;
use crate::state::{Campaign, CampaignState, MarketingTreasury};

/// Send a campaign's budget back to the marketing treasury.
///
/// The startup may cancel a campaign nobody has taken; after the deadline
/// anyone may refund one that wasn't paid, so a budget never strands. The
/// money returns to the treasury, never to a wallet. Not gated by the feature
/// switch, for the same reason payouts aren't.
#[derive(Accounts)]
pub struct RefundCampaign<'info> {
    pub caller: Signer<'info>,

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
    )]
    pub campaign: Account<'info, Campaign>,
}

pub fn refund_campaign_handler(ctx: Context<RefundCampaign>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let campaign = &ctx.accounts.campaign;
    check_refund(
        campaign.state,
        now,
        campaign.deadline,
        ctx.accounts.caller.key() == campaign.startup,
    )?;

    let budget = campaign.budget;
    **ctx
        .accounts
        .campaign
        .to_account_info()
        .try_borrow_mut_lamports()? -= budget;
    **ctx
        .accounts
        .treasury
        .to_account_info()
        .try_borrow_mut_lamports()? += budget;

    let campaign_key = ctx.accounts.campaign.key();
    let campaign = &mut ctx.accounts.campaign;
    campaign.state = CampaignState::Refunded;

    emit!(CampaignEvent {
        mint: campaign.mint,
        campaign: campaign_key,
        id: campaign.id,
        kind: 3,
        creator: campaign.creator,
        budget,
        timestamp: now,
    });
    Ok(())
}
