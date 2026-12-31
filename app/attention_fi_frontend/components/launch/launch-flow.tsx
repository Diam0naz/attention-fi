"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { isMeasured } from "@/components/feed/mindshare-source";
import { Footer } from "@/components/feed/footer";
import { AttentionField } from "@/components/market/attention-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { useField } from "@/lib/use-mindshare-history";
import type { MindshareSource } from "@/lib/mindshare-engine";
import { valueAt, type FieldEntry } from "@/lib/mindshare-history";
import { WalletConnectModal } from "@/components/wallet/wallet-connect-modal";
import { useWallet } from "@/components/wallet/wallet-provider";
import { TxStatus, type TxState } from "@/components/wallet/tx-status";
import { Keypair, PublicKey } from "@solana/web3.js";
import { BN } from "@anchor-lang/core";
import { useProgram, useReadonlyProgram } from "@/lib/solana/use-program";
import { metadataPda } from "@/lib/solana/program";
import { useQueryClient } from "@tanstack/react-query";
import { nftPortfolioKey } from "@/components/nft/use-nft-portfolio";
import { registerToken, syncRegistry } from "@/lib/solana/registry";
import { explorerTx, tokenMetadataUri, verificationMetadataUri } from "@/lib/solana/config";
import { verificationPda } from "@/lib/solana/program";
import { feedEnabledForHandle, launchFromFeed } from "@/lib/solana/mindshare-feed";
import { useHandleMindshare } from "@/components/launch/use-handle-mindshare";
import {
  fetchLaunchQuota,
  formatWait,
  formatWindow,
  type LaunchQuota,
} from "@/lib/solana/launch-quota";
import { verifyMessage } from "@/lib/sas/config";
import { mechanismInScope, type MechanismId } from "@/lib/scope";

type MechId = MechanismId;

const ALL_MECHANISMS: { id: MechId; name: string; desc: string }[] = [
  { id: "bonding", name: "Bonding curve", desc: "The price rises with every buy. At 85 SOL raised it moves to its own pool." },
  { id: "dutch", name: "Dutch auction", desc: "Price starts high and descends until the allocation fills." },
  { id: "conviction", name: "Conviction curve", desc: "Slower rise with a time-lock; early exits forfeit a penalty." },
  { id: "revenue", name: "Revenue share", desc: "The token is a pro-rata claim on the subject's fee stream." },
];

// Only the mechanisms in the current product scope are offered (lib/scope.ts).
const MECHANISMS = ALL_MECHANISMS.filter((m) => mechanismInScope(m.id));

// Mindshare tier → seed market cap (mirrors the program's seed tiers).
const TIERS = [
  { min: 3, tier: "Top 10", seed: "$15,000" },
  { min: 1, tier: "Top 100", seed: "$4,000" },
  { min: 0.4, tier: "Emerging", seed: "$800" },
  { min: 0, tier: "New", seed: "$69" },
];
const tierFor = (m: number) => TIERS.find((t) => m >= t.min) ?? TIERS[TIERS.length - 1];

// UI tier label → on-chain MindshareTier enum arg.
const TIER_ARG: Record<string, object> = {
  "Top 10": { top10: {} },
  "Top 100": { top100: {} },
  Emerging: { emerging: {} },
  New: { newEntrant: {} },
};

// Seed virtual SOL reserves per tier, in lamports (mirrors constants.rs) —
// used to derive a fair per-token starting price for the non-bonding
// mechanisms, the same way the bonding curve's own tier seeding works.
const TIER_SEED_LAMPORTS: Record<string, number> = {
  "Top 10": 100_000_000_000,
  "Top 100": 26_700_000_000,
  Emerging: 5_330_000_000,
  New: 500_000_000,
};
const TOKEN_TOTAL_SUPPLY_WHOLE = 1_000_000_000; // mirrors constants.rs TOKEN_TOTAL_SUPPLY
const pricePerTokenLamports = (tier: string) =>
  Math.max(1, Math.round((TIER_SEED_LAMPORTS[tier] ?? TIER_SEED_LAMPORTS.New!) / TOKEN_TOTAL_SUPPLY_WHOLE));

