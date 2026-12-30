"use client";

import { useState } from "react";
import { PublicKey } from "@solana/web3.js";
import type { TxState } from "@/components/wallet/tx-status";
import { explorerTx } from "@/lib/solana/config";
import { useProgram } from "@/lib/solana/use-program";
import {
  acceptCampaign,
  approvePayout,
  marketingError,
  refundCampaign,
  type CampaignView,
} from "@/lib/solana/marketing";
import { sol, type CampaignAction } from "./campaign-row";

export interface TxNotice {
  state: TxState;
  title: string;
  detail: string;
  signature?: string;
  explorerUrl?: string;
}

const PENDING: Record<CampaignAction, string> = {
  accept: "Taking campaign",
  approve: "Paying creator",
  cancel: "Cancelling campaign",
  refund: "Refunding to treasury",
};

const DONE: Record<CampaignAction, string> = {
  accept: "Campaign taken — it's yours until the deadline",
  approve: "Creator paid",
  cancel: "Campaign cancelled — budget back in the treasury",
  refund: "Budget back in the treasury",
};

/** Run one campaign action and narrate it; `onDone` re-reads state after. */
export function useCampaignActions(onDone: () => void) {
  const program = useProgram();
  const [busy, setBusy] = useState(false);
  const [tx, setTx] = useState<TxNotice | null>(null);

  async function run(action: CampaignAction, c: CampaignView) {
    const signer = program?.provider.publicKey;
    if (!program || !signer) return;
    const me = new PublicKey(signer);
    setBusy(true);
    setTx({ state: "pending", title: PENDING[action], detail: `#${c.id} · ${sol(c.budget)} SOL` });
    try {
      const sig =
        action === "accept"
          ? await acceptCampaign(program, me, c)
          : action === "approve"
            ? await approvePayout(program, me, c)
            : await refundCampaign(program, me, c);
      setTx({
        state: "confirmed",
        title: DONE[action],
        detail: `#${c.id} · ${sol(c.budget)} SOL`,
        signature: `${sig.slice(0, 8)}…`,
        explorerUrl: explorerTx(sig),
      });
    } catch (e) {
      setTx({ state: "failed", title: `${PENDING[action]} failed`, detail: marketingError(e) });
    }
    setBusy(false);
    onDone();
  }

  return { program, busy, setBusy, tx, setTx, run };
}
