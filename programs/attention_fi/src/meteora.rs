//! Hand-built CPIs into Meteora's Dynamic Fee Sharing (DFS) program.
//!
//! DFS holds a fee vault for one token mint with 2-5 fixed recipients and
//! shares. Anyone can fund the vault; each recipient claims their pro-rata cut
//! by signing a claim for their index. AttentionFi uses it to split a curve's
//! trading fees between the X account being traded, the launcher and the
//! protocol, with the fees paid in wrapped SOL.
//!
//! Meteora publishes DFS as an Anchor 1.x crate, which can't be linked into this
//! Anchor 0.32 program, so the three instructions we need are encoded here from
//! Meteora's published IDL (`@meteora-ag/dynamic-fee-sharing-sdk` 1.1.0,
//! `idl.json` metadata version 0.1.2). Every instruction is `#[event_cpi]`, so
//! each one ends with DFS's event authority and the DFS program account.
//!
//! The encoders are pure and unit-tested against the IDL's discriminators and
//! Anchor's `sha256("global:<name>")` rule.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};

/// Meteora Dynamic Fee Sharing program (same address on mainnet and devnet).
pub const DFS_PROGRAM_ID: Pubkey = pubkey!("dfsdo2UqvwfN8DuUVrMRNfQe11VaiNoKcMqLHVvDPzh");
/// DFS's program-wide fee vault authority PDA (`["fee_vault_authority"]`).
pub const DFS_FEE_VAULT_AUTHORITY: Pubkey = pubkey!("EYqHRdtepv1KKUkPAYMBYpSfiGfNd8sa55ZtswodTfBS");

pub const DFS_FEE_VAULT_SEED: &[u8] = b"fee_vault";
pub const DFS_TOKEN_VAULT_SEED: &[u8] = b"token_vault";
pub const DFS_FEE_VAULT_AUTHORITY_SEED: &[u8] = b"fee_vault_authority";
pub const DFS_EVENT_AUTHORITY_SEED: &[u8] = b"__event_authority";

/// Anchor discriminators, copied from the DFS IDL.
pub const IX_INITIALIZE_FEE_VAULT_PDA: [u8; 8] = [250, 250, 156, 113, 88, 143, 60, 233];
pub const IX_FUND_FEE: [u8; 8] = [243, 236, 235, 235, 101, 24, 186, 178];
pub const IX_CLAIM_FEE: [u8; 8] = [169, 32, 79, 137, 136, 232, 70, 137];

/// One fee vault recipient (`UserShare` in the DFS IDL).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct UserShare {
    pub address: Pubkey,
    pub share: u32,
}

/// `InitializeFeeVaultParameters` in the DFS IDL.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq, Eq)]
pub struct InitializeFeeVaultParameters {
    pub padding: [u64; 8],
    pub users: Vec<UserShare>,
}

/// DFS fee vault PDA for a `base` signer and token mint.
pub fn fee_vault_address(base: &Pubkey, token_mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[DFS_FEE_VAULT_SEED, base.as_ref(), token_mint.as_ref()],
        &DFS_PROGRAM_ID,
    )
    .0
}

/// DFS token vault PDA holding a fee vault's funded tokens.
pub fn token_vault_address(fee_vault: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[DFS_TOKEN_VAULT_SEED, fee_vault.as_ref()], &DFS_PROGRAM_ID).0
}

/// DFS event authority PDA (Anchor `#[event_cpi]`).
pub fn event_authority_address() -> Pubkey {
    Pubkey::find_program_address(&[DFS_EVENT_AUTHORITY_SEED], &DFS_PROGRAM_ID).0
}

/// Accounts for `initialize_fee_vault_pda`, in IDL order.
pub struct InitializeFeeVaultPdaKeys {
    pub fee_vault: Pubkey,
    pub token_vault: Pubkey,
    pub token_mint: Pubkey,
    pub owner: Pubkey,
    pub base: Pubkey,
    pub payer: Pubkey,
    pub token_program: Pubkey,
    pub system_program: Pubkey,
    pub event_authority: Pubkey,
}

