"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { buildField, type FieldData, type MindshareHistory } from "@/lib/mindshare-history";

/** A month of attention for every tracked account. Shared by every consumer. */
export function useMindshareHistory(): { data: MindshareHistory | undefined; failed: boolean } {
  const { data, isError } = useQuery({
    queryKey: ["mindshare-history"],
    queryFn: async (): Promise<MindshareHistory> => {
      const res = await fetch("/api/mindshare/history");
      if (!res.ok) throw new Error("mindshare history unavailable");
      return (await res.json()) as MindshareHistory;
    },
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
  });
  return { data, failed: isError };
}

export function useField(max?: number): { field: FieldData | null; failed: boolean } {
  const { data, failed } = useMindshareHistory();
  const field = useMemo(() => (data ? buildField(data, max) : null), [data, max]);
  return { field, failed: failed && !data };
}
