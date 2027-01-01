// Testnet only. Discover vaults and simulate their public getter without signing.
import { Account, Contract, Networks, TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";
import config from "../config/testnet-actors.json" with { type: "json" };
const server = new rpc.Server("https://soroban-testnet.stellar.org", {timeout: 8000});
const response = await fetch("https://api.defindex.io/vault/discover?network=testnet", { signal: AbortSignal.timeout(15000), redirect:"error" });
if (!response.ok) throw new Error("Discovery unavailable: "+response.status);
const { vaults } = await response.json();
if (!Array.isArray(vaults) || !vaults.length || vaults.length > 100) throw new Error("Unexpected discovery result");
const expected = config.asset.contractId;
const results=[];
for (const {address} of vaults) {
  try {
    const tx = new TransactionBuilder(new Account("GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I","0"),
      {fee:"100",networkPassphrase:Networks.TESTNET})
      .addOperation(new Contract(address).call("get_assets")).setTimeout(60).build();
    const res = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(res) || !res.result) throw new Error(res.error || "No getter result");
    const assets = scValToNative(res.result.retval).map(a=>a.address);
    if (!assets.length || assets.some(a=>typeof a!=="string")) throw new Error("Unknown asset format");
    results.push({address,ledger:res.latestLedger,assets,singleAssetMatch:assets.length===1 && assets[0]===expected});
  } catch (err) { results.push({address,error:String(err).slice(0,140)}); }
}
console.log(JSON.stringify({network:"testnet",expected,results,matched:results.filter(r=>r.singleAssetMatch).length,unknown:results.filter(r=>r.error).length},null,2));
if (!results.some(r=>r.singleAssetMatch) || results.some(r=>r.error)) process.exitCode=1;
