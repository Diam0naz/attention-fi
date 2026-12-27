//! A startup's marketing treasury and the campaigns it funds.
//!
//! Built for the "attention tokens for startup distribution" request: a startup
//! launches a token on its own (verified) X account, and instead of paying the
//! creator fee share to the founder, the program routes it into a treasury that
//! can only fund marketing campaigns. Money leaves the treasury one way: into a
//! campaign escrow, which pays the creator who ran it or returns to the treasury.
//! The founder has no withdrawal path.
//!
//! Lifecycle of a campaign:
//!
//! ```text
//!   Open --accept (verified creator)--> Accepted --approve (startup)--> Paid
//!     |                                    |
//!     +--refund (startup any time,         +--refund (anyone, after the deadline)
//!     |   anyone after the deadline)       |
//!     v                                    v
//!   Refunded <-----------------------------+
//! ```
//!
//! What stays off-chain, deliberately: the brief (only its hash is stored),
//! vetting beyond a verified X identity, and attribution. The startup's
//! approval is what releases a payout, so a creator is trusting the startup to
//! approve delivered work; the deadline bounds how long a budget can sit.
//!
//! All checks here are pure so the state machine is unit-tested off-chain.

use crate::error::AttentionError;
use crate::state::CampaignState;
use anchor_lang::prelude::*;

/// The furthest out a campaign deadline may be set, from creation.
pub const MAX_CAMPAIGN_SECS: i64 = 90 * 24 * 60 * 60;

/// Lamports the treasury can commit to campaigns: everything above the
/// rent-exempt minimum, so funding a campaign can never close the treasury.
pub fn available_budget(lamports: u64, rent_exempt_minimum: u64) -> u64 {
    lamports.saturating_sub(rent_exempt_minimum)
}

/// Check a new campaign's terms against what the treasury holds.
pub fn validate_campaign(budget: u64, available: u64, deadline: i64, now: i64) -> Result<()> {
    require!(budget > 0, AttentionError::InvalidCampaign);
    require!(budget <= available, AttentionError::InsufficientTreasury);
    require!(deadline > now, AttentionError::InvalidCampaign);
    require!(
        deadline - now <= MAX_CAMPAIGN_SECS,
        AttentionError::InvalidCampaign
    );
    Ok(())
}

/// A creator may take an open campaign before its deadline, and not their own.
pub fn check_accept(
    state: CampaignState,
    now: i64,
    deadline: i64,
    creator_is_startup: bool,
) -> Result<()> {
    require!(
        state == CampaignState::Open,
        AttentionError::CampaignNotOpen
    );
    require!(now <= deadline, AttentionError::CampaignExpired);
    require!(!creator_is_startup, AttentionError::InvalidCampaign);
    Ok(())
}

/// The startup pays out an accepted campaign.
pub fn check_approve(state: CampaignState) -> Result<()> {
    require!(
        state == CampaignState::Accepted,
        AttentionError::CampaignNotAccepted
    );
    Ok(())
}

/// Who may send a budget back to the treasury, and when.
///
/// An open campaign nobody has taken can be cancelled by the startup at any
/// time. Once a creator has accepted, only the deadline frees the budget, so a
/// startup can't pull money from under a creator who is mid-campaign. After
/// the deadline anyone may trigger the refund, so a budget never strands.
pub fn check_refund(
    state: CampaignState,
    now: i64,
    deadline: i64,
    caller_is_startup: bool,
) -> Result<()> {
    let past_deadline = now > deadline;
    let allowed = match state {
        CampaignState::Open => caller_is_startup || past_deadline,
        CampaignState::Accepted => past_deadline,
        CampaignState::Paid | CampaignState::Refunded => false,
    };
    require!(allowed, AttentionError::CampaignNotRefundable);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000;
    const DAY: i64 = 86_400;

    #[test]
    fn the_budget_never_dips_into_rent() {
        assert_eq!(available_budget(10_000, 2_000), 8_000);
        assert_eq!(available_budget(2_000, 2_000), 0);
        assert_eq!(available_budget(1_000, 2_000), 0, "never underflows");
    }

    #[test]
    fn a_campaign_needs_a_funded_budget_and_a_bounded_future_deadline() {
        assert!(validate_campaign(500, 1_000, NOW + DAY, NOW).is_ok());
        assert!(
            validate_campaign(1_000, 1_000, NOW + DAY, NOW).is_ok(),
            "the whole balance"
        );
        assert!(validate_campaign(0, 1_000, NOW + DAY, NOW).is_err());
        assert!(validate_campaign(1_001, 1_000, NOW + DAY, NOW).is_err());
        assert!(
            validate_campaign(500, 1_000, NOW, NOW).is_err(),
            "already due"
        );
        assert!(validate_campaign(500, 1_000, NOW + MAX_CAMPAIGN_SECS, NOW).is_ok());
        assert!(validate_campaign(500, 1_000, NOW + MAX_CAMPAIGN_SECS + 1, NOW).is_err());
    }

    #[test]
    fn only_an_open_unexpired_campaign_can_be_taken_and_not_by_the_startup() {
        assert!(check_accept(CampaignState::Open, NOW, NOW + DAY, false).is_ok());
        assert!(check_accept(CampaignState::Open, NOW + DAY + 1, NOW + DAY, false).is_err());
        assert!(check_accept(CampaignState::Open, NOW, NOW + DAY, true).is_err());
        for s in [
            CampaignState::Accepted,
            CampaignState::Paid,
            CampaignState::Refunded,
        ] {
            assert!(check_accept(s, NOW, NOW + DAY, false).is_err());
        }
    }

    #[test]
    fn only_an_accepted_campaign_pays_out() {
        assert!(check_approve(CampaignState::Accepted).is_ok());
        for s in [
            CampaignState::Open,
            CampaignState::Paid,
            CampaignState::Refunded,
        ] {
            assert!(
                check_approve(s).is_err(),
                "no double pay, no paying an untaken brief"
            );
        }
    }

    #[test]
    fn refunds_protect_a_creator_mid_campaign_and_never_strand_a_budget() {
        let due = NOW + DAY;
        // Open: the startup may cancel; others wait for the deadline.
        assert!(check_refund(CampaignState::Open, NOW, due, true).is_ok());
        assert!(check_refund(CampaignState::Open, NOW, due, false).is_err());
        assert!(check_refund(CampaignState::Open, due + 1, due, false).is_ok());
        // Accepted: nobody, the startup included, until the deadline passes.
        assert!(check_refund(CampaignState::Accepted, NOW, due, true).is_err());
        assert!(check_refund(CampaignState::Accepted, due + 1, due, false).is_ok());
        // Settled campaigns are final.
        for s in [CampaignState::Paid, CampaignState::Refunded] {
            assert!(check_refund(s, due + 1, due, true).is_err());
        }
    }
}
