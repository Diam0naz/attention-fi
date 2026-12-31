"use client";

import { useState } from "react";
import { APP_NAME } from "@/lib/config";
import type { WaitlistStatus } from "@/lib/waitlist-tasks";

export function WaitlistForm({ onJoined }: { onJoined: (s: WaitlistStatus) => void }) {
  const [email, setEmail] = useState("");
  const [wallet, setWallet] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const ref =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("ref")
          : null;
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: email || undefined,
          wallet: wallet || undefined,
          ref: ref || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Something went wrong");
        return;
      }
      onJoined(data as WaitlistStatus);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <h2 className="pr-8 text-[20px] font-semibold tracking-[-0.02em]">
        Join the waitlist
      </h2>
      <p className="mt-2 text-[15px] leading-relaxed text-soft">
        You hear first when {APP_NAME} opens. Invite friends and finish a few tasks to
        move up the line.
      </p>

      <label className="mt-5 block text-[13px] text-dim">
        Email
      </label>
      <input
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@domain.com"
        className="mt-1.5 w-full rounded-sm bg-raised px-3 py-2 text-[15px] outline-none focus:border-signal/50"
      />

      <label className="mt-3 block text-[13px] text-dim">
        Solana wallet <span className="text-dim">(optional)</span>
      </label>
      <input
        value={wallet}
        onChange={(e) => setWallet(e.target.value)}
        placeholder="Base58 address"
        className="mt-1.5 w-full rounded-sm bg-raised px-3 py-2 text-[14px] outline-none focus:border-signal/50"
      />

      {error && <p className="mt-3 text-[14px] text-noise">{error}</p>}

      <button
        type="submit"
        disabled={loading}
        className="mt-5 w-full rounded-full bg-signal py-2.5 text-[14px] font-semibold text-matte transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {loading ? "Joining…" : "Join the waitlist"}
      </button>
    </form>
  );
}
