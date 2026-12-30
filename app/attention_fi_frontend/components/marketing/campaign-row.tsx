"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { canRefund, type CampaignStatus, type CampaignView } from "@/lib/solana/marketing";

export const LAMPORTS_PER_SOL = 1_000_000_000;

export const sol = (lamports: bigint, dp = 4) => (Number(lamports) / LAMPORTS_PER_SOL).toFixed(dp);

/** A SOL amount without trailing zeros, for setting large. */
export const trim = (lamports: bigint) => String(Number(sol(lamports)));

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
  if (s <= 0) return "the deadline has passed";
  const d = Math.floor(s / 86_400);
  if (d > 0) return `${d} day${d === 1 ? "" : "s"} left`;
  const h = Math.floor(s / 3_600);
  const m = Math.floor(s / 60);
  return h > 0 ? `${h} hour${h === 1 ? "" : "s"} left` : `${m} minutes left`;
}

const STATUS: Record<CampaignStatus, string> = {
  open: "Open",
  accepted: "In progress",
  paid: "Paid",
  refunded: "Refunded",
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

  const actions: { action: CampaignAction; label: string; primary?: boolean }[] = [];
  if (c.status === "open" && !expired && viewer && !isStartup && viewerVerified) {
    actions.push({ action: "accept", label: "Take it", primary: true });
  }
  if (c.status === "accepted" && isStartup) {
    actions.push({
      action: "approve",
      label: armed ? `Yes, pay ${trim(c.budget)} SOL` : "Approve payout",
      primary: true,
    });
  }
  if (c.status === "open" && isStartup && !expired) {
    actions.push({ action: "cancel", label: "Cancel" });
  } else if (viewer && canRefund(c, nowS, isStartup)) {
    actions.push({ action: "refund", label: "Refund to treasury" });
  }

  const long = (brief?.length ?? 0) > 280;
  const meta = [
    `Campaign ${c.id.toString()}`,
    c.status !== "open" && STATUS[c.status].toLowerCase(),
    (c.status === "open" || c.status === "accepted") && timeLeft(c.deadline, nowS),
    c.creator && (isCreator ? "taken by you" : `taken by ${short(c.creator)}`),
    isStartup && "funded by you",
  ].filter(Boolean);

  return (
    <article className="grid gap-x-8 gap-y-3 border-t border-raised py-6 sm:grid-cols-[150px_minmax(0,1fr)_auto]">
      <b className="text-[44px] leading-none font-semibold tracking-[-0.035em]">
        {trim(c.budget)}
        <span className="text-[16px] font-normal tracking-normal text-dim"> SOL</span>
      </b>

      <div className="max-w-[64ch] min-w-0">
        {brief ? (
          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">
            {long && !expanded ? `${brief.slice(0, 280).trimEnd()}…` : brief}
            {long && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="ml-1.5 underline decoration-line underline-offset-4 hover:decoration-signal"
              >
                {expanded ? "Show less" : "Read all"}
              </button>
            )}
          </p>
        ) : (
          <p className="text-dim">
            The brief’s text isn’t available here. Its fingerprint on Solana starts with {c.briefHash.slice(0, 12)}.
          </p>
        )}
        <p className="mt-2 text-[14px] text-dim">
          {tokenLabel && (
            <>
              <Link href={tokenLabel.href} className="text-ink underline decoration-line underline-offset-4 hover:decoration-signal">
                {tokenLabel.handle}
              </Link>
              ,{" "}
            </>
          )}
          {meta.join(", ")}
        </p>
        {c.status === "open" && !expired && viewer && !isStartup && !viewerVerified && (
          <p className="mt-2 text-[14px] text-dim">
            Taking it needs a verified X account.{" "}
            <Link href="/launch" className="text-ink underline decoration-line underline-offset-4 hover:decoration-signal">
              Verify yours
            </Link>
          </p>
        )}
        {armed && (
          <p className="mt-2 text-[14px]">
            Approve only once the work is delivered. The payout is final.{" "}
            <button
              type="button"
              onClick={() => setArmed(false)}
              className="underline decoration-line underline-offset-4 hover:decoration-signal"
            >
              Not yet
            </button>
          </p>
        )}
      </div>

      {actions.length > 0 && (
        <div className="flex flex-wrap content-start gap-2 sm:justify-end">
          {actions.map((a) => (
            <Button
              key={a.action}
              size="sm"
              variant={a.primary ? "go" : "quiet"}
              disabled={busy}
              onClick={() => {
                if (a.action === "approve" && !armed) return setArmed(true);
                setArmed(false);
                onAction(a.action, c);
              }}
            >
              {a.label}
            </Button>
          ))}
        </div>
      )}
    </article>
  );
}
