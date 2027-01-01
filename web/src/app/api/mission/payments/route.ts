import { lookup } from "../../../../lib/stellar/lookup.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const limit = 2048;
const headers = {"Cache-Control":"no-store"};
const fail = (status:number)=>Response.json({error:"Payment check unavailable."},{status,headers});

// Per-process backpressure. Only hashes go to the fixed Testnet RPC endpoint.
let running=0;
export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site")==="cross-site") return fail(403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json") return fail(415);
  if (Number(request.headers.get("content-length"))>limit) return fail(413);
  if (!request.body) return fail(400);
  const reader=request.body.getReader();
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let body="",bytes=0;
  let hashes:string[];
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>limit){void reader.cancel().catch(()=>{});return fail(413)}
      body+=decoder.decode(value,{stream:true});
    }
    const parsed=JSON.parse(body+decoder.decode());
    hashes=parsed?.hashes;
    if(!Array.isArray(hashes) || !hashes.length || hashes.length>12 ||
        new Set(hashes).size!==hashes.length || hashes.some(h=>typeof h!=="string"||!/^[0-9a-f]{64}$/.test(h)) ||
        Object.keys(parsed).length!==1) return fail(400);
  } catch {return fail(400)}
  finally {reader.releaseLock()}
  if(running>=4) return fail(429);
  running++;
  try {
    return Response.json(await lookup(hashes),{headers});
  } catch {return fail(503)}
  finally {running--}
}
