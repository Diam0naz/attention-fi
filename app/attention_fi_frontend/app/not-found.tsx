import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="grid min-h-[70vh] items-center px-4 sm:px-[3vw]">
      <div className="max-w-2xl">
        <h1 className="text-[clamp(38px,5.4vw,72px)] font-semibold tracking-[-0.035em]">There’s no page here.</h1>
        <p className="mt-5 max-w-[52ch] text-[18px] text-soft">
          The address may be mistyped, or it belonged to token launches, which are paused.
        </p>
        <Link href="/" className={buttonVariants({ variant: "go", className: "mt-7" })}>
          Go to the scoreboard
        </Link>
      </div>
    </main>
  );
}
