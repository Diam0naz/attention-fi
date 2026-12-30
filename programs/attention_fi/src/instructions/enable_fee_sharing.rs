use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{spl_token::native_mint, Mint, Token, TokenAccount};

use crate::constants::{
    CURVE_FEES_SEED, CURVE_SEED, DFS_LAUNCHER_SHARE, DFS_SUBJECT_SHARE, GLOBAL_SEED,
};
use crate::error::AttentionError;
use crate::events::FeeSharingEnabledEvent;
use crate::meteora::{
    self, InitializeFeeVaultPdaKeys, UserShare, DFS_FEE_VAULT_AUTHORITY, DFS_PROGRAM_ID,
};
use crate::state::{BondingCurve, CurveFees, Global};

#[derive(Accounts)]
pub struct EnableFeeSharing<'info> {
    /// The curve's launcher or the protocol authority. Pays for the accounts.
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

    /// wSOL account owned by the curve fees account: where fees are wrapped before
    /// funding the vault, and where the X account's share lands when claimed.
    #[account(
        init_if_needed,
        payer = authority,
        associated_token::mint = native_mint,
        associated_token::authority = curve_fees,
    )]
    pub curve_fees_wsol: Box<Account<'info, TokenAccount>>,

    #[account(address = native_mint::ID)]
    pub native_mint: Box<Account<'info, Mint>>,

    /// CHECK: DFS fee vault PDA, created by the DFS CPI. Address checked in the
    /// handler against `["fee_vault", curve_fees, native_mint]` under DFS.
    #[account(mut)]
    pub dfs_fee_vault: UncheckedAccount<'info>,
    /// CHECK: DFS token vault PDA, created by the DFS CPI; address checked in the handler.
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

/// Route the creator's cut of a curve's trading fees to a Meteora Dynamic Fee
/// Sharing vault, split between the X account it trades (`handle`) and the
/// launcher. The protocol keeps its half of each fee as before.
/// One-way: DFS fixes a vault's recipients and shares for good.
///
/// Can be turned on at any time; fees already accrued to the creator under the
/// old split stay claimable through `claim_creator_fee`.
pub fn enable_fee_sharing_handler(ctx: Context<EnableFeeSharing>, handle: String) -> Result<()> {
    let signer = ctx.accounts.authority.key();
    require!(
        signer == ctx.accounts.curve.creator || signer == ctx.accounts.global.authority,
        AttentionError::Unauthorized
    );
    require!(!ctx.accounts.curve.complete, AttentionError::CurveComplete);
    require!(
        !ctx.accounts.curve_fees.fee_sharing_enabled,
        AttentionError::FeeSharingAlreadyEnabled
    );

    let handle = normalize_handle(&handle)?;

    let curve_fees_key = ctx.accounts.curve_fees.key();
    let native = native_mint::ID;
    let fee_vault = meteora::fee_vault_address(&curve_fees_key, &native);
    let token_vault = meteora::token_vault_address(&fee_vault);
    let event_authority = meteora::event_authority_address();
    require_keys_eq!(
        ctx.accounts.dfs_fee_vault.key(),
        fee_vault,
        AttentionError::InvalidMeteoraAccount
    );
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

    // Recipients, in the order DFS indexes them: the X account (held by this
    // curve fees account until the handle's owner verifies) and the launcher. The
    // protocol's half of each fee and any genesis holders' slice are paid
    // directly by buy/sell as before, so only the creator's cut is shared.
    let users = vec![
        UserShare {
            address: curve_fees_key,
            share: DFS_SUBJECT_SHARE,
        },
        UserShare {
            address: ctx.accounts.curve.creator,
            share: DFS_LAUNCHER_SHARE,
        },
    ];
    let ix = meteora::initialize_fee_vault_pda_ix(
        &InitializeFeeVaultPdaKeys {
            fee_vault,
            token_vault,
            token_mint: native,
            // DFS stores `owner` but never uses it as an authority; record the
            // protocol's Global config so indexers can tell AttentionFi vaults apart.
            owner: ctx.accounts.global.key(),
            base: curve_fees_key,
            payer: signer,
            token_program: ctx.accounts.token_program.key(),
            system_program: ctx.accounts.system_program.key(),
            event_authority,
        },
        users,
    )?;

    let mint_key = ctx.accounts.mint.key();
    let bump = ctx.bumps.curve_fees;
    let seeds: &[&[&[u8]]] = &[&[CURVE_FEES_SEED, mint_key.as_ref(), &[bump]]];
    invoke_signed(
        &ix,
        &[
            ctx.accounts.dfs_fee_vault.to_account_info(),
            ctx.accounts.dfs_fee_vault_authority.to_account_info(),
            ctx.accounts.dfs_token_vault.to_account_info(),
            ctx.accounts.native_mint.to_account_info(),
            ctx.accounts.global.to_account_info(),
            ctx.accounts.curve_fees.to_account_info(),
            ctx.accounts.authority.to_account_info(),
            ctx.accounts.token_program.to_account_info(),
            ctx.accounts.system_program.to_account_info(),
            ctx.accounts.dfs_event_authority.to_account_info(),
            ctx.accounts.dfs_program.to_account_info(),
        ],
        seeds,
    )?;

    let cfg = &mut ctx.accounts.curve_fees;
    cfg.mint = mint_key;
    cfg.bump = bump;
    cfg.fee_sharing_enabled = true;
    cfg.fee_vault = fee_vault;
    cfg.subject_handle = handle.clone();

    emit!(FeeSharingEnabledEvent {
        mint: mint_key,
        fee_vault,
        handle,
        launcher: ctx.accounts.curve.creator,
    });
    Ok(())
}

/// Lowercase, strip one leading `@`, 1-32 chars of `[a-z0-9_]` (X's rules for
/// handles are 15 chars, but `Verification` allows 32).
pub fn normalize_handle(handle: &str) -> Result<String> {
    let h = handle
        .strip_prefix('@')
        .unwrap_or(handle)
        .to_ascii_lowercase();
    require!(
        !h.is_empty() && h.len() <= 32 && h.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'),
        AttentionError::InvalidHandle
    );
    Ok(h)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handles_normalize_to_lowercase_without_at() {
        assert_eq!(normalize_handle("@King_Diamonaz").unwrap(), "king_diamonaz");
        assert_eq!(normalize_handle("toly").unwrap(), "toly");
    }

    #[test]
    fn bad_handles_are_rejected() {
        assert!(normalize_handle("").is_err());
        assert!(normalize_handle("@").is_err());
        assert!(normalize_handle("has space").is_err());
        assert!(normalize_handle(&"a".repeat(33)).is_err());
    }
}
