/**
 * Reading from a public source without being turned away.
 *
 * Wikimedia asks for one request at a time and answers 429 to a burst. The
 * scoreboard needs ten articles at once, so they go through a line: each waits
 * for the one before it, and a refusal holds up the whole line, which is what
 * the source is asking for.
 */

export type Line = <T>(job: () => Promise<T>) => Promise<T>;

/** Runs jobs one at a time, in the order they came. A failed job doesn't stop the next. */
export function makeLine(): Line {
  let last: Promise<unknown> = Promise.resolve();
  return (job) => {
    const run = last.then(job);
    last = run.catch(() => undefined);
    return run;
  };
}

const MAX_TRIES = 4;
const FIRST_WAIT_MS = 1_000;

/** How long to wait before try number `tried + 1`: what the source asks for, or a doubling wait. */
export function waitMs(tried: number, retryAfter: string | null): number {
  const asked = Number(retryAfter);
  return retryAfter && asked > 0 ? asked * 1000 : FIRST_WAIT_MS * 2 ** (tried - 1);
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Asks until the source answers, it says something other than "busy", or the
 * wait would run past `deadline`. The page is held up while this runs, so the
 * deadline matters more than the last try.
 */
export async function getPatiently(
  ask: (timeLeftMs: number) => Promise<Response>,
  deadline: number,
  { sleep = pause, now = Date.now }: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<Response> {
  for (let tried = 1; ; tried++) {
    const left = deadline - now();
    if (left <= 0) throw new Error("out of time");
    const res = await ask(left);
    if (res.ok) return res;
    const busy = res.status === 429 || res.status >= 500;
    const wait = waitMs(tried, res.headers.get("retry-after"));
    if (!busy || tried === MAX_TRIES || now() + wait >= deadline) throw new Error(String(res.status));
    await sleep(wait);
  }
}
