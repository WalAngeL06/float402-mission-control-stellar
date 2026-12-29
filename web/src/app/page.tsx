import MissionControl from "@/components/mission-control";
import { buildStageSnapshots, getStaticEvidence } from "@/lib/stellar/evidence";

export default function HomePage() {
  const ev = getStaticEvidence();
  const stages = buildStageSnapshots(ev);

  return (
    <main>
      <MissionControl
        project={ev.project}
        hackathon={ev.hackathon}
        contractId={ev.contractId}
        wasmHash={ev.wasmHash}
        previousV1ContractId={ev.previousV1Reference.contractId}
        explorerBase={ev.explorerBase}
        assetSymbol={ev.asset.symbol}
        assetContractId={ev.asset.contractId}
        actors={ev.actors}
        stages={stages}
        confirmedTxs={ev.confirmedTxs}
        rejectedSimulations={ev.rejectedSimulations}
        postCloseUnsignedProbes={ev.postCloseUnsignedProbes}
        historicalTransferDeltasStroops={ev.historicalTransferDeltasStroops}
        historicalTransferTotalStroops={ev.historicalTransferTotalStroops}
        initialLive={ev.initialSnapshot}
      />
    </main>
  );
}
