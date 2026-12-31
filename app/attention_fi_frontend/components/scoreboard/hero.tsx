import type { ReactNode } from "react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { WaitlistButton } from "@/components/waitlist/waitlist-button";
import { APP_NAME } from "@/lib/config";
import type { TrackRecord } from "@/lib/scoreboard";
import { answer } from "./words";

/**
 * The question the whole site is an attempt to answer, with the answer so far
 * beside it. `children` is that answer: it needs the record, so it arrives
 * after the rest.
 */
export function Hero({ children }: { children: ReactNode }) {
  return (
    <section className="grid items-end gap-x-15 gap-y-6 px-4 pt-[clamp(18px,3vw,44px)] pb-[clamp(34px,4.4vw,68px)] sm:px-[3vw] lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <h1 className="max-w-[13ch] text-[clamp(38px,5.4vw,82px)] leading-[0.98] font-[620] tracking-[-0.035em]">
        Does attention move before the price?
      </h1>
      <div>
        <p className="max-w-[48ch] text-[18px] text-soft">
          {APP_NAME} compares how many people look something up with how far its price has moved. When attention jumps
          and the price hasn’t, that’s a call. Every call stays on the record, right or wrong.
        </p>
        <p className="mt-4 min-h-[3.2em] max-w-[48ch] text-[18px]">{children}</p>
        <div className="mt-5 flex flex-wrap gap-2.5">
          <WaitlistButton size="default" />
          <Link href="/#method" className={buttonVariants()}>
            How it works
          </Link>
        </div>
      </div>
    </section>
  );
}

export function HeroAnswer({ record }: { record: TrackRecord }) {
  const { short, detail } = answer(record);
  return (
    <>
      <span className="font-semibold text-ink">{short}</span> <span className="text-soft">{detail}</span>
    </>
  );
}
