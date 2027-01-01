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
import {
  BLEND_TESTNET_USDC_SAC_ID,
  BLEND_TESTNET_V2_FACTORY_ID,
  BLEND_TESTNET_V2_POOL_ID,
  DEFINDEX_TESTNET_DISCOVERY_URL,
  OFFICIAL_USDC_SAC_ID,
  SOROBAN_TESTNET_RPC_URL,
  TESTNET_NETWORK_PASSPHRASE,
  clearPoolLiveCache,
  inspectLivePool,
  inspectLivePoolCached,
  sanitizeDiagnostic,
} from "./pool-live.ts";

const LIVE_LEDGER = 6543653;

function mapEntry(key: string, val: xdr.ScVal): xdr.ScMapEntry {
  return new xdr.ScMapEntry({
    key: xdr.ScVal.scvSymbol(key),
    val,
  });
}

function decodeTxCall(bodyText: string): {
  contractId: string;
  method: string;
  rpcId: string;
} {
  const parsed = JSON.parse(bodyText) as {
    id: string;
    method: string;
    params: { transaction: string };
  };
  assert.equal(parsed.method, "simulateTransaction");
  const tx = TransactionBuilder.fromXDR(
    parsed.params.transaction,
    TESTNET_NETWORK_PASSPHRASE
  ) as Transaction;
  const op = tx.operations[0] as Operation.InvokeHostFunction;
  assert.equal(op.func.type, "hostFunctionTypeInvokeContract");
  const invoke = op.func.invokeContract;
  const contractId = Address.fromScAddress(invoke.contractAddress).toString();
  const method = invoke.functionName.toStringStrict();
  return { contractId, method, rpcId: parsed.id };
}

function rpcOk(rpcId: string, val: xdr.ScVal, minResourceFee = "6676"): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId,
      result: {
        latestLedger: LIVE_LEDGER,
        minResourceFee,
        results: [{ xdr: val.toXDR("base64") }],
      },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

function rpcSimError(rpcId: string, error: string): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId,
      result: {
        latestLedger: LIVE_LEDGER,
        error,
      },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

function createBlendMockFetch(options?: {
  submitError?: string;
  onCall?: (method: string) => void;
}): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    assert.equal(url, SOROBAN_TESTNET_RPC_URL);
    assert.equal(init?.redirect, "error");
    const { contractId, method, rpcId } = decodeTxCall(String(init?.body ?? ""));
    options?.onCall?.(method);

    if (contractId === BLEND_TESTNET_V2_FACTORY_ID && method === "is_pool") {
      return rpcOk(rpcId, xdr.ScVal.scvBool(true));
    }
    if (contractId === BLEND_TESTNET_V2_POOL_ID && method === "get_config") {
      return rpcOk(
        rpcId,
        xdr.ScVal.scvMap([
          mapEntry("bstop_rate", xdr.ScVal.scvU32(1000000)),
          mapEntry("max_positions", xdr.ScVal.scvU32(8)),
          mapEntry("min_collateral", nativeToScVal(0n, { type: "i128" })),
          mapEntry(
            "oracle",
            Address.fromString(
              "CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI"
            ).toScVal()
          ),
          mapEntry("status", xdr.ScVal.scvU32(0)),
        ])
      );
    }
    if (
      contractId === BLEND_TESTNET_V2_POOL_ID &&
      method === "get_reserve_list"
    ) {
      return rpcOk(
        rpcId,
        xdr.ScVal.scvVec([
          Address.fromString(
            "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"
          ).toScVal(),
          Address.fromString(BLEND_TESTNET_USDC_SAC_ID).toScVal(),
        ])
      );
    }
    if (contractId === BLEND_TESTNET_V2_POOL_ID && method === "get_reserve") {
      return rpcOk(
        rpcId,
        xdr.ScVal.scvMap([
          mapEntry(
            "asset",
            Address.fromString(BLEND_TESTNET_USDC_SAC_ID).toScVal()
          ),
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
      return rpcOk(rpcId, nativeToScVal(322787861567n, { type: "i128" }));
    }
    if (contractId === BLEND_TESTNET_USDC_SAC_ID && method === "symbol") {
      return rpcOk(
        rpcId,
        xdr.ScVal.scvString(
          "USDC:GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56"
        )
      );
    }
    if (contractId === BLEND_TESTNET_USDC_SAC_ID && method === "decimals") {
      return rpcOk(rpcId, xdr.ScVal.scvU32(7));
    }
    if (contractId === BLEND_TESTNET_V2_POOL_ID && method === "submit") {
      return rpcSimError(
        rpcId,
        options?.submitError ??
          "HostError: Error(Storage, MissingValue) — asset not registered in pool reserves"
      );
    }

    throw new Error(`Unexpected RPC call: ${contractId}.${method}`);
  }) as typeof fetch;
}