const DEFAULT_AUCTION_DURATION_S = 24 * 60 * 60;
const DEFAULT_LOCK_PERIOD_S = 7 * 24 * 60 * 60;
const DEFAULT_EARLY_EXIT_PENALTY_BPS = 1_000;

// The launch image is stored only in the browser-local token registry (never
// on-chain), so a self-contained data: URI is fine — it just needs room. Cap
// the source bytes so a pasted/encoded image can't blow the localStorage quota.
const IMAGE_MAX_CHARS = 500_000; // ~375 KB once base64-decoded
const IMAGE_MAX_FILE_BYTES = 360_000; // keeps the encoded data URI under the cap

// When X OAuth is configured, verification requires proving X-handle ownership
// (redirect flow) before the wallet signature. Off → dev sign-only flow.
const X_OAUTH_ENABLED = process.env.NEXT_PUBLIC_X_OAUTH_ENABLED === "true";
// The launch draft is stashed here across the full-page X redirect, which
// would otherwise reset this component's state to step 0.
const LAUNCH_DRAFT_KEY = "af.launch.draft";

/** Read a picked image file into a data: URI, rejecting oversized files rather
 *  than truncating (a sliced data URI is a corrupt image). */
function readImageFile(
  file: File,
  onDone: (dataUrl: string) => void,
  onErr: (message: string) => void,
): void {
  if (!file.type.startsWith("image/")) return onErr("That file isn't an image.");
  if (file.size > IMAGE_MAX_FILE_BYTES) {
    return onErr(`Image is too large (${Math.round(file.size / 1024)} KB). Pick one under ~350 KB.`);
  }
  const reader = new FileReader();
  reader.onload = () => onDone(typeof reader.result === "string" ? reader.result : "");
  reader.onerror = () => onErr("Couldn't read that image.");
  reader.readAsDataURL(file);
}

const STEPS = ["Account", "Prove it’s yours", "Opening price", "Launch"];

