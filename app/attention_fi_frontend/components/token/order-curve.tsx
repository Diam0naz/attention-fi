/**
 * The bonding curve with this order on it: what's been raised, how far the
 * order would move along, and how steep the rest is. Price on a constant-product
 * curve goes with the square of its virtual SOL, which is all that's needed to
 * draw it.
 */
export function OrderCurve({
  openedAt,
  raised,
  after,
  goal,
  side,
}: {
  /** Virtual SOL the curve opened with. */
  openedAt: number;
  raised: number;
  /** SOL raised once the order fills. */
  after: number;
  goal: number;
  side: "buy" | "sell";
}) {
  const W = 300;
  const H = 92;
  const price = (r: number) => Math.pow(openedAt + r, 2);
  const x = (r: number) => (Math.min(goal, Math.max(0, r)) / goal) * W;
  const y = (r: number) => H - 2 - (price(Math.min(goal, Math.max(0, r))) / price(goal)) * (H - 10);
  const along = (a: number, b: number) =>
    Array.from({ length: 25 }, (_, i) => {
      const r = a + ((b - a) * i) / 24;
      return `${x(r).toFixed(1)} ${y(r).toFixed(1)}`;
    }).join("L");
  const to = Math.min(goal, Math.max(0, after));
  const lo = Math.min(raised, to);
  const hi = Math.max(raised, to);

  return (
    <figure>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Bonding curve, ${raised.toFixed(1)} of ${goal.toFixed(0)} SOL raised`}
        className="block w-full"
      >
        <path d={`M0 ${H}L${along(0, lo)}L${x(lo)} ${H}Z`} fill="#3a3a3a" />
        <path d={`M${x(lo)} ${H}L${along(lo, hi)}L${x(hi)} ${H}Z`} fill={side === "buy" ? "#00ff85" : "#ff5470"} />
        <path d={`M${along(hi, goal)}`} fill="none" stroke="#6a6a66" strokeWidth={1.5} />
        <circle cx={x(to)} cy={y(to)} r={4.5} fill="#f5f5f2" />
      </svg>
      <figcaption className="mt-1 flex justify-between text-[14px] text-dim">
        <span>{raised.toFixed(1)} SOL raised</span>
        <span>Graduates at {goal.toFixed(0)}</span>
      </figcaption>
    </figure>
  );
}
