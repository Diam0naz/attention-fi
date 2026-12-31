import { ALL_TOKENS } from "@/lib/mock-data";
import { curatedVertical, norm } from "@/lib/mindshare-engine";
import { allTokens, tokenDbConfigured } from "@/lib/token-db";

/** Every handle the app knows: curated catalog + tokens launched on-chain. */
export async function mindshareUniverse(): Promise<{ handle: string; vertical: string }[]> {
  const map = new Map<string, { handle: string; vertical: string }>();
  for (const t of ALL_TOKENS) {
    const h = norm(t.handle);
    if (!map.has(h)) map.set(h, { handle: h, vertical: t.vertical });
  }
  if (tokenDbConfigured()) {
    try {
      for (const t of await allTokens()) {
        const h = norm(t.handle);
        if (!map.has(h)) map.set(h, { handle: h, vertical: curatedVertical(h) });
      }
    } catch {
      // DB unreachable — curated universe is enough
    }
  }
  return [...map.values()];
}
