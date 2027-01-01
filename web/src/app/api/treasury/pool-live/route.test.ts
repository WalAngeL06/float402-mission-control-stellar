import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Address,
  TransactionBuilder,
  nativeToScVal,
  xdr,
  type Operation,
  type Transaction,
} from "@stellar/stellar-sdk";
import { GET } from "./route.ts";
import {
  BLEND_TESTNET_USDC_SAC_ID,
  BLEND_TESTNET_V2_FACTORY_ID,
  BLEND_TESTNET_V2_POOL_ID,
  SOROBAN_TESTNET_RPC_URL,
  TESTNET_NETWORK_PASSPHRASE,
  clearPoolLiveCache,
} from "../../../../lib/stellar/pool-live.ts";

function mapEntry(key: string, val: xdr.ScVal): xdr.ScMapEntry {
  return new xdr.ScMapEntry({
    key: xdr.ScVal.scvSymbol(key),
    val,
  });
}

function makeOfflineBlendFetch(): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    assert.equal(url, SOROBAN_TESTNET_RPC_URL);
    const parsed = JSON.parse(String(init?.body ?? "")) as {
      id: string;
      params: { transaction: string };
    };
    const tx = TransactionBuilder.fromXDR(
      parsed.params.transaction,
      TESTNET_NETWORK_PASSPHRASE
    ) as Transaction;
    const op = tx.operations[0] as Operation.InvokeHostFunction;
    assert.equal(op.func.type, "hostFunctionTypeInvokeContract");
    const invoke = op.func.invokeContract;
    const contractId = Address.fromScAddress(invoke.contractAddress).toString();
    const method = invoke.functionName.toStringStrict();

    const ok = (val: xdr.ScVal) =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: {
            latestLedger: 6543653,
            minResourceFee: "6676",
            results: [{ xdr: val.toXDR("base64") }],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    if (contractId === BLEND_TESTNET_V2_FACTORY_ID && method === "is_pool") {
      return ok(xdr.ScVal.scvBool(true));
    }
    if (contractId === BLEND_TESTNET_V2_POOL_ID && method === "get_config") {
      return ok(xdr.ScVal.scvMap([mapEntry("status", xdr.ScVal.scvU32(0))]));
    }
    if (
      contractId === BLEND_TESTNET_V2_POOL_ID &&
      method === "get_reserve_list"
    ) {
      return ok(
        xdr.ScVal.scvVec([
          Address.fromString(BLEND_TESTNET_USDC_SAC_ID).toScVal(),
        ])
      );
    }
    if (contractId === BLEND_TESTNET_V2_POOL_ID && method === "get_reserve") {
      return ok(
        xdr.ScVal.scvMap([
          mapEntry(
            "config",
            xdr.ScVal.scvMap([
              mapEntry("decimals", xdr.ScVal.scvU32(7)),
              mapEntry("max_util", xdr.ScVal.scvU32(9500000)),
            ])
          ),
          mapEntry(
            "data",
            xdr.ScVal.scvMap([
              mapEntry(
                "b_rate",
                nativeToScVal(1088849355342n, { type: "i128" })
              ),
              mapEntry(
                "b_supply",
                nativeToScVal(5334987054716n, { type: "i128" })
              ),
              mapEntry(
                "backstop_credit",
                nativeToScVal(2143860770n, { type: "i128" })
              ),
              mapEntry(
                "d_rate",
                nativeToScVal(1112075999137n, { type: "i128" })
              ),
              mapEntry(
                "d_supply",
                nativeToScVal(4935232208098n, { type: "i128" })
              ),
            ])
          ),
        ])
      );
    }
    if (contractId === BLEND_TESTNET_USDC_SAC_ID && method === "balance") {
      return ok(nativeToScVal(322787861567n, { type: "i128" }));
    }
    if (contractId === BLEND_TESTNET_USDC_SAC_ID && method === "symbol") {
      return ok(xdr.ScVal.scvString("USDC"));
    }
    if (contractId === BLEND_TESTNET_USDC_SAC_ID && method === "decimals") {
      return ok(xdr.ScVal.scvU32(7));
    }
    if (contractId === BLEND_TESTNET_V2_POOL_ID && method === "submit") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: {
            latestLedger: 6543653,
            error: "HostError: Error(Storage, MissingValue)",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected RPC call ${contractId}.${method}`);
  }) as typeof fetch;
}

test("rejects cross-site, arbitrary targets, extra query params, and invalid simulate flag with no-store", async () => {
  const cases: Array<[string, number, string?]> = [
    ["http://localhost/api/treasury/pool-live?target=https://evil.test", 400],
    ["http://localhost/api/treasury/pool-live?target=unknown-pool", 400],
    [
      "http://localhost/api/treasury/pool-live?target=blend-testnet-v2&rpc=https://evil.test",
      400,
    ],
    [
      "http://localhost/api/treasury/pool-live?target=blend-testnet-v2&simulate=true",
      400,
    ],
    [
      "http://localhost/api/treasury/pool-live?target=blend-testnet-v2&target=defindex-testnet",
      400,
    ],
    [
      "http://localhost/api/treasury/pool-live?target=blend-testnet-v2",
      403,
      "cross-site",
    ],
  ];

  for (const [url, expectedStatus, secFetchSite] of cases) {
    const res = await GET(
      new Request(url, {
        method: "GET",
        headers: { "Sec-Fetch-Site": secFetchSite ?? "same-origin" },
      })
    );
    assert.equal(res.status, expectedStatus, `Expected ${expectedStatus} for ${url}`);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  }
});

test("returns 200 PoolSnapshot with no-store and supports simulate=1 offline", async () => {
  clearPoolLiveCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = makeOfflineBlendFetch();
  try {
    const res = await GET(
      new Request(
        "http://localhost/api/treasury/pool-live?target=blend-testnet-v2&simulate=1",
        {
          method: "GET",
          headers: { "Sec-Fetch-Site": "same-origin" },
        }
      )
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const body = (await res.json()) as {
      targetId: string;
      utilizationBps: number;
      availableLiquidityStroops: string;
      unsignedSimulation: {
        status: string;
        txHash: null;
      } | null;
    };
    assert.equal(body.targetId, "blend-testnet-v2");
    assert.equal(body.utilizationBps, 9448);
    assert.equal(body.availableLiquidityStroops, "320644000797");
    assert.equal(body.unsignedSimulation?.status, "Rejected during simulation");
    assert.equal(body.unsignedSimulation?.txHash, null);
  } finally {
    globalThis.fetch = originalFetch;
    clearPoolLiveCache();
  }
});
