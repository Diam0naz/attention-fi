"use client";

import Link from "next/link";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Check, CheckCheck, Gavel, Undo2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useScrollLock } from "@/lib/use-scroll-lock";
import type { AppNotification } from "@/components/notifications/notifications-panel";

/**
 * Notifications as a side panel rather than a dropdown.
 *
 * A dropdown anchored to a bell at the right edge of the nav had nowhere to
 * grow — text wrapped to two or three words per line. A panel gets full height
 * and a readable measure, and matches the lanyard, which is how every other
 * detail view on the site opens.
 */

/** Icon per notification type, so a sale reads differently from a return. */
function TypeIcon({ type }: { type: AppNotification["type"] }) {
  if (type === "graduation") return <Gavel className="h-3.5 w-3.5 text-signal" />;
  return <Undo2 className="h-3.5 w-3.5 text-dim" />;
}

export function NotificationsDrawer({
  open,
  items,
  unread,
  loading,
  onClose,
  onMarkAllRead,
  onToggleRead,
}: {
  open: boolean;
  items: AppNotification[];
  unread: number;
  loading: boolean;
  onClose: () => void;
  onMarkAllRead: () => void;
  onToggleRead: (id: string) => void;
}) {
  useScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  // Portal to <body>: the nav is a backdrop-filtered sticky element, which
  // becomes a containing block for position:fixed and would clip this to it.
  return createPortal(
    <div className="fixed inset-0 z-[110] flex bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div
        className="ml-auto flex h-full w-full max-w-sm flex-col bg-surface shadow-2xl [animation:af-slide-in_.3s_ease-out]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-5 py-4">
          <span className="text-[15px] font-semibold">Alerts</span>
          {unread > 0 && (
            <span className="rounded-full bg-signal px-1.5 py-0.5 text-[13px] font-semibold text-matte">
              {unread}
            </span>
          )}
          <button
            onClick={onClose}
            aria-label="Close"
            className="ml-auto rounded-md p-1 text-dim transition-colors hover:bg-raised hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 px-8 text-center">
            <span className="text-[14px] text-dim">
              {loading ? "Checking…" : "Nothing yet"}
            </span>
            <p className="text-[13px] leading-relaxed text-dim">
              When something of yours needs attention, it shows up here.
            </p>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {items.map((n) => (
                <div
                  key={n.id}
                  className={cn(
                    "group flex gap-3 border-b border-line px-5 py-4 transition-colors",
                    !n.read && "bg-signal/[0.03]",
                  )}
                >
                  <span className="mt-0.5 shrink-0">
                    <TypeIcon type={n.type} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={cn(
                        "text-[14px] leading-relaxed",
                        n.read ? "text-soft" : "text-ink",
                      )}
                    >
                      {n.text}
                    </div>
                    <div className="mt-1 text-[13px] text-dim">{n.time}</div>
                    {n.href && (
                      <Link
                        href={n.href}
                        onClick={onClose}
                        className="mt-1.5 inline-block text-[13px] font-semibold text-signal hover:underline"
                      >
                        {n.action ?? "Open"}
                      </Link>
                    )}
                  </div>

                  {/* A tick that toggles rather than only sets: marking one read
                      by mistake shouldn't be a one-way door. */}
                  <button
                    onClick={() => onToggleRead(n.id)}
                    title={n.read ? "Mark as unread" : "Mark as read"}
                    aria-label={n.read ? "Mark as unread" : "Mark as read"}
                    aria-pressed={n.read}
                    className={cn(
                      "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                      n.read
                        ? "border-signal/40 bg-signal/10 text-signal"
                        : "border-line text-transparent hover:border-line hover:text-dim",
                    )}
                  >
                    <Check className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>

            <button
              onClick={onMarkAllRead}
              disabled={unread === 0}
              className="flex items-center justify-center gap-1.5 border-t border-line py-3.5 text-[14px] text-signal transition-colors hover:bg-raised disabled:text-dim disabled:hover:bg-transparent"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {unread === 0 ? "All read" : `Mark all ${unread} read`}
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
