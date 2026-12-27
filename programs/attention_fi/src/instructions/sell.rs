use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

use crate::constants::{CURVE_SEED, FEE_CONFIG_SEED, GLOBAL_SEED, PERK_SEED};
use crate::curve::{sell_quote_with_fee_numerator, split_creator_fee};
use crate::error::AttentionError;
use crate::events::TradeEvent;
use crate::fees::{effective_fee_numerator, load_fee_config, store_fee_config};
use crate::nft::perk_discount_bps;
use crate::state::{BondingCurve, Global, PerkNft};

#[derive(Accounts)]
pub struct Sell<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,

    #[account(seeds = [GLOBAL_SEED], bump = global.bump)]
    pub global: Account<'info, Global>,

    /// CHECK: must equal the treasury recorded in Global.
    #[account(mut, address = global.treasury)]
    pub treasury: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [CURVE_SEED, mint.key().as_ref()],
        bump = curve.bump,
        has_one = mint,
    )]
    pub curve: Account<'info, BondingCurve>,

    pub mint: Account<'info, Mint>,

    #[account(mut, associated_token::mint = mint, associated_token::authority = curve)]
    pub vault: Account<'info, TokenAccount>,

    #[account(mut, associated_token::mint = mint, associated_token::authority = seller)]
    pub seller_token_account: Account<'info, TokenAccount>,

    /// Optional perk NFT owned by the seller; grants a trading-fee discount.
    #[account(
        seeds = [PERK_SEED, perk.asset.as_ref()],
        bump = perk.bump,
        constraint = perk.owner == seller.key() @ AttentionError::Unauthorized,
    )]
    pub perk: Option<Account<'info, PerkNft>>,

    /// CHECK: the mint's `FeeConfig` PDA (fee schedule + Meteora fee sharing).
    /// Always required and pinned by seeds so it can't be skipped; empty for
    /// curves that have neither, which then trade at the flat fee.
    #[account(mut, seeds = [FEE_CONFIG_SEED, mint.key().as_ref()], bump)]
    pub fee_config: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
}

pub fn sell_handler(ctx: Context<Sell>, token_amount: u64, min_sol_out: u64) -> Result<()> {
    require!(token_amount > 0, AttentionError::ZeroAmount);
    require!(!ctx.accounts.curve.complete, AttentionError::CurveComplete);

    let now = Clock::get()?.unix_timestamp;
    let mut fee_config = load_fee_config(&ctx.accounts.fee_config, ctx.program_id)?;
    let global = &ctx.accounts.global;
    let curve = &ctx.accounts.curve;
    // Scheduled (or flat) fee, less the seller's perk discount. The discount
    // is derived from level rather than read from perk.discount_bps: the stored
    // field was written under whatever the discount meant on the day the perk
    // was minted, so reading it would leave older NFTs on stale terms.
    let fee_numerator = effective_fee_numerator(
        global.fee_bps,
        fee_config.as_ref(),
        ctx.accounts
            .perk
            .as_ref()
            .map(|p| perk_discount_bps(p.level)),
        now,
    )?;
    let quote = sell_quote_with_fee_numerator(
        curve.virtual_sol_reserves,
        curve.virtual_token_reserves,
        token_amount,
        fee_numerator,
    )?;
    require!(
        quote.sol_out >= min_sol_out,
        AttentionError::SlippageExceeded
    );
    require!(
        quote.sol_from_curve <= curve.real_sol_reserves,
        AttentionError::InsufficientReserves
    );

    // Seller -> vault (tokens).
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.seller_token_account.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.seller.to_account_info(),
            },
        ),
        token_amount,
    )?;

    // Where the fee goes: all of it to the fee config (for the Meteora fee
    // vault) when fee sharing is on; otherwise the creator cut stays accrued in
    // the curve and the protocol cut goes to treasury.
    let sharing = fee_config
        .as_ref()
        .is_some_and(|cfg| cfg.fee_sharing_enabled);
    let (creator_cut, treasury_cut, shared_cut) = if sharing {
        (0, 0, quote.fee)
    } else {
        let (creator, treasury) = split_creator_fee(quote.fee, global.creator_fee_share_bps)?;
        (creator, treasury, 0)
    };
    let curve_debit = quote
        .sol_from_curve
        .checked_sub(creator_cut)
        .ok_or(AttentionError::MathOverflow)?;

    // Curve -> seller (net) and curve -> treasury (protocol cut). The curve PDA is
    // program-owned, so lamports are moved directly rather than via a system CPI.
    **ctx
        .accounts
        .curve
        .to_account_info()
        .try_borrow_mut_lamports()? -= curve_debit;
    **ctx
        .accounts
        .seller
        .to_account_info()
        .try_borrow_mut_lamports()? += quote.sol_out;
    if treasury_cut > 0 {
        **ctx
            .accounts
            .treasury
            .to_account_info()
            .try_borrow_mut_lamports()? += treasury_cut;
    }
    if let Some(cfg) = fee_config.as_mut().filter(|_| shared_cut > 0) {
        **ctx
            .accounts
            .fee_config
            .to_account_info()
            .try_borrow_mut_lamports()? += shared_cut;
        cfg.pending_fees = cfg
            .pending_fees
            .checked_add(shared_cut)
            .ok_or(AttentionError::MathOverflow)?;
        store_fee_config(&ctx.accounts.fee_config, cfg)?;
    }

    // Update reserves and emit.
    let seller_key = ctx.accounts.seller.key();
    let curve = &mut ctx.accounts.curve;
    curve.virtual_token_reserves = curve
        .virtual_token_reserves
        .checked_add(token_amount)
        .ok_or(AttentionError::MathOverflow)?;
    curve.virtual_sol_reserves = curve
        .virtual_sol_reserves
        .checked_sub(quote.sol_from_curve)
        .ok_or(AttentionError::MathOverflow)?;
    curve.real_token_reserves = curve
        .real_token_reserves
        .checked_add(token_amount)
        .ok_or(AttentionError::MathOverflow)?;
    curve.real_sol_reserves = curve
        .real_sol_reserves
        .checked_sub(quote.sol_from_curve)
        .ok_or(AttentionError::MathOverflow)?;
    curve.creator_fees = curve
        .creator_fees
        .checked_add(creator_cut)
        .ok_or(AttentionError::MathOverflow)?;

    emit!(TradeEvent {
        mint: curve.mint,
        user: seller_key,
        is_buy: false,
        sol_amount: quote.sol_out,
        token_amount,
        fee: quote.fee,
        virtual_sol_reserves: curve.virtual_sol_reserves,
        virtual_token_reserves: curve.virtual_token_reserves,
        real_sol_reserves: curve.real_sol_reserves,
        timestamp: now,
    });

    Ok(())
}
