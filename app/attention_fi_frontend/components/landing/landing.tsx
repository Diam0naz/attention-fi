"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Footer } from "@/components/feed/footer";
import { LiveField } from "@/components/market/live-field";
import VariableProximity from "@/components/reactbits/variable-proximity";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAppAccess } from "@/components/wallet/use-app-access";
import { WalletConnectModal } from "@/components/wallet/wallet-connect-modal";
import { WaitlistButton } from "@/components/waitlist/waitlist-button";
import { V0_GATE } from "@/lib/v0-gate";

const PAD = "px-4 sm:px-[3vw]";

/** Virtual SOL each tier opens its curve with, and what that makes the market
 *  cap. The bars are drawn from the SOL, so their lengths are the real ratio. */
const TIERS = [
  { name: "Top 10", sol: 100, cap: "$15,000" },
  { name: "Top 100", sol: 26.7, cap: "$4,000" },
  { name: "Emerging", sol: 5.33, cap: "$800" },
  { name: "New", sol: 0.5, cap: "$69" },
];

export function Landing() {
  return (
    <main>
      <Hero />
      <LiveField replay linked={!V0_GATE} className="h-[clamp(440px,64vh,720px)]" controlsClassName={PAD} />
      <HowItWorks />
      <Fees />
      <Closing />
      <Footer />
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
          Every account holds a share of the conversation. When one gains, the others lose. AttentionFi turns each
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
          body="They sign in with X and sign with their wallet. That link is stored on Solana, so nobody else can launch their token."
        >
          <svg viewBox="0 0 320 200" aria-hidden className="h-full w-full">
            <circle cx="100" cy="100" r="96" fill="#f5f5f2" />
            <circle cx="220" cy="100" r="96" fill="#00ff85" />
            <path d="M160 25a96 96 0 0 1 0 150a96 96 0 0 1 0-150z" fill="#0a0a0a" />
            <g fontSize="19" fontWeight="600" fill="#0a0a0a" textAnchor="middle">
              <text x="66" y="107">X account</text>
              <text x="254" y="107">Wallet</text>
            </g>
          </svg>
        </Step>
        <Step
          title="Their share sets the opening price"
          body="A bigger share of the conversation opens at a higher market cap. It’s read from a 24-hour average, so one viral post can’t set it."
        >
          <div className="grid w-full gap-1.5">
            {TIERS.map((t) => (
              <div key={t.name} className="grid grid-cols-[80px_minmax(0,1fr)_62px] items-center gap-3 text-[14px]">
                <span>{t.name}</span>
                <span className="block h-7.5 bg-ink" style={{ width: `${Math.max(1.2, t.sol)}%` }} />
                <span className="text-right">{t.cap}</span>
              </div>
            ))}
          </div>
        </Step>
        <Step
          title="At 85 SOL it graduates"
          body="Until then it trades on a bonding curve, and every buy lifts the price. After that it moves to its own pool and keeps trading there."
        >
          <svg viewBox="0 0 320 200" aria-hidden className="h-full w-full">
            <path d="M0 200C150 192 220 150 262 40V200Z" fill="#f5f5f2" />
            <rect x="262" y="40" width="58" height="160" fill="#00ff85" />
            <text x="254" y="30" textAnchor="end" fontSize="21" fontWeight="600" fill="#f5f5f2">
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
      <figure className="flex items-end md:h-[210px]">{children}</figure>
      <h3 className="mt-5 mb-2 text-[24px] font-semibold">{title}</h3>
      <p className="max-w-[40ch] text-soft">{body}</p>
    </div>
  );
}

function Fees() {
  const part = "flex min-h-28 flex-col justify-between gap-5 px-5 py-4.5 md:min-h-[230px]";
  const figure = "text-[clamp(34px,6vw,92px)] leading-[0.9] font-[620] tracking-[-0.04em]";
  return (
    <section id="mechanism" className={`scroll-mt-6 pb-[clamp(64px,9vw,136px)] ${PAD}`}>
      <h2 className="max-w-[17ch] text-[clamp(32px,4.2vw,60px)] font-semibold tracking-[-0.03em]">
        Half of every trading fee goes to the people behind it.
      </h2>
      <div className="mt-10 grid md:grid-cols-[4fr_1fr_5fr]">
        <div className={`${part} bg-signal text-matte`}>
          <b className={figure}>40%</b>
          <span>The X account, once its owner verifies</span>
        </div>
        <div className={`${part} bg-ink text-matte md:px-3`}>
          <b className={`${figure} md:text-[clamp(30px,3.6vw,56px)] md:font-stretch-[62%]`}>10%</b>
          <span>Whoever launched it</span>
        </div>
        <div className={`${part} bg-raised`}>
          <b className={figure}>50%</b>
          <span>AttentionFi, to run the data and the oracle</span>
        </div>
      </div>
      <p className="mt-3.5 text-dim">Shown as parts of the 1% fee on each trade.</p>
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
