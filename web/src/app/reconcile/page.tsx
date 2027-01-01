import { getStaticEvidence } from "@/lib/stellar/evidence";
import { snapshotPayments } from "@/lib/stellar/reconcile";
import ReviewDesk from "./desk";

export const metadata={title:"Payment Review · Float402"};
export default function Page(){
  const ev=getStaticEvidence();
  return <ReviewDesk payments={snapshotPayments(ev)} explorer={ev.explorerBase}
    contract={ev.contractId} asset={ev.asset.contractId}/>;
}
