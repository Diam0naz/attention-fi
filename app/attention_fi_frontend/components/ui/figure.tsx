"use client";

import type { ReactNode } from "react";
import Counter from "@/components/reactbits/counter";
import { cn } from "@/lib/utils";

/** A number worth reading from across the room, with what it means under it. */
export function Figure({
  value,
  label,
  className,
}: {
  value: ReactNode;
  label: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="text-[30px] leading-[1.1] font-semibold tracking-[-0.02em]">{value}</div>
      <div className="mt-0.5 text-[14px] text-dim">{label}</div>
    </div>
  );
}

/** Digits that roll to the new value when it changes. */
export function Rolling({
  value,
  decimals = 0,
  prefix,
  suffix,
  className,
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}) {
  return (
    <Counter
      value={value}
      decimals={decimals}
      prefix={prefix}
      suffix={suffix}
      fontSize="1em"
      intro={false}
      bounce={0}
      motionBlur={false}
      className={cn("align-baseline", className)}
    />
  );
}

/** Splits a dollar figure into what {@link Rolling} needs, on the app's usual scale. */
export function RollingUsd({ value, className }: { value: number; className?: string }) {
  const [n, d, s] =
    value >= 1e6
      ? [value / 1e6, 2, "M"]
      : value >= 1e4
        ? [value / 1e3, 0, "K"]
        : value >= 1e3
          ? [value / 1e3, 1, "K"]
          : [value, value < 10 ? 2 : 0, ""];
  return <Rolling value={n as number} decimals={d as number} prefix="$" suffix={s as string} className={className} />;
}
