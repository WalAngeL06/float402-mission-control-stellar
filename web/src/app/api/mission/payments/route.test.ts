import { test } from "node:test";
import assert from "node:assert/strict";
import { POST } from "./route.ts";
import { getStaticEvidence } from "../../../../lib/stellar/evidence.ts";

test("reject non-hash data before contacting the network",async()=>{
  const hash=getStaticEvidence().confirmedTxs[0].txHash;
  for(const [body,status,type,site] of [
    ["{",400],["{}",400],[JSON.stringify({hashes:[hash,hash]}),400],
    [JSON.stringify({hashes:[hash],source:"hidden"}),400],
    [JSON.stringify({hashes:["bad"]}),400],[" ".repeat(2050),413],
    ["{}",415,"text/plain"],["{}",403,"application/json","cross-site"]
  ] as const){
    const res=await POST(new Request("http://localhost/api/mission/payments",{method:"POST",body,
      headers:{"Content-Type":type??"application/json","Sec-Fetch-Site":site??"same-origin"}}));
    assert.equal(res.status,status);
    assert.equal(res.headers.get("Cache-Control"),"no-store");
  }
});
