import { notFound } from "next/navigation";
import { SCOPE } from "@/lib/scope";

// Outside the current product scope while token launches are paused (see lib/scope.ts).
export default function TerminalLayout({ children }: { children: React.ReactNode }) {
  if (!SCOPE.tokens) notFound();
  return children;
}
