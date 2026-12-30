use anchor_lang::prelude::*;
use anchor_spl::token::Mint;

use crate::constants::{CURVE_FEES_SEED, CURVE_SEED, GLOBAL_SEED};
use crate::error::AttentionError;
use crate::events::FeeScheduleSetEvent;
use crate::fee_scheduler::{bps_to_numerator, FeeScheduleParams};
use crate::state::{BondingCurve, CurveFees, Global};

#[derive(Accounts)]
pub struct SetFeeSchedule<'info> {
    /// The curve's launcher or the protocol authority.
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(seeds = [GLOBAL_SEED], bump = global.bump)]
    pub global: Box<Account<'info, Global>>,

    #[account(
        seeds = [CURVE_SEED, mint.key().as_ref()],
        bump = curve.bump,
        has_one = mint,
    )]
    pub curve: Box<Account<'info, BondingCurve>>,

    pub mint: Box<Account<'info, Mint>>,

    #[account(
        init_if_needed,
        payer = authority,
        space = 8 + CurveFees::INIT_SPACE,
        seeds = [CURVE_FEES_SEED, mint.key().as_ref()],
        bump,
    )]
    pub curve_fees: Box<Account<'info, CurveFees>>,

    pub system_program: Program<'info, System>,
}

/// Give a curve a Meteora-style anti-sniper fee schedule. Once only, and only
/// before the curve's first trade, so the clock starts with the market and
/// nobody can raise fees on a market that's already trading. Clients send this
/// in the same transaction as the launch.
pub fn set_fee_schedule_handler(
    ctx: Context<SetFeeSchedule>,
    params: FeeScheduleParams,
) -> Result<()> {
    let signer = ctx.accounts.authority.key();
    require!(
        signer == ctx.accounts.curve.creator || signer == ctx.accounts.global.authority,
        AttentionError::Unauthorized
    );

    let curve = &ctx.accounts.curve;
    require!(!curve.complete, AttentionError::CurveComplete);
    require!(
        curve.real_sol_reserves == 0 && curve.real_token_reserves == curve.token_total_supply,
        AttentionError::TradingAlreadyStarted
    );

    let cfg = &mut ctx.accounts.curve_fees;
    require!(!cfg.has_schedule, AttentionError::FeeScheduleAlreadySet);
    params.validate(bps_to_numerator(ctx.accounts.global.fee_bps))?;

    let now = Clock::get()?.unix_timestamp;
    let mint_key = ctx.accounts.mint.key();
    cfg.mint = mint_key;
    cfg.bump = ctx.bumps.curve_fees;
    cfg.has_schedule = true;
    cfg.schedule = params;
    cfg.schedule_activation = now;

    emit!(FeeScheduleSetEvent {
        mint: mint_key,
        cliff_fee_numerator: params.cliff_fee_numerator,
        number_of_period: params.number_of_period,
        period_frequency: params.period_frequency,
        reduction_factor: params.reduction_factor,
        fee_scheduler_mode: params.fee_scheduler_mode,
        activation_timestamp: now,
    });
    Ok(())
}
