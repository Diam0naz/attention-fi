/** Shared number formatting, so a figure reads the same on every screen. */

export function usd(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `$${Math.round(n / 1_000)}K`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(n > 0 && n < 10 ? 2 : 0)}`;
}

/** A change with its sign, using a real minus. Zero carries no sign. */
export function signed(n: number, digits = 1, unit = ""): string {
  const abs = Math.abs(n).toFixed(digits);
  if (Number(abs) === 0) return abs + unit;
  return (n > 0 ? "+" : "\u2212") + abs + unit;
}

export function shortKey(key: string): string {
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}