export function LaunchFlow() {
  const { connected, address, getSigner } = useWallet();
  const program = useProgram();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(0); // 0..3
  const [mech, setMech] = useState<MechId>("bonding");
  const [handle, setHandle] = useState("");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [image, setImage] = useState("");
  const [imageErr, setImageErr] = useState<string | null>(null);
  const [walletOpen, setWalletOpen] = useState(false);
  // Wallet is connected (1); start on "awaiting signature" (2) so the SIGN button shows.
  const [verifyStep, setVerifyStep] = useState<2 | 3>(2);
  const [verifying, setVerifying] = useState(false);
  const [verifyErr, setVerifyErr] = useState<string | null>(null);
  // The handle this wallet is already verified as, if any. Verification is a
  // one-time, wallet-level credential (the Verification PDA is `init`, one per
  // wallet), so once it exists every future launch skips the verify step.
  const [verifiedHandle, setVerifiedHandle] = useState<string | null>(null);
  // The X handle proven via OAuth this session (before the on-chain credential
  // exists). Required to sign when X_OAUTH_ENABLED.
  const [xVerified, setXVerified] = useState<string | null>(null);
  const [xError, setXError] = useState<string | null>(null);

  // Returning from the X redirect: /launch?x=<handle> or ?x_error=<reason>.
  // Restore the pre-redirect draft and resume at the verify step.
  //
  // The set-state-in-effect rule is suppressed here rather than worked around,
  // because every way around it is worse. /launch is prerendered, so reading
  // sessionStorage from a useState initialiser would produce markup that
  // disagrees with the server's and trigger a hydration mismatch — on the one
  // path where the user is mid-OAuth and least able to afford a glitch.
  // Deferring the writes behind an await would satisfy the linter while
  // changing nothing about the cascading render it exists to prevent.
  //
  // This is also the case the rule explicitly carves out: reading state back
  // from an external system (sessionStorage and the URL) once on mount, which
  // is what effects are for. It runs only when ?x= or ?x_error= is present.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const x = sp.get("x");
    const xErr = sp.get("x_error");
    if (!x && !xErr) return;
    try {
      const raw = sessionStorage.getItem(LAUNCH_DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw) as Partial<{ mech: MechId; name: string; symbol: string; image: string }>;
        if (d.mech) setMech(d.mech);
        if (typeof d.name === "string") setName(d.name);
        if (typeof d.symbol === "string") setSymbol(d.symbol);
        if (typeof d.image === "string") setImage(d.image);
      }
    } catch {
      // ignore a malformed draft
    }
    if (x) {
      setXVerified(x);
      setHandle(x);
      setStep(1);
    } else if (xErr) {
      setXError(
        xErr === "denied"
          ? "X authorization was cancelled."
          : "X didn't confirm it. Try again.",
      );
      setStep(1);
    }
    window.history.replaceState({}, "", "/launch");
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!address || !program) return;
    let cancelled = false;
    (async () => {
      try {
        const pda = verificationPda(new PublicKey(address));
        const record = await program.account.verification.fetchNullable(pda);
        if (cancelled) return;
        if (record) {
          setVerifiedHandle(record.handle);
          // The Verification PDA is init — one per wallet, permanently bound to
          // the handle it was created with. Force the handle state to match so
          // every downstream step (mindshare lookup, token name, registry, launch)
          // all refer to the same handle the credential is actually for.
          // Without this, a user who types a different handle in step 1 would
          // see their typed handle used for the token while the on-chain
          // credential (and creator fees) stay bound to the old one.
          setHandle(record.handle);
          setVerifyStep(3); // already verified — skip the sign step
        } else {
          setVerifiedHandle(null);
          setVerifyStep(2);
        }
      } catch {
        // RPC hiccup — leave the sign step available rather than blocking.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address, program]);
  const [tx, setTx] = useState<TxState | null>(null);
  const [txSig, setTxSig] = useState<string | null>(null);
  const [txErr, setTxErr] = useState<string | null>(null);

  // Priced from the trailing 24h average, not the spot reading: a launch can be
  // timed against a spike, which is the same reason the on-chain oracle reads
  // the average. Until the lookup answers, the tier stays at the floor — a
  // failed read must not be able to hand someone a Top 10 seed, since off the
  // oracle path this tier *is* what the program is told.
  const { data: ms, isFetching: msLoading } = useHandleMindshare(handle);

  // What the rate limit will say before it says it.
  //
  // The program refuses a fourth launch with `LaunchRateLimited` and nothing
  // else — no indication of when it lifts. `seconds_until_next` exists on-chain
  // precisely so a client can answer that, and nothing was calling it, so a
  // creator who hit the cap mid-launch got a bare error at the worst moment.
  //
  // Re-read on a timer as well as after a launch: the limit is a trailing
  // window, so it lifts on its own with no transaction to notice.
  const readProgram = useReadonlyProgram();
  // Stored against the wallet it was read for, and matched during render.
  // Switching wallets then shows nothing rather than briefly showing the
  // previous wallet's allowance as if it were yours — the same shape
  // use-holdings uses, and the reason it uses it.
  const [quotaFor, setQuotaFor] = useState<{ owner: string; quota: LaunchQuota } | null>(null);
  const quota = quotaFor?.owner === address ? quotaFor.quota : null;
  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    const read = async () => {
      const q = await fetchLaunchQuota(readProgram, new PublicKey(address)).catch(() => null);
      if (!cancelled && q) setQuotaFor({ owner: address, quota: q });
    };
    void read();
    const id = setInterval(read, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [address, readProgram, txSig]);
  const mindshare = ms?.mindshare24h ?? null;
  const t = tierFor(mindshare ?? 0);
  const mechName = MECHANISMS.find((m) => m.id === mech)!.name;
  // Bonding launches seed their tier from the on-chain Switchboard mindshare
  // feed when one is configured for this handle — a decentralized oracle,
  // not a keeper arg. Falls back to the keeper tier when no feed is found.
  const feedActive = mech === "bonding" && feedEnabledForHandle(handle);
  // Without an oracle feed the program only offers the flat start (it refuses
  // a caller-chosen seeded tier), so that is the seed shown and launched.
  const flatOnly = mech === "bonding" && !feedActive;
  const shown = flatOnly ? TIERS[TIERS.length - 1]! : t;
  // Symbol defaults to the token name (or handle) if the creator leaves it blank.
  const ticker = (symbol || name || handle).replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase();
  const canContinue = step !== 0 || (handle.trim().length > 0 && name.trim().length > 0);

  function next() {
    if (step === 1 && verifyStep < 3) return; // must finish verify
    setStep((s) => Math.min(3, s + 1));
  }

  async function launch() {
    if (!program || !address) {
      return setWalletOpen(true);
    }
    // The picker only offers in-scope mechanisms; this stops anything else from
    // being sent even if the state got there another way.
    if (!mechanismInScope(mech)) {
      setTxErr("This launch mechanism isn't available in this version.");
      setTx(null);
      return;
    }
    setTxErr(null);
    setTx("pending");
    try {
      const mint = Keypair.generate();
      const creator = new PublicKey(address);
      const tierArg = TIER_ARG[t.tier] as never;
      const price = pricePerTokenLamports(t.tier);
      // Written to the token's Metaplex metadata, so a wallet or explorer that
      // has never heard of AttentionFi still shows a name rather than an
      // address. The program bounds these at 32/10/200 characters.
      //
      // `uri` points at our own metadata route rather than a hosted file. The
      // launch image is a data: URI — far past the on-chain limit and the wrong
      // kind of thing, since Metaplex wants a URL to a JSON document — and this
      // metadata is written immutable, so a URL that resolves at read time is
      // the only version of this that stays correctable. The route derives
      // everything from the mint, which is why it can be built before the token
      // or its registry row exists.
      const metadataArg = {
        name: name.slice(0, 32),
        symbol: ticker.slice(0, 10),
        uri: tokenMetadataUri(mint.publicKey.toBase58()),
      };
      const metadata = metadataPda(mint.publicKey);
      let sig: string;
      if (mech === "bonding") {
        // launchFromFeed picks the best path automatically:
        //  - oracle path if a Switchboard feed is configured for this handle
        //  - keeper-tier path (launchToken) otherwise, or on any oracle failure
        // Both paths produce the same on-chain result; the oracle path just
        // derives the tier trustlessly on-chain rather than from this argument.
        const result = await launchFromFeed(program, mint, metadataArg, tierArg, handle);
        sig = result.sig;
      } else if (mech === "dutch") {
        sig = await program.methods
          .startAuction(
            tierArg,
            new BN(price * 3),
            new BN(price),
            new BN(DEFAULT_AUCTION_DURATION_S),
            metadataArg,
          )
          .accounts({ creator, mint: mint.publicKey, metadata })
          .signers([mint])
          .rpc();
      } else if (mech === "conviction") {
        sig = await program.methods
          .launchConviction(
            tierArg,
            new BN(DEFAULT_LOCK_PERIOD_S),
            DEFAULT_EARLY_EXIT_PENALTY_BPS,
            metadataArg,
          )
          .accounts({ creator, mint: mint.publicKey, metadata })
          .signers([mint])
          .rpc();
      } else {
        sig = await program.methods
          .launchRevenue(tierArg, new BN(price), metadataArg)
          .accounts({ creator, mint: mint.publicKey, metadata })
          .signers([mint])
          .rpc();
      }
      registerToken(
        handle,
        mint.publicKey.toBase58(),
        { name, symbol: ticker, image: image || undefined },
        { creator: address, mechanism: mech },
      );
      // registerToken writes through to the server registry; re-pull it so the
      // new token is searchable from this session without waiting for the
      // periodic refresh.
      void syncRegistry(true);
      setTxSig(sig);
      setTx("confirmed");
    } catch (e) {
      setTxErr(e instanceof Error ? e.message : "Launch failed");
      setTx("failed");
    }
  }

  // Kick off X OAuth: stash the draft (the redirect resets this component),
  // then hand off to the server flow which returns to /launch?x=<handle>.
  function verifyWithX() {
    if (!address) return setWalletOpen(true);
    setXError(null);
    try {
      sessionStorage.setItem(LAUNCH_DRAFT_KEY, JSON.stringify({ mech, name, symbol, image }));
    } catch {
      // sessionStorage unavailable — proceed anyway, the user just re-enters
    }
    window.location.href = `/api/verify/x/start?wallet=${encodeURIComponent(address)}`;
  }

  // Wallet signs the exact copy VerifyHandleFlow shows; the server verifies
  // that signature, then issues a real SAS attestation (see /api/verify).
  // That attestation is what verifyHandle checks on-chain before minting the
  // soulbound credential NFT — no step here is mocked.
  async function signAndVerify() {
    if (!program || !address) {
      return setWalletOpen(true);
    }
    const signer = getSigner();
    if (!signer?.signMessage) {
      setVerifyErr("This wallet doesn't support message signing.");
      return;
    }
    setVerifying(true);
    setVerifyErr(null);
    try {
      const messageBytes = new TextEncoder().encode(verifyMessage(handle, address));
      const signed = await signer.signMessage(messageBytes);
      const signatureBytes = signed instanceof Uint8Array ? signed : signed.signature;
      const signatureB64 = Buffer.from(signatureBytes).toString("base64");

      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handle, wallet: address, signature: signatureB64 }),
      });
      const json: { attestation?: string; error?: string; needsX?: boolean } = await res.json();
      if (res.status === 403 && json.needsX) {
        // The X proof expired (10-min window) — send them back through OAuth.
        setXVerified(null);
        throw new Error("Your X sign-in expired. Sign in with X again.");
      }
      if (!res.ok || !json.attestation) throw new Error(json.error ?? "verification failed");

      const subject = new PublicKey(address);
      const asset = Keypair.generate();
      await program.methods
        // Points at our own metadata route rather than a static file, so the
        // badge's artwork can be restyled later by updating a row instead of
        // rewriting an on-chain uri nobody but the update authority can touch.
        .verifyHandle(handle, verificationMetadataUri(subject.toBase58()))
        .accounts({
          payer: subject,
          subject,
          attestation: new PublicKey(json.attestation),
          asset: asset.publicKey,
        })
        .signers([asset])
        .rpc();
      setVerifiedHandle(handle);
      // The badge exists now — the NFT screens and the bell shouldn't wait for
      // their own polls to notice.
      void queryClient.invalidateQueries({ queryKey: nftPortfolioKey(address) });
      setVerifyStep(3);
    } catch (e) {
      setVerifyErr(e instanceof Error ? e.message : "Verification failed");
    } finally {
      setVerifying(false);
    }
  }

  const { field } = useField(10);
  // Where this account would sit among the others. Only placed when its share
  // comes from the same kind of source as the field's, since a simulated share
  // next to measured ones would mean nothing.
  const slot = useMemo(() => {
    if (!field) return null;
    const h = handle.trim();
    const known = field.entries.some((e) => e.handle === h);
    const comparable = ms && isMeasured(ms.source as MindshareSource) === field.measured;
    let entries: FieldEntry[] = field.entries;
    if (h && !known && comparable) {
      const mine: FieldEntry = { handle: h, vertical: "", values: field.times.map(() => ms.mindshare) };
      const last = (e: FieldEntry) => valueAt(e.values, e.values.length - 1);
      entries = [...field.entries.filter((e) => !e.others), mine].sort((a, b) => last(b) - last(a));
      entries.push(...field.entries.filter((e) => e.others));
    }
    return { entries, placed: known || entries !== field.entries };
  }, [field, handle, ms]);

  const summary = [`@${handle}`, verifiedHandle ? `Verified as @${verifiedHandle}` : "", shown.seed, ""];

  return (
    <div>
      <main className="px-4 pt-4 pb-12 lg:px-6.5 lg:pt-6.5">
        <h1 className="text-[clamp(32px,3.6vw,46px)] font-semibold">Launch a token</h1>

        <div className="mt-6 grid items-start gap-x-14 gap-y-10 xl:grid-cols-[minmax(0,460px)_minmax(0,1fr)]">
          <ol>
            {STEPS.map((title, i) => {
              const done = i < step;
              const current = i === step;
              return (
                <li key={title} aria-current={current ? "step" : undefined} className="border-t border-raised py-4">
                  <h2
                    className={cn(
                      "flex flex-wrap items-baseline justify-between gap-x-4 text-[24px] font-semibold",
                      !done && !current && "text-[#8a8a86]",
                    )}
                  >
                    {title}
                    {done && tx !== "confirmed" && (
                      <span className="text-[16px] font-normal tracking-normal text-dim font-stretch-normal">
                        {summary[i]}{" "}
                        <button
                          type="button"
                          onClick={() => setStep(i)}
                          className="underline decoration-line underline-offset-4 hover:text-ink"
                        >
                          {i === 1 ? "See" : "Change"}
                        </button>
                      </span>
                    )}
                  </h2>
                  {current && <div className="grid gap-4 pt-4 pb-2.5">{renderStep()}</div>}
                </li>
              );
            })}
          </ol>

          <aside className="xl:sticky xl:top-6.5">
            {slot ? (
              <AttentionField
                entries={slot.entries}
                times={field!.times}
                position={field!.times.length - 1}
                focus={handle.trim() || null}
                linked={false}
                split={0.4}
                digits={field!.whole ? 1 : 2}
                className="h-[clamp(380px,62vh,640px)]"
              />
            ) : (
              <div className="h-[clamp(380px,62vh,640px)] bg-surface" />
            )}
            <p className="mt-3 max-w-[60ch] text-[14px] text-dim">
              {!handle.trim()
                ? "Type an account and its place shows up here."
                : slot?.placed
                  ? `@${handle} has ${(mindshare ?? ms?.mindshare ?? 0).toFixed(2)}% of attention, averaged over the last 24 hours.`
                  : msLoading
                    ? `Reading @${handle}…`
                    : `@${handle} isn’t among the accounts measured from live posts, so it can’t be placed next to them yet.`}
              {field && !field.measured && " These numbers are simulated."}
            </p>
          </aside>
        </div>
      </main>
      <Footer />
      <WalletConnectModal open={walletOpen} onClose={() => setWalletOpen(false)} />
    </div>
  );

  function renderStep() {
    if (step === 0) {
      return (
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (canContinue) next();
          }}
        >
          {/* With one mechanism in scope there is nothing to choose. */}
          {MECHANISMS.length > 1 && (
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-[15px] text-dim">How it’s sold</legend>
              {MECHANISMS.map((m) => (
                <label key={m.id} className="flex cursor-pointer items-start gap-3 bg-surface p-4 has-checked:bg-raised">
                  <input
                    type="radio"
                    name="mechanism"
                    checked={mech === m.id}
                    onChange={() => setMech(m.id)}
                    className="mt-1.5 accent-signal"
                  />
                  <span>
                    <b className="font-semibold">{m.name}</b>
                    <span className="block text-[14px] text-dim">{m.desc}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <label className="grid gap-1.5 text-[15px] text-dim">
            X account
            <span className="flex items-center rounded-sm bg-surface px-3.5 text-[16px]">
              @
              <input
                value={handle}
                // X handles are case-insensitive and ≤15 chars: normalize to
                // lowercase so the attestation, registry, and PDA all agree.
                onChange={(e) => setHandle(e.target.value.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase().slice(0, 15))}
                placeholder="handle"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="min-h-[46px] w-full bg-transparent pl-1 text-ink outline-none placeholder:text-[#8f8f8b]"
              />
            </span>
          </label>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_130px]">
            <label className="grid gap-1.5 text-[15px] text-dim">
              Token name
              <input
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, 32))}
                placeholder="Token name"
                autoComplete="off"
                className={FIELD}
              />
            </label>
            <label className="grid gap-1.5 text-[15px] text-dim">
              Symbol
              <input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6))}
                placeholder={ticker || "Symbol"}
                autoComplete="off"
                className={FIELD}
              />
            </label>
          </div>
          <div className="grid gap-1.5 text-[15px] text-dim">
            <label htmlFor="launch-image">Image, optional</label>
            <div className="flex gap-2">
              <input
                id="launch-image"
                // An uploaded file is held as a data URI, which nobody needs to
                // read back as text.
                value={image.startsWith("data:") ? "" : image}
                onChange={(e) => {
                  const v = e.target.value.trim();
                  if (v.length > IMAGE_MAX_CHARS) return setImageErr("That image is too large. Upload a smaller file instead.");
                  setImageErr(null);
                  setImage(v);
                }}
                placeholder={image.startsWith("data:") ? "Uploaded" : "Paste a link"}
                autoComplete="off"
                className={cn(FIELD, "min-w-0 flex-1")}
              />
              <label className={cn(buttonVariants(), "cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-signal")}>
                Upload
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      setImageErr(null);
                      readImageFile(file, setImage, setImageErr);
                    }
                    e.target.value = ""; // allow re-picking the same file
                  }}
                />
              </label>
            </div>
            {imageErr && <p className="text-[14px] text-noise">{imageErr}</p>}
            {image && !imageErr && (
              <div className="mt-1 flex items-center gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image}
                  alt="The token's image"
                  onError={() => setImageErr("That image didn't load. Check the link.")}
                  className="size-18 rounded-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => setImage("")}
                  className="text-[14px] underline decoration-line underline-offset-4 hover:text-ink"
                >
                  Remove it
                </button>
              </div>
            )}
          </div>
          <Button type="submit" variant="go" disabled={!canContinue} className="justify-self-start">
            Continue
          </Button>
        </form>
      );
    }

    if (step === 1) {
      if (!connected) {
        return (
          <>
            <p>The wallet you connect gets tied to @{handle || "your account"}, and creator fees go to it.</p>
            <Button variant="go" className="justify-self-start" onClick={() => setWalletOpen(true)}>
              Connect wallet
            </Button>
          </>
        );
      }
      if (verifiedHandle) {
        return (
          <>
            <p>
              This wallet is tied to <b className="font-semibold">@{verifiedHandle}</b> for good, so the token launches
              under that account. To launch as someone else, connect a different wallet.
            </p>
            <Button variant="go" className="justify-self-start" onClick={next}>
              Continue
            </Button>
          </>
        );
      }
      if (X_OAUTH_ENABLED && !xVerified) {
        return (
          <>
            <p>
              Sign in with X to show that you control @{handle || "your account"}, then sign with your wallet. Only the
              real owner can launch its token and claim the creator fees.
            </p>
            <Button variant="light" className="justify-self-start" onClick={verifyWithX}>
              Sign in with X
            </Button>
            {xError && <p className="text-noise">{xError}</p>}
          </>
        );
      }
      return (
        <>
          {xVerified && <p>X confirmed you’re @{xVerified}. Now sign with your wallet.</p>}
          <p>Your wallet will show this message to sign. It ties the wallet to that account for good:</p>
          <blockquote className="bg-surface px-4 py-3 text-[15px] [overflow-wrap:anywhere] whitespace-pre-wrap text-soft">
            {verifyMessage(handle, address ?? "")}
          </blockquote>
          <Button
            variant="go"
            className="justify-self-start"
            onClick={() => void signAndVerify()}
            disabled={verifying || verifyStep === 3}
          >
            {verifying ? "Checking…" : "Sign and verify"}
          </Button>
          {verifyErr && <p className="text-noise">{verifyErr}</p>}
        </>
      );
    }

    if (step === 2) {
      return (
        <>
          <p>
            {mindshare === null ? (
              msLoading ? (
                <>Reading @{handle}…</>
              ) : (
                <>
                  @{handle}’s share couldn’t be read, so this opens at the lowest tier. If you expect a higher one, wait
                  and try again before you launch.
                </>
              )
            ) : (
              <>
                @{handle} averaged {mindshare.toFixed(2)}% of attention over the last 24 hours, which is the {t.tier}{" "}
                tier.{" "}
                {flatOnly
                  ? "This account has no oracle feed yet, so it opens flat, at the lowest price. An opening price set by its share needs the oracle."
                  : "It opens at that tier’s price instead of at zero."}
              </>
            )}
          </p>
          {mindshare !== null && ms && ms.coverage24h < 0.5 && (
            <p className="text-[14px] text-dim">
              Only {Math.round(ms.coverage24h * 100)}% of the last 24 hours has been recorded, so this average can still
              move once a full day is in.
            </p>
          )}
          <div className="grid gap-1.5">
            {TIERS.map((tier) => {
              const mine = tier.tier === shown.tier;
              return (
                <div
                  key={tier.tier}
                  className={cn(
                    "grid grid-cols-[96px_minmax(0,1fr)_72px] items-center gap-3 text-[15px]",
                    mine && "font-semibold",
                  )}
                >
                  <span>{tier.tier}</span>
                  <span
                    className={cn("block h-6.5", mine ? "bg-signal" : "bg-line")}
                    style={{ width: `${Math.max(1.2, TIER_SEED_LAMPORTS[tier.tier]! / 1e9)}%` }}
                  />
                  <span className="text-right">{tier.seed}</span>
                </div>
              );
            })}
          </div>
          {feedActive && <p className="text-[14px] text-dim">The program reads the tier from the oracle itself when you launch.</p>}
          <Button variant="go" className="justify-self-start" onClick={next}>
            Open at {shown.seed}
          </Button>
        </>
      );
    }

    return (
      <>
        <dl className="grid gap-2 text-[15px]">
          {[
            ["Token", name || handle],
            ["Symbol", ticker],
            ["Account", `@${handle}`],
            ...(MECHANISMS.length > 1 ? [["Sold by", mechName]] : []),
            ["Opens at", `${shown.seed} market cap`],
            ["Supply", "1,000,000,000"],
            ["Graduates at", "85 SOL raised"],
            ["Your cut", "Half of the 1% fee on each trade"],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="text-dim">{k}</dt>
              <dd className="text-right [overflow-wrap:anywhere]">{v}</dd>
            </div>
          ))}
        </dl>
        {mech === "bonding" && !feedActive && t.tier !== "New" && (
          <Notice title="Opens at the lowest price">
            @{handle} has no oracle feed yet, so its {t.tier} share doesn’t count towards the opening price.
          </Notice>
        )}

        {tx ? (
          <>
            <TxStatus
              onDismiss={tx === "confirmed" ? undefined : () => setTx(null)}
              state={tx}
              title={tx === "pending" ? "Launching…" : tx === "failed" ? "It didn’t launch" : `${name || ticker} is live`}
              detail={
                tx === "failed" && txErr
                  ? txErr.slice(0, 140)
                  : tx === "pending"
                    ? "Approve it in your wallet if it asks."
                    : "Anyone can trade it now."
              }
              signature={txSig ? `${txSig.slice(0, 4)}…${txSig.slice(-4)}` : undefined}
              explorerUrl={txSig ? explorerTx(txSig) : undefined}
              onRetry={tx === "failed" ? launch : undefined}
            />
            {tx === "confirmed" && (
              <Link href={`/token/${handle}`} className={cn(buttonVariants({ variant: "go" }), "justify-self-start")}>
                See your token
              </Link>
            )}
          </>
        ) : (
          <div>
            <Button variant="go" size="lg" onClick={() => void launch()} disabled={quota?.remaining === 0} className="w-full">
              {quota?.remaining === 0 ? "Launch limit reached" : `Launch ${name || ticker}`}
            </Button>
            {quota && (
              <p className={cn("mt-2.5 text-[14px]", quota.remaining === 0 ? "text-noise" : "text-dim")}>
                {quota.remaining === 0
                  ? `A wallet can launch ${quota.max} tokens per ${formatWindow(quota.windowSecs)}. You can launch again in ${formatWait(quota.secondsUntilNext)}.`
                  : `${quota.remaining} of ${quota.max} launches left this ${formatWindow(quota.windowSecs)}.`}
              </p>
            )}
          </div>
        )}
      </>
    );
  }
}

const FIELD =
  "min-h-[46px] w-full rounded-sm bg-surface px-3.5 text-[16px] text-ink outline-none placeholder:text-[#8f8f8b] focus-visible:outline-2 focus-visible:outline-signal";
