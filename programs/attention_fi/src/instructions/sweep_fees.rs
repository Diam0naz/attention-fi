use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_spl::token::{self, spl_token::native_mint, Mint, SyncNative, Token, TokenAccount};

use crate::constants::CURVE_FEES_SEED;
use crate::error::AttentionError;
use crate::events::FeesSweptEvent;
use crate::meteora::{self, FundFeeKeys, DFS_PROGRAM_ID};
use crate::state::CurveFees;

#[derive(Accounts)]
pub struct SweepFees<'info> {
    /// Permissionless crank: anyone can push accrued fees into the vault.
    pub cranker: Signer<'info>,

    /// CHECK: only used to derive the curve fees account PDA.
    pub mint: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [CURVE_FEES_SEED, mint.key().as_ref()],
        bump = curve_fees.bump,
        constraint = curve_fees.fee_sharing_enabled @ AttentionError::FeeSharingNotEnabled,
    )]
    pub curve_fees: Box<Account<'info, CurveFees>>,

    #[account(
        mut,
        associated_token::mint = native_mint,
        associated_token::authority = curve_fees,
    )]
    pub curve_fees_wsol: Box<Account<'info, TokenAccount>>,

    #[account(address = native_mint::ID)]
    pub native_mint: Box<Account<'info, Mint>>,

    /// CHECK: must be the fee vault recorded on the curve fees account.
    #[account(mut, address = curve_fees.fee_vault @ AttentionError::InvalidMeteoraAccount)]
    pub dfs_fee_vault: UncheckedAccount<'info>,
    /// CHECK: DFS token vault PDA; address checked in the handler.
    #[account(mut)]
    pub dfs_token_vault: UncheckedAccount<'info>,
    /// CHECK: DFS event authority PDA; address checked in the handler.
    pub dfs_event_authority: UncheckedAccount<'info>,
    /// CHECK: Meteora Dynamic Fee Sharing program.
    #[account(address = DFS_PROGRAM_ID, executable)]
    pub dfs_program: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
}

/// Wrap the fees accrued on a curve's curve fees account into wSOL and fund them into
/// its Meteora fee vault, where each recipient can claim their share.
pub fn sweep_fees_handler(ctx: Context<SweepFees>) -> Result<()> {
    let amount = ctx.accounts.curve_fees.pending_fees;
    require!(amount > 0, AttentionError::NoFeesToSweep);

    let fee_vault = ctx.accounts.curve_fees.fee_vault;
    let token_vault = meteora::token_vault_address(&fee_vault);
    let event_authority = meteora::event_authority_address();
    require_keys_eq!(
        ctx.accounts.dfs_token_vault.key(),
        token_vault,
        AttentionError::InvalidMeteoraAccount
    );
    require_keys_eq!(
        ctx.accounts.dfs_event_authority.key(),
        event_authority,
        AttentionError::InvalidMeteoraAccount
    );

    // Curve fees account (program-owned) -> its wSOL account, then sync so the
    // token balance reflects the lamports. `pending_fees` should always be
    // covered by lamports above rent; checking it turns any accounting drift
    // into a clean error instead of an underflow or a rent-exempt breach.
    let fees_info = ctx.accounts.curve_fees.to_account_info();
    let rent_floor = Rent::get()?.minimum_balance(fees_info.data_len());
    let remaining = fees_info
        .lamports()
        .checked_sub(amount)
        .ok_or(AttentionError::MathOverflow)?;
    require!(remaining >= rent_floor, AttentionError::MathOverflow);
    **fees_info.try_borrow_mut_lamports()? = remaining;
    let wsol_info = ctx.accounts.curve_fees_wsol.to_account_info();
    let wsol_lamports = wsol_info
        .lamports()
        .checked_add(amount)
        .ok_or(AttentionError::MathOverflow)?;
    **wsol_info.try_borrow_mut_lamports()? = wsol_lamports;
    token::sync_native(CpiContext::new(
        ctx.accounts.token_program.to_account_info(),
        SyncNative {
            account: ctx.accounts.curve_fees_wsol.to_account_info(),
        },
    ))?;

    let curve_fees_key = ctx.accounts.curve_fees.key();
    let ix = meteora::fund_fee_ix(
        &FundFeeKeys {
            fee_vault,
            token_vault,
            token_mint: native_mint::ID,
            fund_token_vault: ctx.accounts.curve_fees_wsol.key(),
            funder: curve_fees_key,
            token_program: ctx.accounts.token_program.key(),
            event_authority,
        },
        amount,
    )?;
    let mint_key = ctx.accounts.mint.key();
    let seeds: &[&[&[u8]]] = &[&[
        CURVE_FEES_SEED,
        mint_key.as_ref(),
        &[ctx.accounts.curve_fees.bump],
    ]];
    invoke_signed(
        &ix,
        &[
            ctx.accounts.dfs_fee_vault.to_account_info(),
            ctx.accounts.dfs_token_vault.to_account_info(),
            ctx.accounts.native_mint.to_account_info(),
            ctx.accounts.curve_fees_wsol.to_account_info(),
            ctx.accounts.curve_fees.to_account_info(),
            ctx.accounts.token_program.to_account_info(),
            ctx.accounts.dfs_event_authority.to_account_info(),
            ctx.accounts.dfs_program.to_account_info(),
        ],
        seeds,
    )?;

    let cfg = &mut ctx.accounts.curve_fees;
    cfg.pending_fees = 0;
    cfg.total_swept = cfg
        .total_swept
        .checked_add(amount)
        .ok_or(AttentionError::MathOverflow)?;

    emit!(FeesSweptEvent {
        mint: mint_key,
        fee_vault,
        amount,
        timestamp: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
