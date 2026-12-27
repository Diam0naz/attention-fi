import { BN, type Program } from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import type { AttentionFi } from "@/lib/idl/attention_fi";
import { PROGRAM_ID } from "./config";
import { curvePda, verificationPda } from "./program";

/**
 * Client side of the marketing treasury and campaign escrow
 * (programs/attention_fi/src/marketing.rs and the six instructions around it).
 *
 * The loop: a startup opens a treasury for its token (one-way — creator fees
 * stop going to a wallet), anyone sweeps accrued fees into it, the startup
 * funds campaigns out of it, a verified creator takes one, and the startup
 * approves the payout. A campaign nobody finishes refunds to the treasury,
 * never to a wallet.
 */

const enc = new TextEncoder();

/** Mirrors `MAX_CAMPAIGN_SECS` in marketing.rs. */
export const MAX_CAMPAIGN_DAYS = 90;

export const marketingTreasuryPda = (mint: PublicKey): PublicKey =>
  PublicKey.findProgramAddressSync([enc.encode("mktreasury"), mint.toBytes()], PROGRAM_ID)[0];

export const campaignPda = (mint: PublicKey, id: bigint): PublicKey => {
  const le = new Uint8Array(8);
  new DataView(le.buffer).setBigUint64(0, id, true);
  return PublicKey.findProgramAddressSync(
    [enc.encode("campaign"), mint.toBytes(), le],
    PROGRAM_ID,
  )[0];
};

export type CampaignStatus = "open" | "accepted" | "paid" | "refunded";

export interface TreasuryView {
  address: string;
  mint: string;
  startup: string;
  /** Lamports free to commit to a new campaign (balance minus rent). */
  available: bigint;
  totalReceived: bigint;
  totalPaid: bigint;
  campaignCount: bigint;
}

export interface CampaignView {
  address: string;
  mint: string;
  id: bigint;
  startup: string;
  /** Null while open. */
  creator: string | null;
  budget: bigint;
  briefHash: string;
  /** Unix seconds. */
  deadline: number;
  createdAt: number;
  status: CampaignStatus;
}

export interface MarketingState {
  treasury: TreasuryView | null;
  /** Creator fees sitting on the curve, waiting to be swept. */
  sweepable: bigint;
  /** Newest first. */
  campaigns: CampaignView[];
}

// Byte offset of `Campaign.state`: discriminator, then mint, treasury, id,
// startup, creator, budget, brief_hash, deadline, created_at.
const CAMPAIGN_STATE_OFFSET = 8 + 32 + 32 + 8 + 32 + 32 + 8 + 32 + 8 + 8;
// `Campaign.mint` and `MarketingTreasury.mint` both follow the discriminator.
const MINT_OFFSET = 8;

