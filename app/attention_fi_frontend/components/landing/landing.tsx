"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { PlayOnce } from "@/components/landing/play-once";
import { Footer } from "@/components/feed/footer";
import { LiveField } from "@/components/market/live-field";
import VariableProximity from "@/components/reactbits/variable-proximity";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAppAccess } from "@/components/wallet/use-app-access";
import { WalletConnectModal } from "@/components/wallet/wallet-connect-modal";
import { WaitlistButton } from "@/components/waitlist/waitlist-button";
import { APP_NAME } from "@/lib/config";
import { V0_GATE } from "@/lib/v0-gate";

const PAD = "px-4 sm:px-[3vw]";

/** Virtual SOL each tier opens its curve with, and what that makes the market
 *  cap. The bars are drawn from the SOL, so their lengths are the real ratio. */
const TIERS = [
  { name: "Top 10", sol: 100, cap: 15000 },
  { name: "Top 100", sol: 26.7, cap: 4000 },
  { name: "Emerging", sol: 5.33, cap: 800 },
  { name: "New", sol: 0.5, cap: 69 },
];

/** The token launchpad's home page. Not shown while SCOPE.tokens is off (lib/scope.ts). */
export function Landing() {
  return (
    <main>
      <Hero />
      <LiveField replay linked={!V0_GATE} className="h-[clamp(440px,64vh,720px)]" controlsClassName={PAD} />
      <HowItWorks />
      <Fees />
      <Closing />
      <Footer wide />
    </main>
  );
}

function Hero() {
  const { unlocked } = useAppAccess();
  const [modal, setModal] = useState(false);
  return (
    <section
      className={`grid items-end gap-x-15 gap-y-5 pt-[clamp(18px,3vw,44px)] pb-[clamp(22px,2.6vw,38px)] lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] ${PAD}`}
    >
      <h1 className="text-[clamp(38px,5.4vw,82px)] leading-[0.98] font-[620] tracking-[-0.035em]">
        Attention always adds up to 100%.
      </h1>
      <div>
        <p className="max-w-[46ch] text-[18px] text-soft">
          Every account holds a share of the conversation. When one gains, the others lose. {APP_NAME} turns each
          share into a token you can buy and sell.
        </p>
        <div className="mt-5 flex flex-wrap gap-2.5">
          {unlocked ? (
            <Link href="/discover" className={buttonVariants({ variant: "go" })}>
              Open the market
            </Link>
          ) : V0_GATE ? (
            <WaitlistButton size="default" />
          ) : (
            <Button variant="go" onClick={() => setModal(true)}>
              Connect wallet
            </Button>
          )}
          <Link href="/#thesis" className={buttonVariants()}>
            How it works
          </Link>
        </div>
      </div>
      <WalletConnectModal open={modal} onClose={() => setModal(false)} />
    </section>
  );
}

function HowItWorks() {
  return (
    <section id="thesis" className={`scroll-mt-6 py-[clamp(64px,9vw,136px)] ${PAD}`}>
      <h2 className="max-w-[17ch] text-[clamp(32px,4.2vw,60px)] font-semibold tracking-[-0.03em]">
        A token starts with the person it’s about.
      </h2>
      <div className="mt-[clamp(36px,5vw,70px)] grid gap-14 md:grid-cols-3 md:gap-11">
        <Step
          title="The owner opts in"
          body="They sign in with X and sign with their wallet. That link is stored on Solana, and our launch page only opens for the verified owner."
        >
          <svg viewBox="0 0 320 200" aria-hidden className="h-full w-full">
            <clipPath id="af-owner-lens">
              <circle className="af-owner-account" cx="100" cy="100" r="96" />
            </clipPath>
            <circle className="af-owner-account" cx="100" cy="100" r="96" fill="#f5f5f2" />
            <circle className="af-owner-wallet" cx="220" cy="100" r="96" fill="#00ff85" />
            <g clipPath="url(#af-owner-lens)">
              <circle className="af-owner-wallet" cx="220" cy="100" r="96" fill="#0a0a0a" />
            </g>
            <g fontSize="19" fontWeight="600" fill="#0a0a0a" textAnchor="middle">
              <text x="66" y="107">X account</text>
              <text x="254" y="107">Wallet</text>
            </g>
          </svg>
        </Step>
        <Step
          title="Their share sets the opening price"
          body="A bigger share of the conversation opens at a higher market cap. It’s read from a 24-hour average, so one viral post can’t set it. For now, every launch opens at the lowest step."
        >
          <div className="grid w-full gap-1.5">
            {TIERS.map((t, i) => (
              <div key={t.name} className="grid grid-cols-[80px_minmax(0,1fr)_62px] items-center gap-3 text-[14px]">
                <span>{t.name}</span>
                <span
                  className="af-tier block h-7.5 origin-left bg-ink"
                  style={{ width: `${Math.max(1.2, t.sol)}%`, animationDelay: `${200 + i * 160}ms` }}
                />
                <span
                  className="text-right tabular-nums"
                  data-count={t.cap}
                  data-prefix="$"
                  data-at={200 + i * 160}
                >
                  {`$${t.cap.toLocaleString("en-US")}`}
                </span>
              </div>
            ))}
          </div>
        </Step>
        <Step
          title="At 85 SOL it graduates"
          body="Until then it trades on a bonding curve, and every buy lifts the price. After that it moves to its own pool and keeps trading there."
        >
          <svg viewBox="0 0 320 200" aria-hidden className="h-full w-full">
            <path className="af-curve" d="M0 200C150 192 220 150 262 40V200Z" fill="#f5f5f2" />
            <rect className="af-pool" x="262" y="40" width="58" height="160" fill="#00ff85" />
            <text
              x="254"
              y="30"
              textAnchor="end"
              fontSize="21"
              fontWeight="600"
              fill="#f5f5f2"
              data-count={85}
              data-suffix=" SOL"
              data-at={400}
              data-over={1600}
            >
              85 SOL
            </text>
          </svg>
        </Step>
      </div>
    </section>
  );
}

