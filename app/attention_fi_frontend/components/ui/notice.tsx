import { AlertTriangle, Info, Lock } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Inline explanation attached to an action that can't be taken back.
 *
 * Three tones, and the distinction is about consequence rather than volume:
 *
 *   info    — how something works. The user can experiment freely.
 *   caution — costs money, or can't be undone without cost. Reversible, priced.
 *   danger  — permanent. No later transaction fixes it.
 *
 * Reserving `danger` for the genuinely irreversible is the whole point. An
 * interface that shouts about everything teaches people to click through
 * warnings, so by the time one actually matters it reads as noise. Most of
 * these should be `info`.
 *
 * Deliberately not a modal. These belong beside the control they describe,
 * visible while the user decides — a dialog that appears after they've chosen
 * arrives too late to inform the choice, and gets dismissed on reflex.
 */

export type NoticeTone = "info" | "caution" | "danger";

const TONE = {
  info: { icon: Info, box: "bg-raised text-ink", body: "text-soft" },
  caution: { icon: Lock, box: "bg-ink text-matte", body: "text-matte/80" },
  danger: { icon: AlertTriangle, box: "bg-noise text-matte", body: "text-matte" },
} as const satisfies Record<NoticeTone, unknown>;

export function Notice({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: NoticeTone;
  /** Short enough to read at a glance; the body carries the detail. */
  title: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const t = TONE[tone];
  const Icon = t.icon;

  return (
    <div
      className={cn("px-4 py-3", t.box, className)}
      // Permanent consequences are announced immediately; the rest waits its
      // turn so a screen reader isn't interrupted mid-sentence.
      role={tone === "danger" ? "alert" : "note"}
    >
      <div className="flex items-start gap-2.5">
        <Icon className="mt-1 size-4 shrink-0" aria-hidden />
        <div className="min-w-0">
          <div className="text-[15px] font-semibold">{title}</div>
          {children && <div className={cn("mt-0.5 text-[14px] leading-relaxed", t.body)}>{children}</div>}
        </div>
      </div>
    </div>
  );
}
