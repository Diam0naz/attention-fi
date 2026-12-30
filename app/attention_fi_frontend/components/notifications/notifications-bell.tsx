"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { useWallet } from "@/components/wallet/wallet-provider";
import { useNotifications } from "@/components/notifications/use-notifications";
import { NotificationsDrawer } from "@/components/notifications/notifications-drawer";

/**
 * The way into notifications.
 *
 * Only rendered for a connected wallet — every notification here is about
 * something that wallet owns, so there's nothing to show otherwise. Opens a
 * side panel, which has room for a readable line.
 */
export function NotificationsBell() {
  const { connected } = useWallet();
  const { items, unread, markAllRead, toggleRead, loading } = useNotifications();
  const [open, setOpen] = useState(false);

  if (!connected) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "py-1 text-[14px] underline decoration-line underline-offset-4 transition-colors hover:text-ink",
          unread > 0 ? "text-ink decoration-signal" : "text-dim",
        )}
      >
        {unread > 0 ? `${unread} new alert${unread === 1 ? "" : "s"}` : "Alerts"}
      </button>

      <NotificationsDrawer
        open={open}
        items={items}
        unread={unread}
        loading={loading}
        onClose={() => setOpen(false)}
        onMarkAllRead={markAllRead}
        onToggleRead={toggleRead}
      />
    </>
  );
}
