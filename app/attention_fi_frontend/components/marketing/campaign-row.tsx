"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { canRefund, type CampaignStatus, type CampaignView } from "@/lib/solana/marketing";

export const LAMPORTS_PER_SOL = 1_000_000_000;

export const sol = (lamports: bigint, dp = 4) => (Number(lamports) / LAMPORTS_PER_SOL).toFixed(dp);

export const short = (key: string) => `${key.slice(0, 4)}…${key.slice(-4)}`;

const briefKey = (hash: string) => `af.brief.${hash}`;

/** Keep a brief in this browser too, for deployments without a database. */
export function rememberBrief(hash: string, text: string) {
  try {
    window.localStorage.setItem(briefKey(hash), text);
  } catch {
    // Storage full or blocked; the server copy (if any) still stands.
  }
}

/**
 * Brief texts for a set of campaigns, keyed by hash.
 *
 * Every text is re-hashed here before it's shown. The server already checks on
 * write, but the creator is deciding whether to commit work against these
 * terms, so the page doesn't take anyone's word for it — a text that doesn't
 * match its on-chain hash is dropped and the brief reads as unavailable.
 */
export function useBriefs(hashes: string[]): Record<string, string> {
  const [briefs, setBriefs] = useState<Record<string, string>>({});
  const key = useMemo(() => [...new Set(hashes)].sort().join(","), [hashes]);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    void (async () => {
      const wanted = key.split(",");
      const found: Record<string, string> = {};
      try {
        const res = await fetch(`/api/campaigns/brief?hashes=${key}`);
        if (res.ok) Object.assign(found, ((await res.json()) as { briefs?: Record<string, string> }).briefs);
      } catch {
        // Fall through to the local copies.
      }
      for (const h of wanted) {
        if (found[h]) continue;
        try {
          const local = window.localStorage.getItem(briefKey(h));
          if (local) found[h] = local;
        } catch {
          // No storage; nothing to fall back to.
        }
      }
      const verified: Record<string, string> = {};
      const enc = new TextEncoder();
      for (const [h, text] of Object.entries(found)) {
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
        const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
        if (hex === h) verified[h] = text;
      }
      if (!cancelled) setBriefs(verified);
    })();
    return () => {
      cancelled = true;
    };
  }, [key]);

  return briefs;
}

