import type { Metadata } from "next";
import AgentCheckoutDemo from "@/components/agent-checkout-demo";
import { getStaticEvidence } from "@/lib/stellar/evidence";

export const metadata: Metadata = {
  title: "Agent Checkout Demo · Float402 Mission Control",
  description:
    "Loopback-only HTTP 402 quote -> Soroban policy simulation -> atomic SVG artifact delivery demo (ephemeral local session, x402Compliant: false).",
};

export default function CheckoutPage() {
  const ev = getStaticEvidence();

  return (
    <AgentCheckoutDemo
      contractId={ev.contractId}
      assetContractId={ev.asset.contractId}
      assetSymbol={ev.asset.symbol}
      explorerBase={ev.explorerBase}
      actors={ev.actors}
    />
  );
}
