import { notFound } from "next/navigation";
import { verticalFromSlug } from "@/lib/mock-data";
import { MarketView } from "@/components/market/market-view";

export default async function VerticalPage({
  params,
}: {
  params: Promise<{ vertical: string }>;
}) {
  const { vertical: slug } = await params;
  const vertical = verticalFromSlug(slug);
  if (!vertical) notFound();
  return <MarketView vertical={vertical} />;
}
