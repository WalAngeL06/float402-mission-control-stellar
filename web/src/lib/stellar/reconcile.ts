import type { StaticEvidenceBundle, ActorKey } from "./evidence.ts";
import { isStellarAccount, isStellarTxHash, stroopsExact } from "./format.ts";

export type Payment = { id:string; hash:string; to:string; amount:string; ledger:number };

export function snapshotPayments(ev: StaticEvidenceBundle): Payment[] {
  if (ev.network !== "testnet" || ev.asset.symbol !== "USDC" || ev.asset.decimals !== 7 ||
      ev.asset.contractId !== "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA") {
    throw Error("Expected the configured Testnet USDC asset.");
  }
  const payments = ev.confirmedTxs.filter(t=>t.action==="pay").map(t=>{
    const transfers=ev.historicalTransfers?.filter(p=>p.txHash===t.txHash);
    const p=transfers?.[0];
    if (!p || transfers?.length!==1 || p.action!=="pay" || t.status!=="SUCCESS" ||
        !isStellarTxHash(t.invoiceId) || !isStellarTxHash(t.txHash) ||
        p.assetContractId!==ev.asset.contractId || p.from!==ev.contractId ||
        p.to!==ev.actors[t.vendor as ActorKey]?.address || p.ledger!==t.ledger ||
        p.amountStroops!==t.amountStroops || BigInt(p.amountStroops)<=0n) {
      throw Error("Incomplete payment evidence.");
    }
    return {id:t.invoiceId.toLowerCase(),hash:t.txHash.toLowerCase(),to:p.to,
      amount:stroopsExact(BigInt(p.amountStroops)),ledger:p.ledger};
  });
  if (new Set(payments.map(p=>p.id)).size!==payments.length ||
      new Set(payments.map(p=>p.hash)).size!==payments.length) throw Error("Repeated evidence.");
  return payments;
}

function parse(line:string,index:number) {
  const fields=line.split(",").map(x=>x.trim());
  const [ref,to,value,invoice,tx]=fields;
  if (fields.length!==5 || !/^[A-Za-z0-9][A-Za-z0-9_./-]{0,63}$/.test(ref) ||
      !isStellarAccount(to) || !/^(0|[1-9]\d{0,29})(\.\d{1,7})?$/.test(value) ||
      (invoice && !isStellarTxHash(invoice)) || (tx && !isStellarTxHash(tx))) {
    throw Error("Check row "+(index+1)+". Expected five columns, a public account and up to seven USDC decimals.");
  }
  const [whole,frac=""]=value.split(".");
  const units=BigInt(whole+frac.padEnd(7,"0"));
  if (units===0n) throw Error("Zero amount on row "+(index+1)+".");
  return {ref,to,amount:stroopsExact(units),invoice:invoice.toLowerCase(),tx:tx.toLowerCase()};
}

// A model may transcribe fields, never invent or attach proof of settlement.
export function draftRow(note:string, response:string) {
  const fields=response.trim().split(",");
  const tokens=note.split(/[^A-Za-z0-9_./-]+/);
  if (fields.length!==3 || fields.some(f=>!tokens.includes(f)) || !tokens.includes("USDC")) {
    throw Error("Draft is missing source text.");
  }
  const line=fields.join(",")+",,";
  parse(line,0);
  return line;
}

export function review(text:string, payments:Payment[]) {
  const lines=text.trim().split(/\r?\n/);
  if (!text.trim() || text.length>100000 || lines.length>300) throw Error("Enter 1–300 invoice rows.");
  const rows=lines.map(parse);
  const counts=new Map<string,number>();
  const claims=rows.map(row=>{
    const byId=payments.find(p=>p.id===row.invoice);
    const byTx=payments.find(p=>p.hash===row.tx);
    const keys=new Set(["ref:"+row.ref.toUpperCase()]);
    if (row.invoice) keys.add("id:"+row.invoice);
    if (row.tx) keys.add("tx:"+row.tx);
    for (const p of [byId,byTx]) if(p) keys.add("payment:"+p.hash);
    for (const k of keys) counts.set(k,(counts.get(k)??0)+1);
    return {byId,byTx,keys};
  });
  return rows.map((row,i)=>{
    const {byId,byTx,keys}=claims[i];
    const p=byId??byTx;
    const similar=payments.filter(x=>x.amount===row.amount && x.to===row.to);
    const candidates=similar.filter(x=>!counts.has("payment:"+x.hash));
    function verdict() {
      if ([...keys].some(k=>counts.get(k)!>1)) return "Duplicate";
      if ((row.invoice && !byId)||(row.tx && !byTx)) return "Unknown evidence";
      if (byId && byTx && byId!==byTx) return "Conflicting evidence";
      if (!p && similar.length && !candidates.length) return "Already claimed";
      if (!p) return candidates.length===0?"No candidate":candidates.length===1?"Possible payment":"Ambiguous";
      if (p.to!==row.to) return "Vendor differs";
      if (p.amount!==row.amount) return "Amount differs";
      return byId && byTx?"Matched":"Check reference";
    }
    const status=verdict();
    const evidence=p ? [...new Set([byId,byTx].filter((x):x is Payment=>!!x))] :
      (row.invoice || row.tx ? [] : candidates);
    return {...row,status,evidence};
  });
}
