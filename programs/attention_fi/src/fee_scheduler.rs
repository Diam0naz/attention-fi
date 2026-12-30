//! Anti-sniper fee scheduler, modelled on Meteora's base fee scheduler.
//!
//! A curve can open with a high "cliff" fee that steps down every
//! `period_frequency` seconds for `number_of_period` periods. Bots that snipe a
//! viral account's market in its first seconds pay the cliff fee; everyone who
//! trades after the schedule has run pays the protocol's normal fee.
//!
//! The parameters, units and formulas are the ones Meteora uses for the Dynamic
//! Bonding Curve and DAMM v2 base fee, so a schedule written for one reads the
//! same in the other:
//!
//! - fees are numerators over [`FEE_DENOMINATOR`] (1e9), so 1% = 10_000_000;
//! - `fee_scheduler_mode` 0 is linear: `cliff - passed * reduction_factor`;
//! - `fee_scheduler_mode` 1 is exponential:
//!   `cliff * (1 - reduction_factor / 10_000) ^ passed`;
//! - the three schedule fields are all zero (fixed fee) or all non-zero.
//!
//! A fixed schedule never steps down, so AttentionFi only accepts one at the
//! flat fee: anything higher would be a permanent surcharge.
//!
//! AttentionFi adds two limits Meteora doesn't have: a lower cliff cap
//! ([`MAX_CLIFF_FEE_NUMERATOR`], 50%) and a maximum schedule length
//! ([`MAX_SCHEDULE_DURATION`], 24h), because a launcher can set a schedule on
//! their own curve and the protocol shouldn't let that become a permanent tax.
//! The scheduled fee is also floored at the protocol's flat fee, so a schedule
//! can only ever make early trades dearer, never cheaper.
//!
//! Everything here is pure integer math so it can be unit-tested off-chain.

use crate::error::AttentionError;
use anchor_lang::prelude::*;

/// Fee numerators are expressed over this denominator (Meteora's convention).
pub const FEE_DENOMINATOR: u64 = 1_000_000_000;
/// 100% in basis points; the exponential reduction factor is over this.
pub const BASIS_POINT_MAX: u64 = 10_000;
/// One basis point expressed as a fee numerator.
pub const NUMERATOR_PER_BPS: u64 = FEE_DENOMINATOR / BASIS_POINT_MAX;
/// Highest opening fee a schedule may set: 50%. (Meteora allows 99%.)
pub const MAX_CLIFF_FEE_NUMERATOR: u64 = 500_000_000;
/// Lowest fee any period may reach: 0.01%, as in Meteora's DAMM v2.
pub const MIN_FEE_NUMERATOR: u64 = 100_000;
/// Longest a schedule may run, in seconds (24h).
pub const MAX_SCHEDULE_DURATION: u64 = 24 * 60 * 60;

/// Fixed-point scale for the exponential decay factor.
const ONE: u128 = 1_000_000_000_000_000_000; // 1e18

/// How the fee falls between periods. Values match Meteora's `FeeSchedulerMode`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FeeSchedulerMode {
    Linear = 0,
    Exponential = 1,
}

impl FeeSchedulerMode {
    pub fn from_u8(value: u8) -> Result<Self> {
        match value {
            0 => Ok(Self::Linear),
            1 => Ok(Self::Exponential),
            _ => Err(AttentionError::InvalidFeeSchedule.into()),
        }
    }
}

/// Schedule parameters. Field names and types follow Meteora's
/// `BaseFeeParameters`, with `period_frequency` measured in seconds.
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub struct FeeScheduleParams {
    /// Opening fee numerator (over 1e9).
    pub cliff_fee_numerator: u64,
    /// How many times the fee steps down.
    pub number_of_period: u16,
    /// Seconds per period.
    pub period_frequency: u64,
    /// Linear: numerator subtracted per period. Exponential: bps of the current
    /// fee removed per period.
    pub reduction_factor: u64,
    /// 0 = linear, 1 = exponential.
    pub fee_scheduler_mode: u8,
}

impl FeeScheduleParams {
    /// True when the schedule never changes the fee (all schedule fields zero).
    pub fn is_fixed(&self) -> bool {
        self.number_of_period == 0 && self.period_frequency == 0 && self.reduction_factor == 0
    }

