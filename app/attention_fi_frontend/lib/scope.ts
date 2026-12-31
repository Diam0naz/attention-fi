/**
 * What the app offers right now: the attention against price scoreboard.
 *
 * The token launchpad it grew out of is paused. Its market, terminal, launch
 * and campaign screens stay in the repo but have no route or link. Two of its
 * screens stay open, unlisted, so nobody is stuck with something they can't
 * reach: a token's own page (to sell) and the portfolio (to claim fees).
 *
 * To bring a feature back, flip its flag here. Each flag is checked at every
 * entry point to that feature, so it comes back whole rather than in pieces.
 */

export type MechanismId = "bonding" | "dutch" | "conviction" | "revenue";

export const SCOPE = {
  /** The token launchpad: market, terminal and new launches. */
  tokens: false,
  /** Launch mechanisms a creator can choose. The test runs the bonding curve only. */
  mechanisms: ["bonding"] as readonly MechanismId[],
  /**
   * NFT market (including paid listing promotion), genesis fee-share runs,
   * collections, skins, stranded-card rescue.
   */
  nft: false,
  /** Earned trader perks and authority-granted perks. */
  perks: false,
  /**
   * Marketing treasury and creator campaigns: a startup routes its token's
   * creator fees into an on-chain budget and pays verified creators from
   * escrow. Pairs with the program's FEATURE_MARKETING gate bit. Needs `tokens`.
   */
  marketing: false,
} as const;

export function mechanismInScope(id: string): id is MechanismId {
  return (SCOPE.mechanisms as readonly string[]).includes(id);
}

/**
 * Page routes that belong to features outside the scope. The middleware
 * rewrites these to a route that doesn't exist, so a bookmarked or typed URL
 * gets a real 404 status; each segment's layout and pages also call
 * notFound() as a second line.
 */
export const OUT_OF_SCOPE_PATHS: readonly string[] = [
  ...(SCOPE.tokens ? [] : ["/discover", "/launch", "/terminal"]),
  ...(SCOPE.nft ? [] : ["/nft", "/rescue"]),
  ...(SCOPE.marketing ? [] : ["/campaigns"]),
];

export function isOutOfScopePath(pathname: string): boolean {
  return OUT_OF_SCOPE_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

//
// The read-only metadata routes under /api/nft and /api/verification stay up:
// minted assets carry a permanent `uri` pointing at them, and wallets and
// explorers fetch it with no session, so cutting them would break NFTs people
// already hold. Routes that change state (buying a skin) refuse in their handlers.
