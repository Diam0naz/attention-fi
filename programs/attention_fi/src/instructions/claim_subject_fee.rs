use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, spl_token::native_mint, Mint, Token, TokenAccount, Transfer};

use crate::constants::{DFS_SUBJECT_INDEX, FEE_CONFIG_SEED, VERIFY_SEED};
use crate::error::AttentionError;
use crate::events::SubjectFeeClaimEvent;
use crate::meteora::{self, ClaimFeeKeys, DFS_FEE_VAULT_AUTHORITY, DFS_PROGRAM_ID};
use crate::state::{FeeConfig, Verification};

#[derive(Accounts)]
pub struct ClaimSubjectFee<'info> {
    /// The wallet that verified the curve's X handle.
    #[account(mut)]
    pub subject: Signer<'info>,

    /// The subject's SAS verification record; its handle must be the curve's.
    #[account(
        seeds = [VERIFY_SEED, subject.key().as_ref()],
        bump = verification.bump,
        constraint = verification.subject == subject.key() @ AttentionError::Unauthorized,
    )]
    pub verification: Box<Account<'info, Verification>>,

    /// CHECK: only used to derive the fee config PDA.
    pub mint: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [FEE_CONFIG_SEED, mint.key().as_ref()],
        bump = fee_config.bump,
        constraint = fee_config.fee_sharing_enabled @ AttentionError::FeeSharingNotEnabled,
    )]
    pub fee_config: Box<Account<'info, FeeConfig>>,

    #[account(
        mut,
        associated_token::mint = native_mint,
        associated_token::authority = fee_config,
    )]
    pub fee_config_wsol: Box<Account<'info, TokenAccount>>,

    /// Where the subject's share is paid, as wSOL.
    #[account(
        init_if_needed,
        payer = subject,
        associated_token::mint = native_mint,
        associated_token::authority = subject,
    )]
    pub subject_wsol: Box<Account<'info, TokenAccount>>,

    #[account(address = native_mint::ID)]
    pub native_mint: Box<Account<'info, Mint>>,

    /// CHECK: must be the fee vault recorded on the fee config.
    #[account(mut, address = fee_config.fee_vault @ AttentionError::InvalidMeteoraAccount)]
    pub dfs_fee_vault: UncheckedAccount<'info>,
    /// CHECK: DFS token vault PDA; address checked in the handler.
    #[account(mut)]
    pub dfs_token_vault: UncheckedAccount<'info>,
    /// CHECK: DFS program-wide fee vault authority (fixed address).
    #[account(address = DFS_FEE_VAULT_AUTHORITY)]
    pub dfs_fee_vault_authority: UncheckedAccount<'info>,
    /// CHECK: DFS event authority PDA; address checked in the handler.
    pub dfs_event_authority: UncheckedAccount<'info>,
    /// CHECK: Meteora Dynamic Fee Sharing program.
    #[account(address = DFS_PROGRAM_ID, executable)]
    pub dfs_program: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

/// The verified owner of the curve's X handle claims the subject share from the
/// Meteora fee vault. The fee config is the vault's recipient on their behalf,
/// so it signs the DFS claim and passes the wSOL straight on.
pub fn claim_subject_fee_handler(ctx: Context<ClaimSubjectFee>) -> Result<()> {
    require!(
        ctx.accounts.verification.handle.to_ascii_lowercase()
            == ctx.accounts.fee_config.subject_handle,
        AttentionError::HandleMismatch
    );

    let fee_vault = ctx.accounts.fee_config.fee_vault;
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

    let before = ctx.accounts.fee_config_wsol.amount;
    let fee_config_key = ctx.accounts.fee_config.key();
    let ix = meteora::claim_fee_ix(
        &ClaimFeeKeys {
            fee_vault,
            token_vault,
            token_mint: native_mint::ID,
            user_token_vault: ctx.accounts.fee_config_wsol.key(),
            user: fee_config_key,
            token_program: ctx.accounts.token_program.key(),
            event_authority,
        },
        DFS_SUBJECT_INDEX,
    )?;
    let mint_key = ctx.accounts.mint.key();
    let seeds: &[&[&[u8]]] = &[&[
        FEE_CONFIG_SEED,
        mint_key.as_ref(),
        &[ctx.accounts.fee_config.bump],
    ]];
    invoke_signed(
        &ix,
        &[
            ctx.accounts.dfs_fee_vault.to_account_info(),
            ctx.accounts.dfs_fee_vault_authority.to_account_info(),
            ctx.accounts.dfs_token_vault.to_account_info(),
            ctx.accounts.native_mint.to_account_info(),
            ctx.accounts.fee_config_wsol.to_account_info(),
            ctx.accounts.fee_config.to_account_info(),
            ctx.accounts.token_program.to_account_info(),
            ctx.accounts.dfs_event_authority.to_account_info(),
            ctx.accounts.dfs_program.to_account_info(),
        ],
        seeds,
    )?;

    ctx.accounts.fee_config_wsol.reload()?;
    let claimed = ctx
        .accounts
        .fee_config_wsol
        .amount
        .checked_sub(before)
        .ok_or(AttentionError::MathOverflow)?;
    require!(claimed > 0, AttentionError::NothingToClaim);

    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.fee_config_wsol.to_account_info(),
                to: ctx.accounts.subject_wsol.to_account_info(),
                authority: ctx.accounts.fee_config.to_account_info(),
            },
            seeds,
        ),
        claimed,
    )?;

    let cfg = &mut ctx.accounts.fee_config;
    cfg.subject_claimed = cfg
        .subject_claimed
        .checked_add(claimed)
        .ok_or(AttentionError::MathOverflow)?;

    emit!(SubjectFeeClaimEvent {
        mint: mint_key,
        subject: ctx.accounts.subject.key(),
        amount: claimed,
        timestamp: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
