"use client";

import { useEffect, useRef, type ReactNode } from "react";

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Runs every `[data-count]` inside `root` from zero up to its own number. */
function countUp(root: HTMLElement): () => void {
  const items = Array.from(root.querySelectorAll<Element>("[data-count]")).flatMap((el) => {
    const text = el.firstChild;
    if (!(text instanceof Text)) return [];
    const { count, prefix = "", suffix = "", at = "0", over = "800" } = (el as HTMLElement | SVGElement).dataset;
    const show = (n: number) => {
      text.nodeValue = `${prefix}${Math.round(n).toLocaleString("en-US")}${suffix}`;
    };
    return [{ to: Number(count), at: Number(at), over: Number(over), show }];
  });
  let frame = 0;
  const start = performance.now();
  const tick = (now: number) => {
    let running = false;
    for (const { to, at, over, show } of items) {
      const t = Math.min(1, Math.max(0, (now - start - at) / over));
      show(to * easeInOut(t));
      if (t < 1) running = true;
    }
    if (running) frame = requestAnimationFrame(tick);
  };
  items.forEach(({ show }) => show(0));
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    items.forEach(({ to, show }) => show(to));
  };
}

/**
 * Plays its children's animation once, when they scroll into view.
 *
 * The markup is always the finished picture. `data-motion` is only set here, so
 * without scripts, or with reduced motion, nothing is ever hidden. The
 * animations themselves are in globals.css under `[data-motion]`: `ready` holds
 * the first frame and `play` runs it.
 */
export function PlayOnce({
  children,
  className,
  ms,
  onHover = false,
}: {
  children: ReactNode;
  className?: string;
  /** How long the whole animation runs. */
  ms: number;
  /** Play again when a mouse returns. Not for anything people stop to read. */
  onHover?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let stopCount: (() => void) | undefined;
    let endsAt = Infinity;

    const play = () => {
      stopCount?.();
      el.removeAttribute("data-motion");
      void el.offsetWidth; // so the CSS animations start over
      el.setAttribute("data-motion", "play");
      stopCount = countUp(el);
      endsAt = performance.now() + ms;
    };

    el.setAttribute("data-motion", "ready");
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        seen.disconnect();
        play();
      },
      { threshold: 0.5 },
    );
    seen.observe(el);

    const again = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && performance.now() > endsAt) play();
    };
    if (onHover) el.addEventListener("pointerenter", again);

    return () => {
      seen.disconnect();
      el.removeEventListener("pointerenter", again);
      stopCount?.();
      el.removeAttribute("data-motion");
    };
  }, [ms, onHover]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
