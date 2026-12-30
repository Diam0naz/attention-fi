import type { Metadata } from "next";
import { CampaignBoard } from "@/components/marketing/campaign-board";

export const metadata: Metadata = {
  title: "Campaigns — AttentionFi",
  description:
    "Paid creator campaigns funded by startups' token fees, held in on-chain escrow until the work is approved.",
};

export default function CampaignsPage() {
  return <CampaignBoard />;
}
