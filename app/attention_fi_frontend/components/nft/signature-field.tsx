"use client";

import { useState } from "react";
import { Loader2, Lock, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { CUSTOM_SKIN, customSkinRemaining, normalizeCustomUri, SKINS } from "@/lib/nft-skins";

/**
 * The Signature skin: your own artwork, in place of a generated card.
 *
 * Presented apart from the swatch row because it behaves differently — no
 * palette, an input rather than a click, and it can't be bought. It unlocks
 * only by owning every other skin, so the locked state deliberately shows the
 * progress rather than a price.
 */
export function SignatureField({
  owned,
  active,
  currentUri,
  busy,
  onApply,
}: {
  owned: string[];
  /** Whether Signature is the skin currently worn. */
  active: boolean;
  currentUri: string | null;
  busy: boolean;
  onApply: (uri: string) => void;
}) {
  const [uri, setUri] = useState(currentUri ?? "");
  const remaining = customSkinRemaining(owned);
  const unlocked = remaining === 0;
  const valid = normalizeCustomUri(uri) !== null;

  return (
    <div
      className={cn(
        "mt-2.5 rounded-sm border p-3 transition-colors",
        active
          ? "border-signal/50 bg-signal/[0.06]"
          : unlocked
            ? "border-line"
            : "border-line bg-raised",
      )}
    >
      <div className="flex items-center gap-2">
        {unlocked ? (
          <Sparkles className={cn("h-3.5 w-3.5 shrink-0", active ? "text-signal" : "text-soft")} />
        ) : (
          <Lock className="h-3.5 w-3.5 shrink-0 text-dim" />
        )}
        <span
          className={cn(
            "text-[14px] font-semibold",
            unlocked ? (active ? "text-signal" : "text-ink") : "text-dim",
          )}
        >
          {CUSTOM_SKIN.name}
        </span>
        {active && <span className="text-[13px] text-signal">Wearing</span>}
        {!unlocked && (
          <span className="ml-auto text-[13px] text-dim">
            {remaining} of {SKINS.length} to go
          </span>
        )}
      </div>

      {unlocked ? (
        <>
          <div className="mt-2 flex gap-1.5">
            <input
              value={uri}
              onChange={(e) => setUri(e.target.value)}
              placeholder="https://…/art.png"
              className="min-w-0 flex-1 rounded-sm border border-line bg-matte px-2.5 py-1.5 text-[14px] outline-none placeholder:text-dim focus:border-signal/50"
            />
            <button
              type="button"
              onClick={() => onApply(uri)}
              disabled={busy || !valid}
              className="shrink-0 rounded-full bg-signal px-3 py-1.5 text-[13px] font-semibold text-matte disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : active ? "Update" : "Apply"}
            </button>
          </div>
          {uri.trim() !== "" && !valid && (
            <p className="mt-1.5 text-[13px] text-noise">
              Needs an https URL, 200 characters or fewer.
            </p>
          )}
          <p className="mt-1.5 text-[13px] leading-relaxed text-dim">
            Wallets and explorers load this directly, so it has to stay reachable — and it
            replaces the generated card everywhere, not just here.
          </p>
        </>
      ) : (
        <p className="mt-1.5 text-[13px] leading-relaxed text-dim">
          {CUSTOM_SKIN.blurb} Can&apos;t be bought — collect the rest and it&apos;s yours.
        </p>
      )}
    </div>
  );
}
