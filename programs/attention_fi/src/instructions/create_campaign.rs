use anchor_lang::prelude::*;

use crate::constants::{CAMPAIGN_SEED, FEATUREGATE_SEED, MKTREASURY_SEED};
use crate::error::AttentionError;
use crate::events::CampaignEvent;
use crate::features::{self, FEATURE_MARKETING};
use crate::marketing::{available_budget, validate_campaign};
use crate::state::{Campaign, CampaignState, MarketingTreasury};

/// Fund a campaign from the marketing treasury. Startup-only.
///
/// The budget moves into the campaign's own account, so it's committed: the
/// treasury can't promise the same lamports to two campaigns, and the startup
/// can't take them back while a creator is working (see `refund_campaign`).
/// The startup pays the campaign account's rent from its own wallet, so the
/// marketing budget is never spent on bookkeeping.
#[derive(Accounts)]
pub struct CreateCampaign<'info> {
    #[account(mut)]
    pub startup: Signer<'info>,

    /// CHECK: only used as a seed; `treasury` pins it with `has_one`.
    pub mint: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [MKTREASURY_SEED, mint.key().as_ref()],
        bump = treasury.bump,
        has_one = mint,
        has_one = startup @ AttentionError::Unauthorized,
    )]
    pub treasury: Account<'info, MarketingTreasury>,

    #[account(
        init,
        payer = startup,
        space = 8 + Campaign::INIT_SPACE,
        seeds = [
            CAMPAIGN_SEED,
            mint.key().as_ref(),
            &treasury.next_campaign_id.to_le_bytes(),
        ],
        bump,
    )]
    pub campaign: Account<'info, Campaign>,

    /// Whether marketing still accepts new entries.
    ///
    /// CHECK: seeds pin the address; `features::require_enabled` validates it.
    #[account(seeds = [FEATUREGATE_SEED], bump)]
    pub feature_gate: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn create_campaign_handler(
    ctx: Context<CreateCampaign>,
    budget: u64,
    brief_hash: [u8; 32],
    deadline: i64,
) -> Result<()> {
    features::require_enabled(
        &ctx.accounts.feature_gate.to_account_info(),
        FEATURE_MARKETING,
    )?;

    let now = Clock::get()?.unix_timestamp;
    let treasury_info = ctx.accounts.treasury.to_account_info();
    let rent_min = Rent::get()?.minimum_balance(treasury_info.data_len());
    let available = available_budget(treasury_info.lamports(), rent_min);
    validate_campaign(budget, available, deadline, now)?;

    **treasury_info.try_borrow_mut_lamports()? -= budget;
    **ctx
        .accounts
        .campaign
        .to_account_info()
        .try_borrow_mut_lamports()? += budget;

    let id = ctx.accounts.treasury.next_campaign_id;
    ctx.accounts.treasury.next_campaign_id =
        id.checked_add(1).ok_or(AttentionError::MathOverflow)?;

    let bump = ctx.bumps.campaign;
    let campaign_key = ctx.accounts.campaign.key();
    let campaign = &mut ctx.accounts.campaign;
    campaign.mint = ctx.accounts.mint.key();
    campaign.treasury = ctx.accounts.treasury.key();
    campaign.id = id;
    campaign.startup = ctx.accounts.startup.key();
    campaign.creator = Pubkey::default();
    campaign.budget = budget;
    campaign.brief_hash = brief_hash;
    campaign.deadline = deadline;
    campaign.created_at = now;
    campaign.state = CampaignState::Open;
    campaign.bump = bump;

    emit!(CampaignEvent {
        mint: campaign.mint,
        campaign: campaign_key,
        id,
        kind: 0,
        creator: Pubkey::default(),
        budget,
        timestamp: now,
    });
    Ok(())
}