test("decodes Blend TestnetV2 reserve liquidity & utilization in exact bigint stroops", async () => {
  const snapshot = await inspectLivePool({
    target: "blend-testnet-v2",
    includeSimulation: false,
    fetchFn: createBlendMockFetch(),
  });

  assert.equal(snapshot.probeError, null);
  assert.equal(snapshot.targetId, "blend-testnet-v2");
  assert.equal(snapshot.networkPassphrase, TESTNET_NETWORK_PASSPHRASE);
  assert.equal(snapshot.rpcUrl, SOROBAN_TESTNET_RPC_URL);
  assert.equal(snapshot.latestLedger, LIVE_LEDGER);
  assert.equal(snapshot.poolContractId, BLEND_TESTNET_V2_POOL_ID);
  assert.equal(snapshot.factoryContractId, BLEND_TESTNET_V2_FACTORY_ID);
  assert.equal(snapshot.factoryVerified, true);
  assert.equal(snapshot.poolStatus, 0);
  assert.equal(snapshot.poolActive, true);
  assert.equal(snapshot.reserveAssetContractId, BLEND_TESTNET_USDC_SAC_ID);
  assert.notEqual(snapshot.reserveAssetContractId, OFFICIAL_USDC_SAC_ID);
  assert.equal(snapshot.reserveDecimals, 7);
  assert.equal(snapshot.totalSuppliedStroops, "5808997215285");
  assert.equal(snapshot.totalBorrowedStroops, "5488353288793");
  assert.equal(snapshot.availableLiquidityStroops, "320644000797");
  assert.equal(snapshot.backstopCreditStroops, "2143860770");
  assert.equal(snapshot.utilizationBps, 9448);
  assert.equal(snapshot.poolMaxUtilBps, 9500);
  assert.equal(snapshot.probeError, null);
  assert.equal(snapshot.unsignedSimulation, null);
});

test("unsigned submit simulation returns Rejected during simulation with txHash null and scrubbed diagnostic", async () => {
  const fakeSecret = "S" + "A".repeat(55);
  const longError = `HostError: Error(Storage, MissingValue) leaked=${fakeSecret} ${"x".repeat(300)}`;
  const snapshot = await inspectLivePool({
    target: "blend-testnet-v2",
    includeSimulation: true,
    fetchFn: createBlendMockFetch({ submitError: longError }),
  });

  assert.ok(snapshot.unsignedSimulation);
  assert.equal(snapshot.unsignedSimulation.action, "supply_official_usdc");
  assert.equal(
    snapshot.unsignedSimulation.status,
    "Rejected during simulation"
  );
  assert.equal(snapshot.unsignedSimulation.txHash, null);
  assert.ok(snapshot.unsignedSimulation.diagnostic.length <= 240);
  assert.ok(!snapshot.unsignedSimulation.diagnostic.includes(fakeSecret));
  assert.ok(
    snapshot.unsignedSimulation.diagnostic.includes("[REDACTED_SECRET]")
  );
});

test("handles DeFindex Testnet discovery and Storage MissingValue across up to 6 vaults", async () => {
  const vaults = Array.from({ length: 16 }, (_, idx) =>
    Address.contract(Buffer.alloc(32, idx + 1)).toString()
  );
  let rpcCount = 0;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    assert.equal(init?.redirect, "error");
    if (url === DEFINDEX_TESTNET_DISCOVERY_URL) {
      return new Response(JSON.stringify(vaults), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    assert.equal(url, SOROBAN_TESTNET_RPC_URL);
    rpcCount++;
    const { method, rpcId } = decodeTxCall(String(init?.body ?? ""));
    assert.equal(method, "get_assets");
    return rpcSimError(rpcId, "HostError: Error(Storage, MissingValue)");
  }) as typeof fetch;

  const snapshot = await inspectLivePool({
    target: "defindex-testnet",
    fetchFn: mockFetch,
  });

  assert.equal(rpcCount, 6);
  assert.equal(snapshot.targetId, "defindex-testnet");
  assert.equal(snapshot.latestLedger, LIVE_LEDGER);
  assert.equal(snapshot.vaultCount, 16);
  assert.equal(snapshot.checkedVaultCount, 6);
  assert.equal(snapshot.failedVaultCount, 6);
  assert.equal(snapshot.officialUsdcMatches, 0);
  assert.equal(snapshot.poolActive, false);
  assert.equal(snapshot.poolStatus, null);
  assert.ok(snapshot.probeError?.includes("Storage, MissingValue"));
});

function rpcTimeout(): DOMException {
  return new DOMException("The operation was aborted due to timeout", "TimeoutError");
}

test("retries once when the RPC gives no answer and returns the real pool data", async () => {
  let calls = 0;
  const healthy = createBlendMockFetch();
  const snapshot = await inspectLivePool({
    target: "blend-testnet-v2",
    includeSimulation: true,
    fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls++;
      if (calls <= 3) throw rpcTimeout();
      return healthy(input, init);
    }) as typeof fetch,
  });
  assert.equal(snapshot.probeError, null);
  assert.equal(snapshot.utilizationBps, 9448);
});

