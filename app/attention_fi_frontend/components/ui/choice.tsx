"use client";

import { cn } from "@/lib/utils";

/** A row of mutually exclusive choices. */
export function Choice<T extends string>({
  options,
  value,
  onChange,
  label,
  quiet = false,
  className,
}: {
  options: readonly (T | { value: T; label: string })[];
  value: T;
  onChange: (next: T) => void;
  /** Read out to screen readers; the row needs no visible heading. */
  label: string;
  /** For a second row under a louder one: grey instead of white when on. */
  quiet?: boolean;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap gap-1", className)}>
      {options.map((o) => {
        const v = typeof o === "string" ? o : o.value;
        const on = v === value;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(v)}
            className={cn(
              "min-h-10 rounded-full px-4 text-[15px] transition-colors",
              on ? (quiet ? "bg-raised text-ink" : "bg-ink font-semibold text-matte") : "text-dim hover:text-ink",
            )}
          >
            {typeof o === "string" ? o : o.label}
          </button>
        );
      })}
    </div>
  );
}
