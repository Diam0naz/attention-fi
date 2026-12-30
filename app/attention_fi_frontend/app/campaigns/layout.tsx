import { notFound } from "next/navigation";
import { SCOPE } from "@/lib/scope";

// Outside the product scope when marketing is switched off (see lib/scope.ts).
export default function CampaignsLayout({ children }: { children: React.ReactNode }) {
  if (!SCOPE.marketing) notFound();
  return children;
}
