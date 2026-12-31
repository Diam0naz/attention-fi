"use client";

import { useEffect, useState } from "react";
import type { Mention } from "@/lib/mentions";

function ago(ts: string | null): string {
  if (!ts) return "";
  const s = Math.max(0, Math.floor((Date.now() - Date.parse(ts)) / 1000));
  if (!Number.isFinite(s)) return "";
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

interface MentionsState {
  mentions: Mention[];
  configured: boolean;
  unavailable: boolean;
  loaded: boolean;
}

/** The posts behind the number, or an honest account of why there are none. */
export function Mentions({ handle }: { handle: string }) {
  const [mentionsState, setMentionsState] = useState<MentionsState>({
    mentions: [],
    configured: true,
    unavailable: false,
    loaded: false,
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/mentions?handle=${encodeURIComponent(handle)}`);
        const body = (await res.json()) as {
          mentions?: Mention[];
          configured?: boolean;
          unavailable?: boolean;
        };
        if (!cancelled) {
          setMentionsState({
            mentions: body.mentions ?? [],
            configured: body.configured !== false,
            unavailable: body.unavailable === true,
            loaded: true,
          });
        }
      } catch {
        if (!cancelled) {
          setMentionsState({ mentions: [], configured: true, unavailable: true, loaded: true });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [handle]);

  const { mentions, loaded, configured, unavailable } = mentionsState;

  return (
    <section>
      <h3 className="text-[18px] font-semibold">Posts that count towards it</h3>
      {!loaded ? (
        <p className="mt-2 text-dim">Reading the conversation…</p>
      ) : mentions.length === 0 ? (
        <p className="mt-2 max-w-[58ch] text-dim">
          {!configured
            ? "No live source of posts is connected here, so there are none to show. The number above is simulated."
            : unavailable
              ? `The posts didn’t load just now. That says nothing about how much ${handle} is talked about.`
              : `No recent posts mention ${handle}.`}
        </p>
      ) : (
        <ul className="mt-1">
          {mentions.map((m) => (
            <li key={m.id} className="border-t border-raised first:border-t-0">
              <a href={m.url} target="_blank" rel="noreferrer" className="group block py-3.5">
                <p className="line-clamp-4 max-w-[68ch] group-hover:underline group-hover:decoration-line group-hover:underline-offset-4">
                  {m.text}
                </p>
                {/* Counts the source reports, not estimated impressions. */}
                <p className="mt-1 text-[14px] text-dim">
                  {[
                    m.author,
                    m.timestamp && ago(m.timestamp),
                    m.likes > 0 && `${m.likes} likes`,
                    m.recasts > 0 && `${m.recasts} recasts`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </p>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