/** Wall-clock seconds, ticking once a minute — deadlines don't need more. */
export function useNowS(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function timeLeft(deadline: number, nowS: number): string {
  const s = deadline - nowS;
  if (s <= 0) return "deadline passed";
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3_600);
  if (d > 0) return `${d}d ${h}h left`;
  const m = Math.floor((s % 3_600) / 60);
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

const STATUS: Record<CampaignStatus, { label: string; cls: string }> = {
  open: { label: "OPEN", cls: "border-signal/40 text-signal" },
  accepted: { label: "IN PROGRESS", cls: "border-[#5b8fff]/40 text-[#5b8fff]" },
  paid: { label: "PAID", cls: "border-white/15 text-[#9aa4af]" },
  refunded: { label: "REFUNDED", cls: "border-white/15 text-[#6B6B6B]" },
};

export type CampaignAction = "accept" | "approve" | "cancel" | "refund";

/**
 * One campaign, with the actions the viewer may take on it.
 *
 * Actions are offered from the same rules the program enforces (`check_accept`,
 * `check_refund`), so a button that's shown is one that can succeed — the
 * program stays the authority, this just avoids offering doomed transactions.
 */
export function CampaignRow({
  campaign: c,
  brief,
  viewer,
  viewerVerified,
  nowS,
  busy,
  onAction,
  tokenLabel,
}: {
  campaign: CampaignView;
  brief: string | undefined;
  viewer: string | null;
  viewerVerified: boolean;
  nowS: number;
  busy: boolean;
  onAction: (action: CampaignAction, campaign: CampaignView) => void;
  /** Shown on cross-token lists, where the row needs to say which token. */
  tokenLabel?: { handle: string; href: string };
}) {
  const [expanded, setExpanded] = useState(false);
  // Paying out can't be undone, so it takes a second click that names the sum.
  const [armed, setArmed] = useState(false);
  const isStartup = viewer === c.startup;
  const isCreator = viewer !== null && viewer === c.creator;
  const expired = nowS > c.deadline;
  const status = STATUS[c.status];

  const actions: { action: CampaignAction; label: string; primary?: boolean }[] = [];
  if (c.status === "open" && !expired && viewer && !isStartup && viewerVerified) {
    actions.push({ action: "accept", label: "TAKE IT", primary: true });
  }
  if (c.status === "accepted" && isStartup) {
    actions.push({
      action: "approve",
      label: armed ? `CONFIRM: PAY ${sol(c.budget)} SOL` : "APPROVE PAYOUT",
      primary: true,
    });
  }
  if (c.status === "open" && isStartup && !expired) {
    actions.push({ action: "cancel", label: "CANCEL" });
  } else if (viewer && canRefund(c, nowS, isStartup)) {
    actions.push({ action: "refund", label: "REFUND TO TREASURY" });
  }

  const long = (brief?.length ?? 0) > 160;

  return (
    <div className="rounded-sm border border-white/[0.06] bg-[#0f1620] p-3">
      <div className="flex flex-wrap items-center gap-2">
        {tokenLabel && (
          <Link href={tokenLabel.href} className="font-mono text-[11px] font-bold hover:text-signal">
            @{tokenLabel.handle}
          </Link>
        )}
        <span className="font-mono text-[10px] text-[#6B6B6B]">#{c.id.toString()}</span>
        <span className={cn("rounded-sm border px-1.5 py-0.5 font-mono text-[9px] font-bold", status.cls)}>
          {status.label}
        </span>
        <span className="ml-auto font-mono text-[12px] font-bold text-signal">{sol(c.budget)} SOL</span>
      </div>

      <div className="mt-2 text-[12px] leading-relaxed text-[#c9d0d8]">
        {brief ? (
          <p className="whitespace-pre-wrap break-words">
            {long && !expanded ? `${brief.slice(0, 160)}…` : brief}
            {long && (
              <button
                onClick={() => setExpanded((v) => !v)}
                className="ml-1 font-mono text-[10px] text-signal hover:underline"
              >
                {expanded ? "less" : "more"}
              </button>
            )}
          </p>
        ) : (
          <p className="font-mono text-[10px] text-[#6B6B6B]">
            Brief text unavailable here · committed hash {c.briefHash.slice(0, 12)}…
          </p>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-[#6B6B6B]">
        {(c.status === "open" || c.status === "accepted") && <span>{timeLeft(c.deadline, nowS)}</span>}
        {c.creator && (
          <span>
            creator {isCreator ? "you" : short(c.creator)}
          </span>
        )}
        {isStartup && <span>you funded this</span>}
      </div>

      {c.status === "open" && !expired && viewer && !isStartup && !viewerVerified && (
        <p className="mt-2 font-mono text-[10px] text-[#9aa4af]">
          Taking a campaign needs a verified X handle.{" "}
          <Link href="/launch" className="text-signal hover:underline">
            Verify →
          </Link>
        </p>
      )}

      {armed && (
        <p className="mt-2 font-mono text-[10px] text-[#9aa4af]">
          Only approve once the work is delivered — the payout is final.{" "}
          <button onClick={() => setArmed(false)} className="text-signal hover:underline">
            Not yet
          </button>
        </p>
      )}

      {actions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {actions.map((a) => (
            <button
              key={a.action}
              onClick={() => {
                if (a.action === "approve" && !armed) return setArmed(true);
                setArmed(false);
                onAction(a.action, c);
              }}
              disabled={busy}
              className={cn(
                "rounded-sm px-3 py-1.5 font-mono text-[10px] font-bold transition-opacity disabled:opacity-40",
                a.primary
                  ? "bg-signal text-[#0A0A0A]"
                  : "border border-white/15 text-[#F5F4F0] hover:bg-white/[0.04]",
              )}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
