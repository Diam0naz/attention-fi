"use client";

import { cn } from "@/lib/utils";

export interface AppNotification {
  id: string;
  type: "graduation" | "referral" | "mention" | "price";
  text: string;
  time: string;
  read: boolean;
  /** Where to go to act on it. Set only when there's something to do. */
  href?: string;
  /** Label for that link, e.g. "Claim your perk". */
  action?: string;
}

const DOT: Record<AppNotification["type"], string> = {
  graduation: "bg-signal",
  referral: "bg-soft",
  mention: "bg-raised",
  price: "bg-raised",
};

const ROW_TINT: Record<AppNotification["type"], string> = {
  graduation: "bg-signal/[0.03]",
  referral: "bg-pulse/[0.03]",
  mention: "",
  price: "",
};

export function NotificationsPanel({
  notifications,
  onMarkAllRead,
  onViewAll,
}: {
  notifications: AppNotification[];
  onMarkAllRead: () => void;
  onViewAll?: () => void;
}) {
  return (
    <div className="w-full max-w-[380px] bg-surface">
      <div className="flex items-center border-b border-line px-4.5 py-4">
        <span className="text-[15px] font-semibold">Notifications</span>
        <button onClick={onMarkAllRead} className="ml-auto text-[13px] text-signal">
          Mark all read
        </button>
      </div>

      <div className="flex flex-col">
        {notifications.map((n) => (
          <div
            key={n.id}
            className={cn(
              "flex gap-2.5 border-b border-line px-4.5 py-3.5 last:border-b-0",
              !n.read && ROW_TINT[n.type],
            )}
          >
            <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", DOT[n.type])} />
            <div className="flex-1">
              <div className={cn("text-[14px]", n.read && "text-soft")}>{n.text}</div>
              <div className="mt-0.5 text-[13px] text-dim">{n.time}</div>
            </div>
          </div>
        ))}
      </div>

      <button
        onClick={onViewAll}
        className="w-full border-t border-line py-3 text-center text-[13px] text-dim"
      >
        View all
      </button>
    </div>
  );
}
