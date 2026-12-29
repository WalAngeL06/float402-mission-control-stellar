import type { Metadata } from "next";
import MissionSandbox from "@/components/mission-sandbox";
import { getStaticEvidence } from "@/lib/stellar/evidence";

export const metadata: Metadata = {
  title: "Policy Sandbox · Float402 Mission Control",
  description:
    "Browser-safe MissionVault v2 policy builder, 3-tier budget tree, invariant checker, and manifest exporter (simulated local preflight only).",
};

export default function SandboxPage() {
  const ev = getStaticEvidence();

  return (
    <MissionSandbox
      contractId={ev.contractId}
      assetContractId={ev.asset.contractId}
      assetSymbol={ev.asset.symbol}
      explorerBase={ev.explorerBase}
      missionExpiry={ev.missionExpiry}
      grantExpiry={ev.grantExpiry}
      actors={ev.actors}
    />
  );
}
