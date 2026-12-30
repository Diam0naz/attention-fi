// Campaign briefs (Neon serverless). The program stores only a SHA-256 of each
// brief, so the text has to live somewhere off-chain for creators to read. It
// is keyed by that hash and the write path checks the text hashes to it, so
// this table can't hold terms other than the ones committed on-chain — the
// worst a bad row can do is be missing. When no DATABASE_URL is configured the
// helpers no-op and the UI falls back to the browser that wrote the brief.

import { neon } from "@neondatabase/serverless";

let client: ReturnType<typeof neon> | null = null;

export function campaignDbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL ?? process.env.POSTGRES_URL);
}

function sql(strings: TemplateStringsArray, ...values: unknown[]) {
  if (!client) {
    const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
    if (!url) throw new Error("campaign-db: DATABASE_URL / POSTGRES_URL not set");
    client = neon(url);
  }
  return client(strings, ...values);
}

let schemaReady: Promise<void> | null = null;
function ensureSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await sql`
      create table if not exists campaign_briefs (
        hash text primary key,
        body text not null,
        created_at timestamptz not null default now()
      )`;
  })().catch((e) => {
    schemaReady = null;
    throw e;
  });
  return schemaReady;
}

/** Store a brief. Idempotent: the hash fixes the text, so a repeat is a no-op. */
export async function saveBrief(hash: string, body: string): Promise<void> {
  await ensureSchema();
  await sql`
    insert into campaign_briefs (hash, body) values (${hash}, ${body})
    on conflict (hash) do nothing`;
}

/** Briefs by hash; missing hashes are simply absent from the result. */
export async function briefsByHash(hashes: string[]): Promise<Record<string, string>> {
  if (hashes.length === 0) return {};
  await ensureSchema();
  const rows = (await sql`
    select hash, body from campaign_briefs where hash = any(${hashes})`) as {
    hash: string;
    body: string;
  }[];
  return Object.fromEntries(rows.map((r) => [r.hash, r.body]));
}
