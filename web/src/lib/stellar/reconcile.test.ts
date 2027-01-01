import { test } from "node:test";
import assert from "node:assert/strict";
import { getStaticEvidence } from "./evidence.ts";
import { snapshotPayments, review, draftRow } from "./reconcile.ts";

const ev=getStaticEvidence();
const payments=snapshotPayments(ev);
const [a,b]=payments;
const row=["INV-42",a.to,a.amount,a.id,a.hash];
const check=(...values:string[])=>review(values.join(","),payments)[0].status;

test("only successful vendor transfers count as evidence",()=>{
  assert.equal(payments.length,3);
  assert.equal(check(...row),"Matched");
  assert.throws(()=>snapshotPayments({...ev, historicalTransfers:[]}));
  assert.throws(()=>snapshotPayments({...ev,network:"mainnet"}));
});
test("one base unit, wrong vendor and conflicting identifiers never match",()=>{
  assert.equal(check("A",a.to,"0.1200001",a.id,a.hash),"Amount differs");
  assert.equal(check("A",b.to,a.amount,a.id,a.hash),"Vendor differs");
  assert.equal(check("A",a.to,a.amount,a.id,b.hash),"Conflicting evidence");
  assert.equal(check("A",a.to,a.amount,"",ev.confirmedTxs[0].txHash),"Unknown evidence");
});
test("missing reference requires review even with a unique amount",()=>{
  assert.equal(check("A",a.to,a.amount,"",""),"Possible payment");
  assert.equal(check("A",a.to,a.amount,"",a.hash),"Check reference");
  assert.equal(check("A",a.to,"1.00","",""),"No candidate");
  assert.equal(review(["A",a.to,a.amount,"",""].join(","),[a,{...b,to:a.to,amount:a.amount}])[0].status,"Ambiguous");
});
test("one payment or invoice cannot clear twice",()=>{
  const repeat=review(row.join(",")+"\n"+["OTHER",a.to,a.amount,"",""].join(","),payments);
  assert.equal(repeat[1].status,"Already claimed");
  assert.equal(repeat[1].evidence.length,0);
  for(const other of [["B",a.to,a.amount,a.id,""],["inv-42",b.to,b.amount,b.id,b.hash]]) {
    const results=review(row.join(",")+"\n"+other.join(","),payments);
    assert.ok(results.every(r=>r.status==="Duplicate"));
  }
});
test("reject malformed input and spreadsheet formulas",()=>{
  for(const value of ["0","-1","1e3","0.00000001","1.1.1"]) assert.throws(()=>check("A",a.to,value,"",""));
  assert.throws(()=>check("=A",...row.slice(1)));
  assert.throws(()=>check("A",a.to,a.amount,"","wrong"));
});
test("model drafts require verbatim source fields and cannot supply payment evidence",()=>{
  const line=row.slice(0,3).join(",");
  const note="Bill INV-42 for "+a.amount+" USDC to "+a.to;
  assert.equal(draftRow(note,line),line+",,");
  assert.throws(()=>draftRow(note,row.join(",")));
  assert.throws(()=>draftRow(note,line.replace("INV-42","INV-4")));
  assert.throws(()=>draftRow(note.replace(a.amount,"10.120"),line));
});
