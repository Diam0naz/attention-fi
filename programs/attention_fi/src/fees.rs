//! Glue between the curve's buy/sell instructions and a mint's `CurveFees`.

use anchor_lang::prelude::*;

use crate::fee_scheduler::bps_to_numerator;
use crate::nft::discounted_fee_numerator;
use crate::state::CurveFees;

/// Load the mint's `CurveFees` if one has been created.
///
/// Buy and sell always receive the config PDA (its address is pinned by seeds,
/// so a trader can't swap it out or leave it off). Curves that never set a
/// schedule or fee sharing have nothing at that address yet, and trade exactly
/// as before.
pub fn load_curve_fees(info: &AccountInfo, program_id: &Pubkey) -> Result<Option<CurveFees>> {
    if info.owner != program_id || info.data_is_empty() {
        return Ok(None);
    }
    let data = info.try_borrow_data()?;
    Ok(Some(CurveFees::try_deserialize(&mut &data[..])?))
}

/// Write a `CurveFees` loaded with [`load_curve_fees`] back to its account.
pub fn store_curve_fees(info: &AccountInfo, cfg: &CurveFees) -> Result<()> {
    let mut data = info.try_borrow_mut_data()?;
    let mut writer: &mut [u8] = &mut data;
    cfg.try_serialize(&mut writer)
}

/// The fee numerator (over 1e9) a trade pays at `now`: the scheduled fee if
/// the curve has a schedule (never below the flat fee), otherwise the flat
/// fee, then less any perk discount.
pub fn effective_fee_numerator(
    flat_fee_bps: u16,
    config: Option<&CurveFees>,
    perk_discount_bps: Option<u16>,
    now: i64,
) -> Result<u64> {
    let flat = bps_to_numerator(flat_fee_bps);
    let base = match config {
        Some(cfg) if cfg.has_schedule => {
            cfg.schedule
                .current_fee_numerator(cfg.schedule_activation, now, flat)?
        }
        _ => flat,
    };
    Ok(match perk_discount_bps {
        Some(discount) => discounted_fee_numerator(base, discount),
        None => base,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fee_scheduler::FeeScheduleParams;

    fn cfg(has_schedule: bool) -> CurveFees {
        CurveFees {
            mint: Pubkey::default(),
            has_schedule,
            schedule: FeeScheduleParams {
                cliff_fee_numerator: 300_000_000, // 30%
                number_of_period: 3,
                period_frequency: 60,
                reduction_factor: 90_000_000, // -9% per minute -> 3%
                fee_scheduler_mode: 0,
            },
            schedule_activation: 100,
            fee_sharing_enabled: false,
            fee_vault: Pubkey::default(),
            subject_handle: String::new(),
            pending_fees: 0,
            total_swept: 0,
            subject_claimed: 0,
            bump: 0,
        }
    }

    #[test]
    fn no_config_means_flat_fee() {
        assert_eq!(
            effective_fee_numerator(100, None, None, 0).unwrap(),
            10_000_000
        );
    }

    #[test]
    fn config_without_schedule_means_flat_fee() {
        let c = cfg(false);
        assert_eq!(
            effective_fee_numerator(100, Some(&c), None, 100).unwrap(),
            10_000_000
        );
    }

    #[test]
    fn schedule_sets_the_opening_fee_and_steps_down() {
        let c = cfg(true);
        assert_eq!(
            effective_fee_numerator(100, Some(&c), None, 100).unwrap(),
            300_000_000
        );
        assert_eq!(
            effective_fee_numerator(100, Some(&c), None, 160).unwrap(),
            210_000_000
        );
        assert_eq!(
            effective_fee_numerator(100, Some(&c), None, 10_000).unwrap(),
            30_000_000
        );
    }

    #[test]
    fn perk_discount_applies_to_the_scheduled_fee() {
        let c = cfg(true);
        // Level-5 perk = 50% off the fee.
        assert_eq!(
            effective_fee_numerator(100, Some(&c), Some(5_000), 100).unwrap(),
            150_000_000
        );
    }
}