    /// Seconds from activation until the fee reaches its final value.
    pub fn duration(&self) -> Result<u64> {
        u64::from(self.number_of_period)
            .checked_mul(self.period_frequency)
            .ok_or(AttentionError::MathOverflow.into())
    }

    /// Check the schedule against Meteora's rules plus AttentionFi's caps.
    /// `floor_fee_numerator` is the protocol's flat fee: the cliff must start at
    /// or above it, otherwise the "schedule" would be a discount.
    pub fn validate(&self, floor_fee_numerator: u64) -> Result<()> {
        let mode = FeeSchedulerMode::from_u8(self.fee_scheduler_mode)?;
        require!(
            self.cliff_fee_numerator <= MAX_CLIFF_FEE_NUMERATOR,
            AttentionError::InvalidFeeSchedule
        );
        require!(
            self.cliff_fee_numerator >= floor_fee_numerator,
            AttentionError::InvalidFeeSchedule
        );

        let any_set =
            self.number_of_period != 0 || self.period_frequency != 0 || self.reduction_factor != 0;
        if !any_set {
            // A fixed schedule never steps down, so the 24h limit below would
            // never apply to it: a cliff above the flat fee would be a
            // permanent surcharge on the curve. Fixed schedules may only sit at
            // the flat fee (which is what an absent schedule does anyway).
            require!(
                self.cliff_fee_numerator <= floor_fee_numerator,
                AttentionError::InvalidFeeSchedule
            );
        }
        if any_set {
            // Meteora: all three schedule fields set, or none.
            require!(
                self.number_of_period != 0
                    && self.period_frequency != 0
                    && self.reduction_factor != 0,
                AttentionError::InvalidFeeSchedule
            );
            require!(
                self.duration()? <= MAX_SCHEDULE_DURATION,
                AttentionError::InvalidFeeSchedule
            );
            if mode == FeeSchedulerMode::Exponential {
                require!(
                    self.reduction_factor < BASIS_POINT_MAX,
                    AttentionError::InvalidFeeSchedule
                );
            } else {
                // Linear must not run below zero before the last period.
                let total_drop = u64::from(self.number_of_period)
                    .checked_mul(self.reduction_factor)
                    .ok_or(AttentionError::InvalidFeeSchedule)?;
                require!(
                    total_drop <= self.cliff_fee_numerator,
                    AttentionError::InvalidFeeSchedule
                );
            }
        }

        // The lowest point of the schedule is its final period.
        let min_fee = self.fee_numerator_at_period(self.number_of_period)?;
        require!(
            min_fee >= MIN_FEE_NUMERATOR,
            AttentionError::InvalidFeeSchedule
        );
        Ok(())
    }

    /// Whole periods passed since `activation`, capped at `number_of_period`.
    /// Before activation the final period applies, as in Meteora.
    pub fn passed_periods(&self, activation: i64, now: i64) -> u16 {
        if self.is_fixed() {
            return 0;
        }
        if now < activation {
            return self.number_of_period;
        }
        let elapsed = (now - activation) as u64;
        let periods = elapsed / self.period_frequency;
        if periods >= u64::from(self.number_of_period) {
            self.number_of_period
        } else {
            periods as u16
        }
    }

    /// Fee numerator after `period` steps.
    pub fn fee_numerator_at_period(&self, period: u16) -> Result<u64> {
        if self.is_fixed() || period == 0 {
            return Ok(self.cliff_fee_numerator);
        }
        match FeeSchedulerMode::from_u8(self.fee_scheduler_mode)? {
            FeeSchedulerMode::Linear => {
                let drop = u64::from(period)
                    .checked_mul(self.reduction_factor)
                    .ok_or(AttentionError::MathOverflow)?;
                Ok(self.cliff_fee_numerator.saturating_sub(drop))
            }
            FeeSchedulerMode::Exponential => {
                require!(
                    self.reduction_factor < BASIS_POINT_MAX,
                    AttentionError::InvalidFeeSchedule
                );
                // base = 1 - reduction_factor / 10_000, in 1e18 fixed point.
                let base = u128::from(BASIS_POINT_MAX - self.reduction_factor) * ONE
                    / u128::from(BASIS_POINT_MAX);
                let factor = pow_fixed(base, u32::from(period))?;
                let fee = u128::from(self.cliff_fee_numerator)
                    .checked_mul(factor)
                    .ok_or(AttentionError::MathOverflow)?
                    / ONE;
                u64::try_from(fee).map_err(|_| AttentionError::MathOverflow.into())
            }
        }
    }