function Step({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <div>
      <figure className="md:h-[210px]">
        <PlayOnce ms={2600} onHover className="flex h-full items-end">
          {children}
        </PlayOnce>
      </figure>
      <h3 className="mt-5 mb-2 text-[24px] font-semibold">{title}</h3>
      <p className="max-w-[40ch] text-soft">{body}</p>
    </div>
  );
}

function Fees() {
  const part = "af-fee-part flex min-h-28 flex-col justify-between gap-5 px-5 py-4.5 md:min-h-[230px]";
  const figure = "text-[clamp(34px,6vw,92px)] leading-[0.9] font-[620] tracking-[-0.04em]";
  return (
    <section id="mechanism" className={`scroll-mt-6 pb-[clamp(64px,9vw,136px)] ${PAD}`}>
      <h2 className="max-w-[17ch] text-[clamp(32px,4.2vw,60px)] font-semibold tracking-[-0.03em]">
        Half of every trading fee goes to the people behind it.
      </h2>
      <PlayOnce ms={2700} className="relative mt-10 grid md:grid-cols-[4fr_1fr_5fr]">
        <div className={`${part} bg-signal text-matte`}>
          <b className={figure} data-count={40} data-suffix="%" data-at={1050} data-over={650}>40%</b>
          <span>The X account, once its owner verifies</span>
        </div>
        <div className={`${part} bg-ink text-matte md:px-3`}>
          <b className={`${figure} md:text-[clamp(30px,3.6vw,56px)] md:font-stretch-[62%]`} data-count={10} data-suffix="%" data-at={1300} data-over={600}>10%</b>
          <span>Whoever launched it</span>
        </div>
        <div className={`${part} bg-raised`}>
          <b className={figure} data-count={50} data-suffix="%" data-at={1350} data-over={700}>50%</b>
          <span>{APP_NAME}, to measure attention</span>
        </div>
        {/* Only drawn while it plays: the fee arrives whole, then divides. */}
        <div aria-hidden className="af-fee-whole absolute inset-0 flex-col bg-ink px-5 py-4.5 text-matte">
          <b className={figure}>1%</b>
          <span className="mt-auto">The fee on a trade</span>
        </div>
      </PlayOnce>
      <p className="mt-3.5 max-w-[72ch] text-dim">
        Shown as parts of the 1% fee on each trade. Meteora’s fee sharing splits the 40% and the 10%. A token without it
        pays both to its launcher.
      </p>
    </section>
  );
}

function Closing() {
  const box = useRef<HTMLDivElement>(null);
  return (
    <section className={`bg-signal py-[clamp(64px,9vw,136px)] text-matte [&_:focus-visible]:outline-matte ${PAD}`}>
      <h2 ref={box} className="text-[clamp(38px,7vw,112px)] leading-[0.94] font-[620] tracking-[-0.045em]">
        {["Take a share", "of the", "conversation."].map((line) => (
          <span key={line} className="block whitespace-nowrap">
            <VariableProximity
              label={line}
              containerRef={box}
              radius={260}
              fromFontVariationSettings="'wght' 620, 'wdth' 92"
              toFontVariationSettings="'wght' 900, 'wdth' 125"
            />
          </span>
        ))}
      </h2>
      <div className="mt-9">
        <WaitlistButton size="lg" variant="dark" />
      </div>
    </section>
  );
}