const toHex = (bytes: number[] | Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const big = (v: { toString(): string }) => BigInt(v.toString());

type RawCampaign = Awaited<ReturnType<Program<AttentionFi>["account"]["campaign"]["fetch"]>>;

function statusOf(state: RawCampaign["state"]): CampaignStatus {
  if ("open" in state) return "open";
  if ("accepted" in state) return "accepted";
  if ("paid" in state) return "paid";
  return "refunded";
}

function toCampaign(address: PublicKey, raw: RawCampaign): CampaignView {
  return {
    address: address.toBase58(),
    mint: raw.mint.toBase58(),
    id: big(raw.id),
    startup: raw.startup.toBase58(),
    creator: raw.creator.equals(PublicKey.default) ? null : raw.creator.toBase58(),
    budget: big(raw.budget),
    briefHash: toHex(raw.briefHash),
    deadline: Number(raw.deadline.toString()),
    createdAt: Number(raw.createdAt.toString()),
    status: statusOf(raw.state),
  };
}

const newestFirst = (a: CampaignView, b: CampaignView) =>
  b.createdAt - a.createdAt || (b.id > a.id ? 1 : -1);

/** A token's treasury (if opened), its sweepable fees and its campaigns. */
export async function fetchMarketing(
  program: Program<AttentionFi>,
  mint: PublicKey,
): Promise<MarketingState> {
  const conn = program.provider.connection;
  const treasuryKey = marketingTreasuryPda(mint);
  const [raw, info, curve, campaigns] = await Promise.all([
    program.account.marketingTreasury.fetchNullable(treasuryKey),
    conn.getAccountInfo(treasuryKey),
    program.account.bondingCurve.fetchNullable(curvePda(mint)),
    program.account.campaign.all([
      { memcmp: { offset: MINT_OFFSET, bytes: mint.toBase58() } },
    ]),
  ]);

  let treasury: TreasuryView | null = null;
  if (raw && info) {
    const rent = BigInt(await conn.getMinimumBalanceForRentExemption(info.data.length));
    const lamports = BigInt(info.lamports);
    treasury = {
      address: treasuryKey.toBase58(),
      mint: raw.mint.toBase58(),
      startup: raw.startup.toBase58(),
      available: lamports > rent ? lamports - rent : 0n,
      totalReceived: big(raw.totalReceived),
      totalPaid: big(raw.totalPaid),
      campaignCount: big(raw.nextCampaignId),
    };
  }

  return {
    treasury,
    sweepable: curve ? big(curve.creatorFees) : 0n,
    campaigns: campaigns.map((c) => toCampaign(c.publicKey, c.account)).sort(newestFirst),
  };
}

/** Every open campaign on the platform, for creators looking for work. */
export async function fetchOpenCampaigns(program: Program<AttentionFi>): Promise<CampaignView[]> {
  const rows = await program.account.campaign.all([
    { memcmp: { offset: CAMPAIGN_STATE_OFFSET, bytes: bs58.encode(Uint8Array.of(0)) } },
  ]);
  return rows.map((c) => toCampaign(c.publicKey, c.account)).sort(newestFirst);
}

/** Campaigns a creator has taken, whatever their state. */
export async function fetchCampaignsForCreator(
  program: Program<AttentionFi>,
  creator: PublicKey,
): Promise<CampaignView[]> {
  // `creator` sits after discriminator, mint, treasury, id, startup.
  const rows = await program.account.campaign.all([
    { memcmp: { offset: 8 + 32 + 32 + 8 + 32, bytes: creator.toBase58() } },
  ]);
  return rows.map((c) => toCampaign(c.publicKey, c.account)).sort(newestFirst);
}

/**
 * Mints whose creator fees are routed to a marketing treasury.
 *
 * `claim_creator_fee` refuses these with `FeesGoToTreasury`, so the profile's
 * claim list must leave them out — one in a batch would fail the whole batch.
 */
export async function fetchTreasuryMints(program: Program<AttentionFi>): Promise<Set<string>> {
  const rows = await program.account.marketingTreasury.all();
  return new Set(rows.map((r) => r.account.mint.toBase58()));
}

/** Whether a wallet holds a Verification PDA, which taking a campaign requires. */
export async function isVerified(program: Program<AttentionFi>, wallet: PublicKey) {
  return (await program.account.verification.fetchNullable(verificationPda(wallet))) !== null;
}

/**
 * The brief's commitment: SHA-256 of its exact text, as stored on-chain.
 * The text itself lives off-chain (see /api/campaigns/brief); the hash is what
 * stops the startup rewriting the terms after a creator has accepted them.
 */
export async function briefHash(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

export { toHex as hashHex };

// --- Transactions -------------------------------------------------------------

export function openMarketingTreasury(
  program: Program<AttentionFi>,
  creator: PublicKey,
  mint: PublicKey,
): Promise<string> {
  return program.methods
    .openMarketingTreasury()
    .accountsPartial({ creator, mint, curve: curvePda(mint), verification: verificationPda(creator) })
    .rpc({ commitment: "confirmed" });
}

export function sweepToTreasury(program: Program<AttentionFi>, mint: PublicKey): Promise<string> {
  return program.methods
    .sweepToTreasury()
    .accountsPartial({ mint, curve: curvePda(mint), treasury: marketingTreasuryPda(mint) })
    .rpc({ commitment: "confirmed" });
}

export function createCampaign(
  program: Program<AttentionFi>,
  startup: PublicKey,
  mint: PublicKey,
  nextId: bigint,
  budget: bigint,
  hash: Uint8Array,
  deadline: number,
): Promise<string> {
  return program.methods
    .createCampaign(new BN(budget.toString()), Array.from(hash), new BN(deadline))
    .accountsPartial({
      startup,
      mint,
      treasury: marketingTreasuryPda(mint),
      campaign: campaignPda(mint, nextId),
    })
    .rpc({ commitment: "confirmed" });
}

export function acceptCampaign(
  program: Program<AttentionFi>,
  creator: PublicKey,
  campaign: CampaignView,
): Promise<string> {
  return program.methods
    .acceptCampaign()
    .accountsPartial({
      creator,
      verification: verificationPda(creator),
      campaign: new PublicKey(campaign.address),
    })
    .rpc({ commitment: "confirmed" });
}

export function approvePayout(
  program: Program<AttentionFi>,
  startup: PublicKey,
  campaign: CampaignView,
): Promise<string> {
  if (!campaign.creator) throw new Error("This campaign hasn't been accepted.");
  return program.methods
    .approvePayout()
    .accountsPartial({
      startup,
      treasury: marketingTreasuryPda(new PublicKey(campaign.mint)),
      campaign: new PublicKey(campaign.address),
      creator: new PublicKey(campaign.creator),
    })
    .rpc({ commitment: "confirmed" });
}

export function refundCampaign(
  program: Program<AttentionFi>,
  caller: PublicKey,
  campaign: CampaignView,
): Promise<string> {
  return program.methods
    .refundCampaign()
    .accountsPartial({
      caller,
      treasury: marketingTreasuryPda(new PublicKey(campaign.mint)),
      campaign: new PublicKey(campaign.address),
    })
    .rpc({ commitment: "confirmed" });
}

// --- Rules the UI needs before the program says no ------------------------------

/** Mirrors `check_refund`: who may refund this campaign right now. */
export function canRefund(c: CampaignView, nowS: number, callerIsStartup: boolean): boolean {
  const expired = nowS > c.deadline;
  if (c.status === "open") return callerIsStartup || expired;
  if (c.status === "accepted") return expired;
  return false;
}

/** Turn the program's marketing errors into something a person can act on. */
export function marketingError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const known: [string, string][] = [
    ["FeatureDisabled", "Marketing campaigns are switched off right now. Payouts and refunds still work."],
    ["InsufficientTreasury", "The treasury doesn't hold that much yet. Sweep fees in, or lower the budget."],
    ["InvalidCampaign", `Check the terms: a budget above zero and a deadline within ${MAX_CAMPAIGN_DAYS} days.`],
    ["CampaignNotOpen", "Someone else has already taken this campaign."],
    ["CampaignNotAccepted", "No creator has taken this campaign yet."],
    ["CampaignExpired", "This campaign's deadline has passed."],
    ["CampaignNotRefundable", "This campaign can't be refunded yet — a creator is working on it until the deadline."],
    ["NoCreatorFees", "There are no fees to sweep yet."],
    ["AccountNotInitialized", "Your X handle isn't verified yet."],
    ["already in use", "This token already has a marketing treasury."],
  ];
  for (const [needle, text] of known) if (msg.includes(needle)) return text;
  return msg.length > 140 ? `${msg.slice(0, 137)}…` : msg;
}
