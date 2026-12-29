import LandingHome from "@/components/landing-home";
import { getStaticEvidence } from "@/lib/stellar/evidence";

export default function HomePage() {
  const ev = getStaticEvidence();
  const contractSimRejectionCount = ev.rejectedSimulations.filter(
    (r) => r.rejectionKind === "contract_simulation",
  ).length;
  const localCliSignerFailureCount = ev.rejectedSimulations.length - contractSimRejectionCount;

  return (
    <LandingHome
      contractId={ev.contractId}
      wasmHash={ev.wasmHash}
      wasmByteLength={ev.wasmByteLength}
      explorerBase={ev.explorerBase}
      assetSymbol={ev.asset.symbol}
      assetContractId={ev.asset.contractId}
      expectedAccounting={ev.expectedAccounting}
      confirmedTxs={ev.confirmedTxs}
      contractSimRejectionCount={contractSimRejectionCount}
      localCliSignerFailureCount={localCliSignerFailureCount}
      researchAgentLabel="Research Agent"
      researchVendorName={ev.actors.vendor_research.alias}
    />
  );
}