    /// Fee numerator in force at `now` for a schedule activated at `activation`,
    /// never below `floor_fee_numerator` (the protocol's flat fee).
    pub fn current_fee_numerator(
        &self,
        activation: i64,
        now: i64,
        floor_fee_numerator: u64,
    ) -> Result<u64> {
        let period = self.passed_periods(activation, now);
        let fee = self.fee_numerator_at_period(period)?;
        Ok(fee.max(floor_fee_numerator))
    }
}

/// Convert a basis-point fee to a fee numerator over [`FEE_DENOMINATOR`].
pub fn bps_to_numerator(bps: u16) -> u64 {
    u64::from(bps) * NUMERATOR_PER_BPS
}

/// `base ^ exp` in 1e18 fixed point, by squaring. Each multiply rounds down, so
/// the result (and the fee it scales) can only come out slightly low.
fn pow_fixed(mut base: u128, mut exp: u32) -> Result<u128> {
    let mut result = ONE;
    while exp > 0 {
        if exp & 1 == 1 {
            result = result
                .checked_mul(base)
                .ok_or(AttentionError::MathOverflow)?
                / ONE;
        }
        exp >>= 1;
        if exp > 0 {
            base = base.checked_mul(base).ok_or(AttentionError::MathOverflow)? / ONE;
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ONE_PCT: u64 = 10_000_000;
    const FLOOR: u64 = ONE_PCT; // protocol's flat 1% fee

    fn linear() -> FeeScheduleParams {
        // 50% at launch, minus 5% every minute for 9 minutes -> 5%.
        FeeScheduleParams {
            cliff_fee_numerator: 50 * ONE_PCT,
            number_of_period: 9,
            period_frequency: 60,
            reduction_factor: 5 * ONE_PCT,
            fee_scheduler_mode: 0,
        }
    }

    fn exponential() -> FeeScheduleParams {
        // 50% at launch, 20% of the current fee removed every 30s, 10 times.
        FeeScheduleParams {
            cliff_fee_numerator: 50 * ONE_PCT,
            number_of_period: 10,
            period_frequency: 30,
            reduction_factor: 2_000,
            fee_scheduler_mode: 1,
        }
    }

    #[test]
    fn bps_convert_to_meteora_numerators() {
        assert_eq!(bps_to_numerator(100), ONE_PCT);
        assert_eq!(bps_to_numerator(10_000), FEE_DENOMINATOR);
    }

    #[test]
    fn linear_steps_down_each_period() {
        let s = linear();
        s.validate(FLOOR).unwrap();
        assert_eq!(
            s.current_fee_numerator(1_000, 1_000, FLOOR).unwrap(),
            50 * ONE_PCT
        );
        assert_eq!(
            s.current_fee_numerator(1_000, 1_059, FLOOR).unwrap(),
            50 * ONE_PCT
        );
        assert_eq!(
            s.current_fee_numerator(1_000, 1_060, FLOOR).unwrap(),
            45 * ONE_PCT
        );
        assert_eq!(
            s.current_fee_numerator(1_000, 1_000 + 4 * 60, FLOOR)
                .unwrap(),
            30 * ONE_PCT
        );
        // After the last period the fee stays at the final step.
        assert_eq!(
            s.current_fee_numerator(1_000, 1_000 + 9 * 60, FLOOR)
                .unwrap(),
            5 * ONE_PCT
        );
        assert_eq!(
            s.current_fee_numerator(1_000, 1_000 + 10_000, FLOOR)
                .unwrap(),
            5 * ONE_PCT
        );
    }

    #[test]
    fn exponential_matches_meteora_formula() {
        let s = exponential();
        s.validate(FLOOR).unwrap();
        // cliff * 0.8^n
        assert_eq!(s.fee_numerator_at_period(0).unwrap(), 500_000_000);
        assert_eq!(s.fee_numerator_at_period(1).unwrap(), 400_000_000);
        assert_eq!(s.fee_numerator_at_period(2).unwrap(), 320_000_000);
        assert_eq!(s.fee_numerator_at_period(3).unwrap(), 256_000_000);
        // 0.8^10 = 0.1073741824
        assert_eq!(s.fee_numerator_at_period(10).unwrap(), 53_687_091);
    }

    #[test]
    fn scheduled_fee_never_drops_below_the_flat_fee() {
        // Linear to 2%, but the floor is 3% -> trades after the schedule pay 3%.
        let s = FeeScheduleParams {
            cliff_fee_numerator: 10 * ONE_PCT,
            number_of_period: 4,
            period_frequency: 10,
            reduction_factor: 2 * ONE_PCT,
            fee_scheduler_mode: 0,
        };
        assert_eq!(
            s.current_fee_numerator(0, 1_000, 3 * ONE_PCT).unwrap(),
            3 * ONE_PCT
        );
    }

    #[test]
    fn before_activation_uses_the_final_period() {
        let s = linear();
        assert_eq!(
            s.current_fee_numerator(1_000, 500, FLOOR).unwrap(),
            5 * ONE_PCT
        );
    }

    #[test]
    fn fixed_schedule_at_the_flat_fee_is_allowed() {
        let s = FeeScheduleParams {
            cliff_fee_numerator: FLOOR,
            number_of_period: 0,
            period_frequency: 0,
            reduction_factor: 0,
            fee_scheduler_mode: 0,
        };
        s.validate(FLOOR).unwrap();
        assert_eq!(s.current_fee_numerator(0, 1_000_000, FLOOR).unwrap(), FLOOR);
    }

    #[test]
    fn rejects_a_fixed_schedule_above_the_flat_fee() {
        // No periods means no step-down, so a 50% cliff would be a permanent
        // 50% fee that the 24h limit never catches.
        let s = FeeScheduleParams {
            cliff_fee_numerator: MAX_CLIFF_FEE_NUMERATOR,
            number_of_period: 0,
            period_frequency: 0,
            reduction_factor: 0,
            fee_scheduler_mode: 0,
        };
        assert!(s.validate(FLOOR).is_err());
        let s = FeeScheduleParams {
            cliff_fee_numerator: FLOOR + 1,
            ..s
        };
        assert!(s.validate(FLOOR).is_err());
    }

    #[test]
    fn rejects_mixed_zero_and_non_zero_fields() {
        let mut s = linear();
        s.period_frequency = 0;
        assert!(s.validate(FLOOR).is_err());
    }

    #[test]
    fn rejects_cliff_above_cap_or_below_flat_fee() {
        let mut s = linear();
        s.cliff_fee_numerator = MAX_CLIFF_FEE_NUMERATOR + 1;
        assert!(s.validate(FLOOR).is_err());
        let mut s = linear();
        s.cliff_fee_numerator = ONE_PCT / 2;
        s.reduction_factor = 1;
        s.number_of_period = 1;
        assert!(s.validate(FLOOR).is_err());
    }

    #[test]
    fn rejects_linear_that_would_go_negative() {
        let mut s = linear();
        s.reduction_factor = 6 * ONE_PCT; // 9 * 6% > 50%
        assert!(s.validate(FLOOR).is_err());
    }

    #[test]
    fn rejects_schedules_longer_than_a_day() {
        let mut s = linear();
        s.period_frequency = 10_000; // 9 * 10_000s > 24h
        assert!(s.validate(FLOOR).is_err());
    }

    #[test]
    fn rejects_exponential_reduction_of_100_percent() {
        let mut s = exponential();
        s.reduction_factor = BASIS_POINT_MAX;
        assert!(s.validate(FLOOR).is_err());
    }

    #[test]
    fn rejects_unknown_mode() {
        let mut s = linear();
        s.fee_scheduler_mode = 2;
        assert!(s.validate(FLOOR).is_err());
    }

    #[test]
    fn rejects_final_fee_below_meteora_minimum() {
        // Exponential 99.99% cut per period ends far below 0.01%. Floor 0 so
        // only the minimum check can reject it.
        let s = FeeScheduleParams {
            cliff_fee_numerator: 10 * ONE_PCT,
            number_of_period: 5,
            period_frequency: 10,
            reduction_factor: 9_999,
            fee_scheduler_mode: 1,
        };
        assert!(s.validate(0).is_err());
    }
}
