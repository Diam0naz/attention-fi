import { APP_NAME } from "@/lib/config";
import { cn } from "@/lib/utils";

/** The radar mark: a bullseye that pulses outward like a signal ping. */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("relative inline-flex shrink-0 items-center justify-center text-signal", className)}
      style={{ width: size, height: size }}
    >
      <span className="af-logo-ping" />
      <span className="af-logo-ping" style={{ animationDelay: "1.2s" }} />
      <svg viewBox="0 0 24 24" width={size} height={size} className="relative">
        <circle cx="12" cy="12" r="10.5" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.45" />
        <circle cx="12" cy="12" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.75" />
        <circle cx="12" cy="12" r="2.9" fill="currentColor" className="af-logo-core" />
      </svg>
    </span>
  );
}

/** Radar mark and wordmark. */
export function Logo({
  size = 24,
  wordmark = true,
  className,
}: {
  size?: number;
  wordmark?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark size={size} />
      {wordmark && (
        <span className="text-[17px] font-semibold tracking-[-0.01em] font-stretch-[118%]">{APP_NAME}</span>
      )}
    </span>
  );
}