pub fn initialize_fee_vault_pda_ix(
    keys: &InitializeFeeVaultPdaKeys,
    users: Vec<UserShare>,
) -> Result<Instruction> {
    let mut data = IX_INITIALIZE_FEE_VAULT_PDA.to_vec();
    InitializeFeeVaultParameters {
        padding: [0; 8],
        users,
    }
    .serialize(&mut data)?;
    Ok(Instruction {
        program_id: DFS_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(keys.fee_vault, false),
            AccountMeta::new_readonly(DFS_FEE_VAULT_AUTHORITY, false),
            AccountMeta::new(keys.token_vault, false),
            AccountMeta::new_readonly(keys.token_mint, false),
            AccountMeta::new_readonly(keys.owner, false),
            AccountMeta::new_readonly(keys.base, true),
            AccountMeta::new(keys.payer, true),
            AccountMeta::new_readonly(keys.token_program, false),
            AccountMeta::new_readonly(keys.system_program, false),
            AccountMeta::new_readonly(keys.event_authority, false),
            AccountMeta::new_readonly(DFS_PROGRAM_ID, false),
        ],
        data,
    })
}

/// Accounts for `fund_fee`, in IDL order.
pub struct FundFeeKeys {
    pub fee_vault: Pubkey,
    pub token_vault: Pubkey,
    pub token_mint: Pubkey,
    pub fund_token_vault: Pubkey,
    pub funder: Pubkey,
    pub token_program: Pubkey,
    pub event_authority: Pubkey,
}

pub fn fund_fee_ix(keys: &FundFeeKeys, max_amount: u64) -> Result<Instruction> {
    let mut data = IX_FUND_FEE.to_vec();
    max_amount.serialize(&mut data)?;
    Ok(Instruction {
        program_id: DFS_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(keys.fee_vault, false),
            AccountMeta::new(keys.token_vault, false),
            AccountMeta::new_readonly(keys.token_mint, false),
            AccountMeta::new(keys.fund_token_vault, false),
            AccountMeta::new_readonly(keys.funder, true),
            AccountMeta::new_readonly(keys.token_program, false),
            AccountMeta::new_readonly(keys.event_authority, false),
            AccountMeta::new_readonly(DFS_PROGRAM_ID, false),
        ],
        data,
    })
}

/// Accounts for `claim_fee`, in IDL order.
pub struct ClaimFeeKeys {
    pub fee_vault: Pubkey,
    pub token_vault: Pubkey,
    pub token_mint: Pubkey,
    pub user_token_vault: Pubkey,
    pub user: Pubkey,
    pub token_program: Pubkey,
    pub event_authority: Pubkey,
}

