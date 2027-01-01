import { getStaticEvidence } from "@/lib/stellar/evidence";
import Planner from "./planner";

export const metadata = { title: "Treasury & DeFi · Float402" };
export default function Treasury() {
  const ev = getStaticEvidence();
  return <Planner contractId={ev.contractId} assetContractId={ev.asset.contractId}/>;
}
