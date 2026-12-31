"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { tokenImage } from "@/lib/mock-data";

/** Token avatar: a generated image (or the creator's own, if launched with one)
 *  with the handle's first letter when there is no picture to show. */
export function Avatar({ handle, image, className }: { handle: string; image?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={cn("grid shrink-0 place-items-center overflow-hidden rounded-full bg-raised [container-type:size]", className)}>
      {failed ? (
        <span aria-hidden className="text-[46cqh] leading-none font-semibold text-soft uppercase">
          {handle.slice(0, 1)}
        </span>
      ) : (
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
