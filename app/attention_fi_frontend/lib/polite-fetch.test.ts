import assert from "node:assert/strict";
import { test } from "node:test";
import { getPatiently, makeLine, waitMs } from "./polite-fetch";

const busy = (retryAfter?: string) => new Response(null, { status: 429, headers: retryAfter ? { "retry-after": retryAfter } : {} });

/** A clock that only moves when something sleeps. */
function clock() {
  let t = 0;
  const slept: number[] = [];
  return { slept, now: () => t, sleep: async (ms: number) => void (slept.push(ms), (t += ms)) };
}

test("the line runs one job at a time, in order, and carries on after a failure", async () => {
  const line = makeLine();
  const done: number[] = [];
  let running = 0;
  const results = await Promise.allSettled(
    [0, 1, 2, 3].map((i) =>
      line(async () => {
        assert.equal(++running, 1);
        await new Promise((r) => setTimeout(r, 4 - i));
        running--;
        done.push(i);
        if (i === 1) throw new Error("refused");
        return i;
      }),
    ),
  );
  assert.deepEqual(done, [0, 1, 2, 3]);
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected", "fulfilled", "fulfilled"]);
});

test("a busy source is asked again, after the wait it asks for", async () => {
  const c = clock();
  const answers = [busy("3"), busy(), Response.json({ ok: true })];
  const res = await getPatiently(async () => answers.shift()!, 60_000, c);
  assert.equal(res.ok, true);
  assert.deepEqual(c.slept, [3000, 2000]);
});

test("it gives up when told no, after four tries, or when the wait won't fit", async () => {
  let asked = 0;
  const always = (res: () => Response) => async () => (asked++, res());
  await assert.rejects(getPatiently(always(() => new Response(null, { status: 404 })), 60_000, clock()), /404/);
  assert.equal(asked, 1);
  asked = 0;
  await assert.rejects(getPatiently(always(() => busy()), 60_000, clock()), /429/);
  assert.equal(asked, 4);
  asked = 0;
  await assert.rejects(getPatiently(always(() => busy("90")), 20_000, clock()), /429/);
  assert.equal(asked, 1);
  await assert.rejects(getPatiently(always(() => busy()), 0, clock()), /out of time/);
});

test("a date in Retry-After falls back to the usual wait", () => {
  assert.equal(waitMs(1, "Thu, 31 Dec 2026 20:00:00 GMT"), 1000);
  assert.equal(waitMs(3, null), 4000);
});