pub fn claim_fee_ix(keys: &ClaimFeeKeys, index: u8) -> Result<Instruction> {
    let mut data = IX_CLAIM_FEE.to_vec();
    index.serialize(&mut data)?;
    Ok(Instruction {
        program_id: DFS_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(keys.fee_vault, false),
            AccountMeta::new_readonly(DFS_FEE_VAULT_AUTHORITY, false),
            AccountMeta::new(keys.token_vault, false),
            AccountMeta::new_readonly(keys.token_mint, false),
            AccountMeta::new(keys.user_token_vault, false),
            AccountMeta::new_readonly(keys.user, true),
            AccountMeta::new_readonly(keys.token_program, false),
            AccountMeta::new_readonly(keys.event_authority, false),
            AccountMeta::new_readonly(DFS_PROGRAM_ID, false),
        ],
        data,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    fn sighash(name: &str) -> [u8; 8] {
        let h = Sha256::digest(format!("global:{name}").as_bytes());
        let mut out = [0u8; 8];
        out.copy_from_slice(&h[..8]);
        out
    }

    #[test]
    fn discriminators_match_anchor_sighash() {
        assert_eq!(
            IX_INITIALIZE_FEE_VAULT_PDA,
            sighash("initialize_fee_vault_pda")
        );
        assert_eq!(IX_FUND_FEE, sighash("fund_fee"));
        assert_eq!(IX_CLAIM_FEE, sighash("claim_fee"));
    }

    #[test]
    fn fee_vault_authority_is_the_published_pda() {
        let derived =
            Pubkey::find_program_address(&[DFS_FEE_VAULT_AUTHORITY_SEED], &DFS_PROGRAM_ID).0;
        assert_eq!(derived, DFS_FEE_VAULT_AUTHORITY);
    }

    fn k(n: u8) -> Pubkey {
        Pubkey::new_from_array([n; 32])
    }

    #[test]
    fn initialize_encodes_padding_then_users() {
        let users = vec![
            UserShare {
                address: k(1),
                share: 4_000,
            },
            UserShare {
                address: k(2),
                share: 1_000,
            },
            UserShare {
                address: k(3),
                share: 5_000,
            },
        ];
        let keys = InitializeFeeVaultPdaKeys {
            fee_vault: k(10),
            token_vault: k(11),
            token_mint: k(12),
            owner: k(13),
            base: k(14),
            payer: k(15),
            token_program: k(16),
            system_program: k(17),
            event_authority: k(18),
        };
        let ix = initialize_fee_vault_pda_ix(&keys, users).unwrap();
        // 8 discriminator + 64 padding + 4 vec len + 3 * (32 + 4)
        assert_eq!(ix.data.len(), 8 + 64 + 4 + 3 * 36);
        assert_eq!(&ix.data[..8], &IX_INITIALIZE_FEE_VAULT_PDA);
        assert!(ix.data[8..72].iter().all(|b| *b == 0));
        assert_eq!(&ix.data[72..76], &3u32.to_le_bytes());
        assert_eq!(&ix.data[76..108], k(1).as_ref());
        assert_eq!(&ix.data[108..112], &4_000u32.to_le_bytes());

        assert_eq!(ix.accounts.len(), 11);
        assert_eq!(ix.accounts[0].pubkey, k(10));
        assert!(ix.accounts[0].is_writable && !ix.accounts[0].is_signer);
        assert_eq!(ix.accounts[1].pubkey, DFS_FEE_VAULT_AUTHORITY);
        assert!(ix.accounts[5].is_signer && ix.accounts[5].pubkey == k(14)); // base
        assert!(ix.accounts[6].is_signer && ix.accounts[6].is_writable); // payer
        assert_eq!(ix.accounts[9].pubkey, k(18));
        assert_eq!(ix.accounts[10].pubkey, DFS_PROGRAM_ID);
    }

    #[test]
    fn fund_fee_encodes_amount_and_funder_signs() {
        let keys = FundFeeKeys {
            fee_vault: k(1),
            token_vault: k(2),
            token_mint: k(3),
            fund_token_vault: k(4),
            funder: k(5),
            token_program: k(6),
            event_authority: k(7),
        };
        let ix = fund_fee_ix(&keys, 1_234_567).unwrap();
        assert_eq!(&ix.data[..8], &IX_FUND_FEE);
        assert_eq!(&ix.data[8..], &1_234_567u64.to_le_bytes());
        assert_eq!(ix.accounts.len(), 8);
        assert!(ix.accounts[4].is_signer && ix.accounts[4].pubkey == k(5));
        assert!(ix.accounts[3].is_writable);
        assert_eq!(ix.accounts[7].pubkey, DFS_PROGRAM_ID);
    }

    #[test]
    fn claim_fee_encodes_index_and_user_signs() {
        let keys = ClaimFeeKeys {
            fee_vault: k(1),
            token_vault: k(2),
            token_mint: k(3),
            user_token_vault: k(4),
            user: k(5),
            token_program: k(6),
            event_authority: k(7),
        };
        let ix = claim_fee_ix(&keys, 0).unwrap();
        assert_eq!(ix.data, [IX_CLAIM_FEE.as_slice(), &[0u8]].concat());
        assert_eq!(ix.accounts.len(), 9);
        assert_eq!(ix.accounts[1].pubkey, DFS_FEE_VAULT_AUTHORITY);
        assert!(ix.accounts[5].is_signer && ix.accounts[5].pubkey == k(5));
    }

    #[test]
    fn token_vault_is_derived_from_fee_vault() {
        let base = k(1);
        let mint = k(2);
        let fv = fee_vault_address(&base, &mint);
        let tv = token_vault_address(&fv);
        assert_ne!(fv, tv);
        assert_eq!(
            tv,
            Pubkey::find_program_address(&[b"token_vault", fv.as_ref()], &DFS_PROGRAM_ID).0
        );
    }
}
