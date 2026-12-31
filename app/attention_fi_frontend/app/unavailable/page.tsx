import Link from "next/link";
import { Footer } from "@/components/feed/footer";

export const metadata = {
  title: "Not available in your region | AttentionFi",
  robots: { index: false, follow: false },
};

/**
 * Shown instead of the app to visitors in a blocked jurisdiction.
 *
 * Says which surfaces are unavailable and which aren't, rather than a bare
 * "access denied": the feed and the landing page stay open, and someone who
 * came to read what this is should still be able to.
 */
export default function Unavailable() {
  return (
    <div className="flex min-h-screen flex-col">
      <main className="flex w-full max-w-[860px] flex-1 flex-col justify-center px-4 py-16 sm:px-[3vw]">
        <h1 className="text-[clamp(38px,5.4vw,72px)] font-semibold tracking-[-0.035em]">Not available in your region</h1>
        <p className="mt-5 max-w-[56ch] text-[18px] text-soft">
          Buying, selling, launching tokens and the NFT market aren&apos;t offered in the United
          Kingdom.
        </p>
        <p className="mt-5 max-w-[56ch] text-[18px] text-soft">
          The live mindshare feed and everything explaining how the protocol works stay open.
          Nothing about your wallet or your holdings is affected: the program is on Solana and
          this restriction applies to this interface, not to the chain.
        </p>
        <Link
          href="/"
          className="mt-6 inline-block w-fit rounded-full px-4 py-2 text-[14px] font-semibold transition-colors bg-raised text-ink hover:bg-line"
        >
          Back to the home page
        </Link>
      </main>
      <Footer wide />
    </div>
  );
}
