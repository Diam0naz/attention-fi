import type { Program } from "@anchor-lang/core";
import type { PublicKey } from "@solana/web3.js";
import type { AttentionFi } from "@/lib/idl/attention_fi";
import { curveFeesPda } from "./program";

/**
 * Client mirror of the program's fee scheduler (`fee_scheduler.rs`), which
 * follows Meteora's base fee scheduler: fee numerators over 1e9, mode 0 linear
 * (`cliff - periods * reduction`), mode 1 exponential
 * (`cliff * (1 - reduction / 10_000) ^ periods`), never below the flat fee.
 */
export const FEE_DENOMINATOR = 1_000_000_000;

export interface FeeSchedule {
  cliffFeeNumerator: number;
  numberOfPeriod: number;
  periodFrequency: number; // seconds
  reductionFactor: number;
  feeSchedulerMode: number; // 0 linear, 1 exponential
  activation: number; // unix seconds
}

export interface CurveFeesState {
  schedule: FeeSchedule | null;
  feeSharingEnabled: boolean;
  subjectHandle: string;
  pendingFeesLamports: bigint;
}

/** Fetch a mint's curve fees account, or null when it has none (flat fee, old split). */
export async function fetchCurveFees(
  program: Program<AttentionFi>,
  mint: PublicKey,
): Promise<CurveFeesState | null> {
  const raw = await program.account.curveFees.fetchNullable(curveFeesPda(mint));
  if (!raw) return null;
  return {
    schedule: raw.hasSchedule
      ? {
          cliffFeeNumerator: Number(raw.schedule.cliffFeeNumerator.toString()),
          numberOfPeriod: raw.schedule.numberOfPeriod,
          periodFrequency: Number(raw.schedule.periodFrequency.toString()),
          reductionFactor: Number(raw.schedule.reductionFactor.toString()),
          feeSchedulerMode: raw.schedule.feeSchedulerMode,
          activation: Number(raw.scheduleActivation.toString()),
        }
      : null,
    feeSharingEnabled: raw.feeSharingEnabled,
    subjectHandle: raw.subjectHandle,
    pendingFeesLamports: BigInt(raw.pendingFees.toString()),
  };
}

function passedPeriods(s: FeeSchedule, now: number): number {
  if (s.numberOfPeriod === 0 || s.periodFrequency === 0) return 0;
  if (now < s.activation) return s.numberOfPeriod;
  return Math.min(Math.floor((now - s.activation) / s.periodFrequency), s.numberOfPeriod);
}

/**
 * Fee a trade pays at `now`, as a fraction (0.3 = 30%). `flatFeeBps` is
 * Global's fee; with no schedule that is the whole answer.
 */
export function currentFeeFraction(
  flatFeeBps: number,
  schedule: FeeSchedule | null,
  now = Math.floor(Date.now() / 1000),
): number {
  const flat = flatFeeBps * (FEE_DENOMINATOR / 10_000);
  if (!schedule) return flat / FEE_DENOMINATOR;
  const p = passedPeriods(schedule, now);
  const scheduled =
    schedule.feeSchedulerMode === 1
      ? schedule.cliffFeeNumerator * (1 - schedule.reductionFactor / 10_000) ** p
      : schedule.cliffFeeNumerator - p * schedule.reductionFactor;
  return Math.max(scheduled, flat) / FEE_DENOMINATOR;
}

/** Seconds until the scheduled fee next drops, or null once it has finished. */
export function secondsToNextFeeDrop(
  schedule: FeeSchedule | null,
  now = Math.floor(Date.now() / 1000),
): number | null {
  if (!schedule || schedule.numberOfPeriod === 0) return null;
  const p = passedPeriods(schedule, now);
  if (p >= schedule.numberOfPeriod) return null;
  return schedule.activation + (p + 1) * schedule.periodFrequency - now;
}
