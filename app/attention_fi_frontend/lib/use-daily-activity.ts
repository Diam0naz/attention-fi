"use client";

import { useQuery } from "@tanstack/react-query";

export interface DailyActivity {
  days: number[];
  rows: { mint: string; day: number; boughtSol: number; soldSol: number; feeSol: number }[];
  /** False when this deployment has no indexer, which is not the same as no trades. */
  indexed: boolean;
}

/** Trading per day for a few tokens. Undefined until it has loaded. */
export function useDailyActivity(mints: string[], days: number): { data: DailyActivity | undefined; failed: boolean } {
  const key = [...mints].sort().slice(0, 20).join(",");
  const { data, isError } = useQuery({
    queryKey: ["daily-activity", key, days],
    enabled: key !== "",
    queryFn: async (): Promise<DailyActivity> => {
      const res = await fetch(`/api/activity/daily?mints=${key}&days=${days}`);
      if (!res.ok) throw new Error("daily activity unavailable");
      const body = (await res.json()) as Omit<DailyActivity, "indexed"> & { reason?: string };
      return { days: body.days, rows: body.rows, indexed: body.reason !== "no-db" };
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  return { data, failed: isError && !data };
}

/** "Dec 30" for a UTC day. */
export function dayLabel(epoch: number): string {
  return new Date(epoch * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
