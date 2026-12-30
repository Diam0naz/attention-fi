use anchor_lang::prelude::*;

use crate::constants::{CURVE_SEED, MKTREASURY_SEED};
use crate::error::AttentionError;
use crate::events::MarketingTreasuryEvent;
use crate::state::{BondingCurve, MarketingTreasury};

/// Move a token's accrued creator fees into its marketing treasury.
///
/// Permissionless, like a crank: the destination is fixed by seeds, so the
/// caller can only ever move fees to where they already belong, and the budget
/// fills even if the founder never acts. Not gated by the feature switch: it
/// routes money that is already owed rather than opening anything new.
#[derive(Accounts)]
pub struct SweepToTreasury<'info> {
    /// CHECK: only used as a seed; `curve` and `treasury` pin it with `has_one`.
    pub mint: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [CURVE_SEED, mint.key().as_ref()],
        bump = curve.bump,
        has_one = mint,
    )]
    pub curve: Account<'info, BondingCurve>,

    #[account(
        mut,
        seeds = [MKTREASURY_SEED, mint.key().as_ref()],
        bump = treasury.bump,
        has_one = mint,
    )]
    pub treasury: Account<'info, MarketingTreasury>,
}

pub fn sweep_to_treasury_handler(ctx: Context<SweepToTreasury>) -> Result<()> {
    let owed = ctx.accounts.curve.creator_fees;
    require!(owed > 0, AttentionError::NoCreatorFees);

    // Both accounts are owned by this program, so lamports move directly, the
    // same way claim_creator_fee pays out.
    **ctx
        .accounts
        .curve
        .to_account_info()
        .try_borrow_mut_lamports()? -= owed;
    **ctx
        .accounts
        .treasury
        .to_account_info()
        .try_borrow_mut_lamports()? += owed;
    ctx.accounts.curve.creator_fees = 0;

    let treasury = &mut ctx.accounts.treasury;
    treasury.total_received = treasury
        .total_received
        .checked_add(owed)
        .ok_or(AttentionError::MathOverflow)?;

    emit!(MarketingTreasuryEvent {
        mint: treasury.mint,
        startup: treasury.startup,
        kind: 1,
        amount: owed,
        total_received: treasury.total_received,
        timestamp: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
