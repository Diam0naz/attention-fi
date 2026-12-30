import { Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type TxState = "pending" | "confirmed" | "failed";

export interface TxStatusProps {
  state: TxState;
  title: string;
  detail: string;
  signature?: string;
  explorerUrl?: string;
  onRetry?: () => void;
  /** Dismiss the notice. Omitted only where the caller clears it itself. */
  onDismiss?: () => void;
}

const TONE: Record<TxState, string> = {
  pending: "bg-raised",
  confirmed: "bg-signal text-matte",
  failed: "bg-noise text-matte",
};

/** What happened to the transaction just signed. A solid block of colour, so
 *  the outcome reads before the words do. */
export function TxStatus({ state, title, detail, signature, explorerUrl, onRetry, onDismiss }: TxStatusProps) {
  return (
    <div role="status" className={cn("flex items-start gap-3 px-4 py-3.5", TONE[state])}>
      {state === "pending" && <Loader2 className="mt-1 size-4 shrink-0 animate-spin text-signal" />}
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{title}</div>
        <div className="text-[14px] break-words">
          {detail}
          {signature ? ` (${signature})` : ""}
        </div>
        <div className="flex flex-wrap gap-4 text-[14px] font-semibold empty:hidden">
          {state === "failed" && onRetry && (
            <button type="button" onClick={onRetry} className="mt-1.5 underline underline-offset-4">
              Try again
            </button>
          )}
          {/* Shown on failure too, whenever there's a signature to look at. A
              failure that names a signature is precisely the case where the chain
              disagrees with this notice (the transaction may well have landed),
              and hiding the link left the one useful action unavailable. */}
          {explorerUrl && explorerUrl !== "#" && (
            <a href={explorerUrl} target="_blank" rel="noreferrer" className="mt-1.5 underline underline-offset-4">
              See it on Solscan
            </a>
          )}
        </div>
      </div>
      {/* A notice the reader can't dismiss is a notice that outlives its
          usefulness: it sat there until the next transaction replaced it. */}
      {onDismiss && state !== "pending" && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss" className="-mr-1 shrink-0 rounded-full p-1">
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
