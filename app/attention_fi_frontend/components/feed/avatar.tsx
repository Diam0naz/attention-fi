"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { tokenImage } from "@/lib/mock-data";

/** Token avatar: a generated image (or the creator's own, if launched with one)
 *  with a graceful fallback to a plain disc. */
export function Avatar({ handle, image, className }: { handle: string; image?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={cn("inline-block shrink-0 overflow-hidden rounded-full bg-raised", className)}>
      {!failed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={tokenImage(handle, image)}
          alt={`@${handle}`}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      )}
    </span>
  );
}