test("a request that never settles is cut off and retried, so the page cannot wait forever", async () => {
  // Seen live on 2027-01-01: the abort signal did not fire and the response never came.
  const hang = () => new Promise<Response>(() => {});
  let calls = 0;
  const healthy = createBlendMockFetch();
  const recovered = await inspectLivePool({
    target: "blend-testnet-v2",
    attemptDeadlineMs: 40,
    fetchFn: ((input: RequestInfo | URL, init?: RequestInit) => {
      calls++;
      return calls <= 3 ? hang() : healthy(input, init);
    }) as typeof fetch,
  });
  assert.equal(recovered.utilizationBps, 9448);

  await assert.rejects(
    inspectLivePool({
      target: "defindex-testnet",
      attemptDeadlineMs: 40,
      fetchFn: hang as unknown as typeof fetch,
    }),
    /did not finish in time/,
  );
});

test("gives up after one retry and never caches an unanswered probe", async () => {
  clearPoolLiveCache();
  let calls = 0;
  const silent = (async () => {
    calls++;
    throw rpcTimeout();
  }) as typeof fetch;
  const failed = await inspectLivePoolCached({
    target: "blend-testnet-v2",
    fetchFn: silent,
    nowMs: 1_000,
  });
  assert.equal(calls, 6); // 3 parallel reads, tried twice
  assert.match(String(failed.probeError), /timeout/);
  assert.equal(failed.probeFailure, "no_answer");

  const next = await inspectLivePoolCached({
    target: "blend-testnet-v2",
    fetchFn: createBlendMockFetch(),
    nowMs: 1_001,
  });
  assert.equal(next.probeError, null);
  clearPoolLiveCache();
});

test("DeFindex separates vault timeouts from real simulation rejections", async () => {
  const vaults = Array.from({ length: 6 }, (_, idx) =>
    Address.contract(Buffer.alloc(32, idx + 1)).toString()
  );
  const probe = (answer: (rpcId: string) => Response) => {
    let rpcCalls = 0;
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === DEFINDEX_TESTNET_DISCOVERY_URL) {
        return new Response(JSON.stringify(vaults), { status: 200 });
      }
      rpcCalls++;
      return answer(decodeTxCall(String(init?.body ?? "")).rpcId);
    }) as typeof fetch;
    return inspectLivePool({ target: "defindex-testnet", fetchFn }).then((snapshot) => ({
      snapshot,
      rpcCalls,
    }));
  };

  const timedOut = await probe(() => {
    throw rpcTimeout();
  });
  assert.equal(timedOut.snapshot.probeFailure, "no_answer");
  assert.doesNotMatch(String(timedOut.snapshot.probeError), /rejected during simulation/i);
  assert.equal(timedOut.rpcCalls, 12);

  const rejected = await probe((rpcId) =>
    rpcSimError(rpcId, "HostError: Error(Storage, MissingValue)")
  );
  assert.equal(rejected.snapshot.probeFailure, "rejected");
  assert.match(String(rejected.snapshot.probeError), /rejected during simulation/i);
  assert.equal(rejected.rpcCalls, 6); // a real answer is not retried
});

test("TTL cache reuses snapshot within 15s and refreshes after expiry or clear", async () => {
  clearPoolLiveCache();
  let calls = 0;
  const mockFetch = createBlendMockFetch({
    onCall: () => {
      calls++;
    },
  });

  const first = await inspectLivePoolCached({
    target: "blend-testnet-v2",
    includeSimulation: false,
    fetchFn: mockFetch,
    nowMs: 1_000,
  });
  const callsAfterFirst = calls;
  assert.ok(callsAfterFirst > 0);

  const second = await inspectLivePoolCached({
    target: "blend-testnet-v2",
    includeSimulation: false,
    fetchFn: mockFetch,
    nowMs: 10_000,
  });
  assert.equal(calls, callsAfterFirst);
  assert.equal(second.checkedAt, first.checkedAt);

  await inspectLivePoolCached({
    target: "blend-testnet-v2",
    includeSimulation: false,
    fetchFn: mockFetch,
    nowMs: 16_001,
  });
  assert.equal(calls, callsAfterFirst * 2);

  clearPoolLiveCache();
  await inspectLivePoolCached({
    target: "blend-testnet-v2",
    includeSimulation: false,
    fetchFn: mockFetch,
    nowMs: 16_500,
  });
  assert.equal(calls, callsAfterFirst * 3);
});

test("sanitizeDiagnostic strips Stellar secrets and caps at 240 chars", () => {
  const secret = "S" + "Z".repeat(55);
  const out = sanitizeDiagnostic(`err ${secret} token=abc123 \n ${"a".repeat(260)}`);
  assert.ok(!out.includes(secret));
  assert.ok(!out.includes("abc123"));
  assert.equal(out.length, 240);
  assert.ok(out.endsWith("..."));
});
