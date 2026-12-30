"use client";

import { cn } from "@/lib/utils";

export interface NotificationPref {
  id: string;
  label: string;
  enabled: boolean;
}

export interface SettingsPanelProps {
  handle: string;
  verified: boolean;
  feeTier: string;
  walletAddress: string;
  prefs: NotificationPref[];
  onTogglePref: (id: string) => void;
  onDisconnect: () => void;
}

function Toggle({ enabled, onClick }: { enabled: boolean; onClick: () => void }) {
  return (
    <button
      role="switch"
      aria-checked={enabled}
      onClick={onClick}
      className={cn(
        "relative h-4 w-[30px] shrink-0 rounded-full transition-colors",
        enabled ? "bg-signal" : "bg-raised",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 h-3 w-3 rounded-full bg-matte transition-all",
          enabled ? "left-[15px]" : "left-0.5",
        )}
      />
    </button>
  );
}

export function SettingsPanel({
  handle,
  verified,
  feeTier,
  walletAddress,
  prefs,
  onTogglePref,
  onDisconnect,
}: SettingsPanelProps) {
  return (
    <div className="bg-surface">
      <div className="flex items-center gap-3.5 border-b border-line px-6 py-5">
        <div className="h-11 w-11 shrink-0 rounded-full bg-raised" aria-hidden />
        <div>
          <div className="flex items-center gap-1.5">
            <span className="text-[18px] font-semibold">@{handle}</span>
            {verified && (
              <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-signal text-[13px] font-semibold text-matte">
                ✓
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[13px] text-dim">
            {verified ? "SAS-verified" : "Unverified"} · fee tier {feeTier}
          </div>
        </div>
      </div>

      <div className="border-b border-line px-6 py-5">
        <div className="mb-3 text-[13px] text-dim">Notifications</div>
        <div className="flex flex-col gap-3">
          {prefs.map((p) => (
            <div key={p.id} className="flex items-center justify-between text-[15px]">
              <span>{p.label}</span>
              <Toggle enabled={p.enabled} onClick={() => onTogglePref(p.id)} />
            </div>
          ))}
        </div>
      </div>

      <div className="px-6 py-5">
        <div className="mb-3 text-[13px] text-dim">Connected wallet</div>
        <div className="flex items-center gap-2.5 rounded-sm border border-line px-3.5 py-3">
          <span className="h-2 w-2 shrink-0 rounded-full bg-signal" />
          <span className="flex-1 text-[14px]">{walletAddress}</span>
          <button onClick={onDisconnect} className="text-[13px] text-noise">
            Disconnect
          </button>
        </div>
      </div>
    </div>
  );
}
