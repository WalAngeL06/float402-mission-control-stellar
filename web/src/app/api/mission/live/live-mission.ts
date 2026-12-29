import crypto from "node:crypto";
import {
  Account,
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  checkAccountingInvariant,
  isStellarContract,
  parseStrictSafeNonNegInt,
} from "../../../../lib/stellar/format.ts";
import {
  getStaticEvidence,
  parseApprovedPairs,
  parseContractStatus,
  parseGrants,
  parseSacBalances,
  type LedgerRange,
  type LiveMissionPayload,
  type SacBalancesView,
  type StaticEvidenceBundle,
} from "../../../../lib/stellar/evidence.ts";

/**
 * Per-instance in-memory cache constants (serverless deployments do not share cache across instances).
 * - Verified responses reuse a 15s TTL; failed/mismatch/fallback responses cache for 5s to protect
 *   upstream Soroban RPC from stampedes without suppressing recovery.
 * - SDK per-call timeout is 8s (`rpc.Server(..., { timeout })`); `GLOBAL_REQUEST_TIMEOUT_MS` (12s)
 *   acts as an overall HTTP response deadline via `Promise.race` (note: `@stellar/stellar-sdk`
 *   requests do not abort mid-flight via `AbortSignal` once started by `rpc.Server`).
 */
export const LIVE_CACHE_TTL_MS = 15_000;
export const NEGATIVE_CACHE_TTL_MS = 5_000;
export const RPC_CALL_TIMEOUT_MS = 8_000;
export const GLOBAL_REQUEST_TIMEOUT_MS = 12_000;
export const MAX_UPSTREAM_CALLS = 12;

export type SimulationReadResult = {
  latestLedger: number;
  value: unknown;
};

export type ContractInstanceReadResult = {
  latestLedger: number;
  executableType: string;
  wasmHashHex: string | null;
};

export type ContractWasmReadResult = {
  latestLedger: number;
  wasmBytes: Uint8Array | null;
};

export type LiveMissionRpcClient = {
  getNetwork(
    signal?: AbortSignal,
  ): Promise<{ passphrase: string; protocolVersion: string | number }>;
  getContractInstance(
    contractId: string,
    signal?: AbortSignal,
  ): Promise<ContractInstanceReadResult>;
  getContractWasmByHash(
    wasmHashHex: string,
    signal?: AbortSignal,
  ): Promise<ContractWasmReadResult>;
  simulateReadOnly(
    contractId: string,
    method: string,
    args?: ReturnType<Address["toScVal"]>[],
    signal?: AbortSignal,
  ): Promise<SimulationReadResult>;
};

export type CachedWasmEntry = {
  sha256: string;
  byteLength: number;
};

export type LiveMissionCacheState = {
  ttlEntry: { payload: LiveMissionPayload; cachedAtMs: number; ttlMs: number } | null;
  inFlightPromise: Promise<LiveMissionPayload> | null;
  immutableWasmCache: Map<string, CachedWasmEntry>;
};

export type LiveMissionDeps = {
  rpcClient?: LiveMissionRpcClient;
  nowMs?: () => number;
  cacheTtlMs?: number;
  negativeCacheTtlMs?: number;
  callTimeoutMs?: number;
  globalTimeoutMs?: number;
  maxUpstreamCalls?: number;
  evidence?: StaticEvidenceBundle;
  cacheState?: LiveMissionCacheState;
};

export function createLiveMissionCacheState(): LiveMissionCacheState {
  return {
    ttlEntry: null,
    inFlightPromise: null,
    immutableWasmCache: new Map<string, CachedWasmEntry>(),
  };
}

const defaultCacheState = createLiveMissionCacheState();

/** Resets TTL cache, in-flight coalescing state, and immutable WASM cache (for deterministic unit tests). */
export function resetLiveMissionCache(cacheState: LiveMissionCacheState = defaultCacheState): void {
  cacheState.ttlEntry = null;
  cacheState.inFlightPromise = null;
  cacheState.immutableWasmCache.clear();
}

async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label: string,
  globalSignal?: AbortSignal,
): Promise<T> {
  if (globalSignal?.aborted) {
    throw new Error(`Global live verification timeout before ${label}`);
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onGlobalAbort = () => {
    controller.abort(globalSignal?.reason);
  };
  globalSignal?.addEventListener("abort", onGlobalAbort, { once: true });

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    if (globalSignal) {
      globalSignal.addEventListener(
        "abort",
        () => {
          const reason =
            globalSignal.reason instanceof Error
              ? globalSignal.reason
              : new Error(`Global live verification timeout exceeded during ${label}`);
          reject(reason);
        },
        { once: true },
      );
    }
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`RPC call timed out after ${timeoutMs}ms: ${label}`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    globalSignal?.removeEventListener("abort", onGlobalAbort);
  }
}

function createDefaultRpcClient(
  rpcUrl: string,
  sourceAddr: string,
  timeoutMs: number,
): LiveMissionRpcClient {
  const server = new rpc.Server(rpcUrl, { timeout: timeoutMs });

  return {
    async getNetwork() {
      return server.getNetwork();
    },

    async getContractInstance(contractId: string): Promise<ContractInstanceReadResult> {
      const footprint = new Contract(contractId).getFootprint();
      const res = await server.getLedgerEntries(footprint);
      if (!res.entries.length || !res.entries[0]?.val) {
        return {
          latestLedger: res.latestLedger,
          executableType: "missing",
          wasmHashHex: null,
        };
      }
      const ledgerEntryData = res.entries[0].val;
      if (ledgerEntryData.type !== "contractData") {
        return {
          latestLedger: res.latestLedger,
          executableType: `unexpected_${ledgerEntryData.type}`,
          wasmHashHex: null,
        };
      }
      const scv = ledgerEntryData.value.val;
      if (scv.type !== "scvContractInstance") {
        return {
          latestLedger: res.latestLedger,
          executableType: `unexpected_${scv.type}`,
          wasmHashHex: null,
        };
      }
      const executable = scv.value.executable;
      if (executable.type === "contractExecutableWasm") {
        return {
          latestLedger: res.latestLedger,
          executableType: executable.type,
          wasmHashHex: Buffer.from(executable.value.value).toString("hex"),
        };
      }
      return {
        latestLedger: res.latestLedger,
        executableType: executable.type,
        wasmHashHex: null,
      };
    },

    async getContractWasmByHash(wasmHashHex: string): Promise<ContractWasmReadResult> {
      const key = xdr.LedgerKey.contractCode(
        new xdr.LedgerKeyContractCode({
          hash: new xdr.Hash(Buffer.from(wasmHashHex, "hex")),
        }),
      );
      const res = await server.getLedgerEntries(key);
      if (!res.entries.length || !res.entries[0]?.val) {
        return { latestLedger: res.latestLedger, wasmBytes: null };
      }
      const entry = res.entries[0].val;
      if (entry.type !== "contractCode") {
        return { latestLedger: res.latestLedger, wasmBytes: null };
      }
      return {
        latestLedger: res.latestLedger,
        wasmBytes: entry.value.code,
      };
    },

    async simulateReadOnly(
      contractId: string,
      method: string,
      args: ReturnType<Address["toScVal"]>[] = [],
    ): Promise<SimulationReadResult> {
      const account = new Account(sourceAddr, "0");
      const contract = new Contract(contractId);
      const tx = new TransactionBuilder(account, {
        fee: "100",
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(contract.call(method, ...args))
        .setTimeout(30)
        .build();

      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) {
        throw new Error(`Simulation failed on ${method}: ${sim.error}`);
      }
      if (!sim.result?.retval) {
        throw new Error(`Missing retval on ${method}`);
      }
      return {
        latestLedger: sim.latestLedger,
        value: scValToNative(sim.result.retval),
      };
    },
  };
}

function recordReadLedger(
  ledger: unknown,
  label: string,
  validLedgers: number[],
  errors: string[],
): void {
  if (typeof ledger !== "number" || !Number.isSafeInteger(ledger) || ledger <= 0) {
    errors.push(`Missing or invalid latestLedger on ${label}: ${String(ledger)}`);
    return;
  }
  validLedgers.push(ledger);
}

async function executeLiveFetchAndVerify(params: {
  rpcClient: LiveMissionRpcClient;
  ev: StaticEvidenceBundle;
  cache: LiveMissionCacheState;
  nowMs: () => number;
  cacheTtlMs: number;
  negativeCacheTtlMs: number;
  callTimeoutMs: number;
  globalTimeoutMs: number;
  maxUpstreamCalls: number;
}): Promise<LiveMissionPayload> {
  const {
    rpcClient,
    ev,
    cache,
    nowMs,
    cacheTtlMs,
    negativeCacheTtlMs,
    callTimeoutMs,
    globalTimeoutMs,
    maxUpstreamCalls,
  } = params;
  let upstreamCalls = 0;

  const globalController = new AbortController();
  let globalTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    globalController.abort(new Error(`Global RPC request timed out after ${globalTimeoutMs}ms`));
  }, globalTimeoutMs);

  const runRpcCall = async <T>(
    label: string,
    fn: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    if (upstreamCalls >= maxUpstreamCalls) {
      throw new Error(`Upstream RPC call budget exceeded (limit=${maxUpstreamCalls})`);
    }
    upstreamCalls += 1;
    return withTimeout(fn, callTimeoutMs, label, globalController.signal);
  };

  try {
    const verificationErrors: string[] = [];
    const net = await runRpcCall("getNetwork", (sig) => rpcClient.getNetwork(sig));

    let protocolVersion = 0;
    try {
      protocolVersion = parseStrictSafeNonNegInt(net.protocolVersion, "net.protocolVersion");
      if (protocolVersion <= 0) {
        verificationErrors.push(`Invalid protocolVersion: ${protocolVersion}`);
      }
    } catch (err) {
      verificationErrors.push(err instanceof Error ? err.message : "Invalid protocolVersion");
    }

    if (!isStellarContract(ev.contractId)) {
      verificationErrors.push(`Invalid expected contractId: ${ev.contractId}`);
    }
    if (!isStellarContract(ev.asset.contractId)) {
      verificationErrors.push(`Invalid expected asset contractId: ${ev.asset.contractId}`);
    }

    const netPassphrase = typeof net?.passphrase === "string" ? net.passphrase : "";
    if (netPassphrase !== Networks.TESTNET) {
      verificationErrors.push(
        `Unexpected RPC network passphrase: ${JSON.stringify(netPassphrase)} (expected ${Networks.TESTNET})`,
      );
      const wrongNetObservedAt = nowMs();
      const wrongNetPayload: LiveMissionPayload = {
        ok: false,
        transportOk: true,
        verified: false,
        dataState: "verification-failed",
        verificationErrors,
        source: "live-rpc",
        observedAtUtc: new Date(wrongNetObservedAt).toISOString(),
        cached: false,
        cacheAgeMs: 0,
        upstreamCallsThisRequest: upstreamCalls,
        latestLedger: 0,
        ledgerRange: null,
        atomicLedgerRead: false,
        protocolVersion,
        networkPassphrase: netPassphrase,
        contractId: ev.contractId,
        onChainWasmHash: "",
        wasmByteLength: 0,
        wasmHashMatches: false,
        assetContractId: ev.asset.contractId,
        assetSymbol: ev.asset.symbol,
        contractStatus: null,
        grants: null,
        approvedPairs: null,
        sacBalancesStroops: null,
        sacBalanceDeltasStroops: null,
        invariantOk: false,
        invariantLabel: "VERIFICATION FAILED: Wrong network passphrase",
        error: verificationErrors[0],
      };
      cache.ttlEntry = {
        payload: wrongNetPayload,
        cachedAtMs: wrongNetObservedAt,
        ttlMs: negativeCacheTtlMs,
      };
      return wrongNetPayload;
    }

    const [
      instanceRes,
      statusRes,
      grantsRes,
      pairsRes,
      vaultBalRes,
      ownerBalRes,
      vrBalRes,
      vvBalRes,
    ] = await Promise.all([
      runRpcCall("getContractInstance", (sig) =>
        rpcClient.getContractInstance(ev.contractId, sig),
      ),
      runRpcCall("status", (sig) => rpcClient.simulateReadOnly(ev.contractId, "status", [], sig)),
      runRpcCall("list_grants", (sig) =>
        rpcClient.simulateReadOnly(ev.contractId, "list_grants", [], sig),
      ),
      runRpcCall("list_approved_pairs", (sig) =>
        rpcClient.simulateReadOnly(ev.contractId, "list_approved_pairs", [], sig),
      ),
      runRpcCall("balance.vault", (sig) =>
        rpcClient.simulateReadOnly(
          ev.asset.contractId,
          "balance",
          [new Address(ev.contractId).toScVal()],
          sig,
        ),
      ),
      runRpcCall("balance.owner", (sig) =>
        rpcClient.simulateReadOnly(
          ev.asset.contractId,
          "balance",
          [new Address(ev.actors.owner.address).toScVal()],
          sig,
        ),
      ),
      runRpcCall("balance.vendor_research", (sig) =>
        rpcClient.simulateReadOnly(
          ev.asset.contractId,
          "balance",
          [new Address(ev.actors.vendor_research.address).toScVal()],
          sig,
        ),
      ),
      runRpcCall("balance.vendor_vision", (sig) =>
        rpcClient.simulateReadOnly(
          ev.asset.contractId,
          "balance",
          [new Address(ev.actors.vendor_vision.address).toScVal()],
          sig,
        ),
      ),
    ]);

    const readLedgers: number[] = [];
    recordReadLedger(instanceRes.latestLedger, "getContractInstance", readLedgers, verificationErrors);
    recordReadLedger(statusRes.latestLedger, "status", readLedgers, verificationErrors);
    recordReadLedger(grantsRes.latestLedger, "list_grants", readLedgers, verificationErrors);
    recordReadLedger(pairsRes.latestLedger, "list_approved_pairs", readLedgers, verificationErrors);
    recordReadLedger(vaultBalRes.latestLedger, "balance.vault", readLedgers, verificationErrors);
    recordReadLedger(ownerBalRes.latestLedger, "balance.owner", readLedgers, verificationErrors);
    recordReadLedger(vrBalRes.latestLedger, "balance.vendor_research", readLedgers, verificationErrors);
    recordReadLedger(vvBalRes.latestLedger, "balance.vendor_vision", readLedgers, verificationErrors);

    // Honest WASM verification: always check live contract instance executable hash, then use
    // content-addressed immutable WASM cache keyed by SHA-256 to avoid re-downloading 19 KB WASM.
    let onChainWasmHash = "";
    let wasmByteLength = 0;
    let wasmHashMatches = false;

    if (
      instanceRes.executableType !== "contractExecutableWasm" ||
      !instanceRes.wasmHashHex ||
      !/^[0-9a-f]{64}$/i.test(instanceRes.wasmHashHex)
    ) {
      verificationErrors.push(
        `Unexpected contract executable type on-chain: ${instanceRes.executableType}`,
      );
    } else {
      const instanceHashHex = instanceRes.wasmHashHex.toLowerCase();
      const cachedWasm = cache.immutableWasmCache.get(instanceHashHex);
      if (cachedWasm) {
        onChainWasmHash = cachedWasm.sha256;
        wasmByteLength = cachedWasm.byteLength;
      } else {
        const wasmRes = await runRpcCall("getContractWasmByHash", (sig) =>
          rpcClient.getContractWasmByHash(instanceHashHex, sig),
        );
        recordReadLedger(wasmRes.latestLedger, "getContractWasmByHash", readLedgers, verificationErrors);

        if (!wasmRes.wasmBytes || wasmRes.wasmBytes.length === 0) {
          verificationErrors.push(`Missing WASM bytecode on-chain for hash ${instanceHashHex}`);
        } else {
          const downloadedSha256 = crypto
            .createHash("sha256")
            .update(wasmRes.wasmBytes)
            .digest("hex");
          onChainWasmHash = downloadedSha256;
          wasmByteLength = wasmRes.wasmBytes.length;

          if (downloadedSha256 !== instanceHashHex) {
            verificationErrors.push(
              `WASM SHA-256 (${downloadedSha256}) does not match instance executable hash (${instanceHashHex})`,
            );
          } else {
            cache.immutableWasmCache.set(instanceHashHex, {
              sha256: downloadedSha256,
              byteLength: wasmRes.wasmBytes.length,
            });
          }
        }
      }

      if (onChainWasmHash) {
        if (onChainWasmHash !== ev.wasmHash.toLowerCase()) {
          verificationErrors.push(
            `WASM hash mismatch: on-chain=${onChainWasmHash}, expected=${ev.wasmHash}`,
          );
        } else if (onChainWasmHash === instanceHashHex) {
          wasmHashMatches = true;
        }
      }
    }

    const ledgerRange: LedgerRange | null =
      readLedgers.length > 0
        ? { min: Math.min(...readLedgers), max: Math.max(...readLedgers) }
        : null;
    const atomicLedgerRead =
      ledgerRange !== null &&
      readLedgers.length > 0 &&
      ledgerRange.min === ledgerRange.max &&
      !verificationErrors.some((e) => e.includes("latestLedger"));

    const statusParsed = parseContractStatus(statusRes.value);
    if (!statusParsed.ok) {
      verificationErrors.push(...statusParsed.errors);
    }
    const grantsParsed = parseGrants(grantsRes.value);
    if (!grantsParsed.ok) {
      verificationErrors.push(...grantsParsed.errors);
    }
    const pairsParsed = parseApprovedPairs(pairsRes.value);
    if (!pairsParsed.ok) {
      verificationErrors.push(...pairsParsed.errors);
    }
    const balancesParsed = parseSacBalances({
      vault: vaultBalRes.value,
      owner: ownerBalRes.value,
      vendor_research: vrBalRes.value,
      vendor_vision: vvBalRes.value,
    });
    if (!balancesParsed.ok) {
      verificationErrors.push(...balancesParsed.errors);
    }

    let invariantOk = false;
    let invariantLabel = "Verification failed before accounting check";

    if (statusParsed.ok) {
      const cs = statusParsed.value;
      if (cs.asset !== ev.asset.contractId) {
        verificationErrors.push(
          `Contract asset mismatch: on-chain=${cs.asset}, expected=${ev.asset.contractId}`,
        );
      }
      if (cs.owner !== ev.actors.owner.address) {
        verificationErrors.push(
          `Contract owner mismatch: on-chain=${cs.owner}, expected=${ev.actors.owner.address}`,
        );
      }
      if (cs.manager !== ev.actors.manager.address) {
        verificationErrors.push(
          `Contract manager mismatch: on-chain=${cs.manager}, expected=${ev.actors.manager.address}`,
        );
      }

      const inv = checkAccountingInvariant({
        funded: BigInt(cs.funded),
        spent: BigInt(cs.spent),
        unlocked: BigInt(cs.unlocked),
        activeAllocated: BigInt(cs.active_allocated),
        refunded: BigInt(cs.refunded),
        actualBalance: BigInt(cs.actual_token_balance),
      });
      if (!inv.ok) {
        verificationErrors.push(inv.reason ?? "Accounting invariant mismatch");
        invariantLabel = inv.reason ?? "Accounting invariant mismatch";
      } else if (inv.untrackedSurplus !== BigInt(cs.untracked_surplus)) {
        const msg = `Untracked surplus mismatch: computed=${inv.untrackedSurplus}, status=${cs.untracked_surplus}`;
        verificationErrors.push(msg);
        invariantLabel = msg;
      } else {
        invariantOk = true;
        invariantLabel = "PASS: funded == spent + unlocked + active_allocated + refunded";
      }

      if (grantsParsed.ok) {
        if (grantsParsed.value.length !== cs.grant_count) {
          verificationErrors.push(
            `Grant count mismatch: list_grants=${grantsParsed.value.length}, status.grant_count=${cs.grant_count}`,
          );
        }
        const grantsRemainingSum = grantsParsed.value.reduce(
          (acc, g) => acc + BigInt(g.remaining),
          0n,
        );
        if (grantsRemainingSum !== BigInt(cs.active_allocated)) {
          verificationErrors.push(
            `Grants remaining sum (${grantsRemainingSum}) !== status.active_allocated (${cs.active_allocated})`,
          );
        }
      }

      if (grantsParsed.ok && pairsParsed.ok) {
        const approvedSet = new Set(
          pairsParsed.value.map((p) => `${p.agent}:${p.vendor}`),
        );
        for (const g of grantsParsed.value) {
          const expectedPairApproved = approvedSet.has(`${g.agent}:${g.vendor}`);
          if (g.pair_approved !== expectedPairApproved) {
            verificationErrors.push(
              `Contradictory pair_approved on grant "${g.grant_id}": grant.pair_approved=${String(
                g.pair_approved,
              )}, list_approved_pairs=${String(expectedPairApproved)}`,
            );
          }
        }
      }

      if (balancesParsed.ok) {
        if (balancesParsed.value.vault !== cs.actual_token_balance) {
          verificationErrors.push(
            `SAC vault balance (${balancesParsed.value.vault}) !== status.actual_token_balance (${cs.actual_token_balance})`,
          );
        }
      }
    }

    let sacBalanceDeltasStroops: SacBalancesView | null = null;
    if (balancesParsed.ok) {
      const pre = ev.preDemoSacBalancesStroops;
      const b = balancesParsed.value;
      sacBalanceDeltasStroops = {
        vault: (BigInt(b.vault) - BigInt(pre.vault)).toString(),
        owner: (BigInt(b.owner) - BigInt(pre.owner)).toString(),
        vendor_research: (BigInt(b.vendor_research) - BigInt(pre.vendor_research)).toString(),
        vendor_vision: (BigInt(b.vendor_vision) - BigInt(pre.vendor_vision)).toString(),
      };
    }

    const observedAtMs = nowMs();
    const observedAtUtc = new Date(observedAtMs).toISOString();
    const verified = verificationErrors.length === 0;

    if (!verified) {
      const failedPayload: LiveMissionPayload = {
        ok: false,
        transportOk: true,
        verified: false,
        dataState: "verification-failed",
        verificationErrors,
        source: "live-rpc",
        observedAtUtc,
        cached: false,
        cacheAgeMs: 0,
        upstreamCallsThisRequest: upstreamCalls,
        latestLedger: ledgerRange?.max ?? 0,
        ledgerRange,
        atomicLedgerRead,
        protocolVersion,
        networkPassphrase: netPassphrase,
        contractId: ev.contractId,
        onChainWasmHash,
        wasmByteLength,
        wasmHashMatches,
        assetContractId: ev.asset.contractId,
        assetSymbol: ev.asset.symbol,
        contractStatus: statusParsed.ok ? statusParsed.value : null,
        grants: grantsParsed.ok ? grantsParsed.value : null,
        approvedPairs: pairsParsed.ok ? pairsParsed.value : null,
        sacBalancesStroops: balancesParsed.ok ? balancesParsed.value : null,
        sacBalanceDeltasStroops,
        invariantOk,
        invariantLabel:
          invariantOk && verificationErrors.length > 0
            ? `VERIFICATION FAILED: ${verificationErrors[0]}`
            : invariantLabel,
        error: `Live Soroban RPC verification failed (${verificationErrors.length}): ${verificationErrors[0]}`,
      };
      cache.ttlEntry = {
        payload: failedPayload,
        cachedAtMs: observedAtMs,
        ttlMs: negativeCacheTtlMs,
      };
      return failedPayload;
    }

    const payload: LiveMissionPayload = {
      ok: true,
      transportOk: true,
      verified: true,
      dataState: "live-verified",
      verificationErrors: [],
      source: "live-rpc",
      observedAtUtc,
      cached: false,
      cacheAgeMs: 0,
      upstreamCallsThisRequest: upstreamCalls,
      latestLedger: ledgerRange!.max,
      ledgerRange,
      atomicLedgerRead,
      protocolVersion,
      networkPassphrase: netPassphrase,
      contractId: ev.contractId,
      onChainWasmHash,
      wasmByteLength,
      wasmHashMatches: true,
      assetContractId: ev.asset.contractId,
      assetSymbol: ev.asset.symbol,
      contractStatus: statusParsed.value!,
      grants: grantsParsed.value!,
      approvedPairs: pairsParsed.value!,
      sacBalancesStroops: balancesParsed.value!,
      sacBalanceDeltasStroops: sacBalanceDeltasStroops!,
      invariantOk: true,
      invariantLabel,
    };

    cache.ttlEntry = { payload, cachedAtMs: observedAtMs, ttlMs: cacheTtlMs };
    return payload;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const failedAtMs = nowMs();
    const fallbackPayload: LiveMissionPayload = {
      ...ev.initialSnapshot,
      ok: false,
      transportOk: false,
      verified: false,
      dataState: "snapshot-fallback",
      verificationErrors: [],
      source: "verified-snapshot",
      cached: false,
      cacheAgeMs: 0,
      upstreamCallsThisRequest: upstreamCalls,
      error: `Live Soroban RPC query failed (${message}). Showing static fallback snapshot — NOT live RPC data.`,
    };
    cache.ttlEntry = {
      payload: fallbackPayload,
      cachedAtMs: failedAtMs,
      ttlMs: negativeCacheTtlMs,
    };
    return fallbackPayload;
  } finally {
    if (globalTimer !== undefined) {
      clearTimeout(globalTimer);
      globalTimer = undefined;
    }
  }
}

/**
 * Fetches, verifies, and caches live Soroban Testnet RPC state per Node/serverless instance with
 * single-flight coalescing, SDK per-call timeout (8s), overall HTTP response deadline (12s via
 * Promise.race), call budget guard (12 calls), immutable WASM caching, and short 5s negative-cache
 * protection on failures/mismatches.
 */
export async function fetchAndVerifyLiveMission(
  deps: LiveMissionDeps = {},
): Promise<LiveMissionPayload> {
  const nowMs = deps.nowMs ?? (() => Date.now());
  const cacheTtlMs = deps.cacheTtlMs ?? LIVE_CACHE_TTL_MS;
  const negativeCacheTtlMs = deps.negativeCacheTtlMs ?? NEGATIVE_CACHE_TTL_MS;
  const callTimeoutMs = deps.callTimeoutMs ?? RPC_CALL_TIMEOUT_MS;
  const globalTimeoutMs = deps.globalTimeoutMs ?? GLOBAL_REQUEST_TIMEOUT_MS;
  const maxUpstreamCalls = deps.maxUpstreamCalls ?? MAX_UPSTREAM_CALLS;
  const cache = deps.cacheState ?? defaultCacheState;
  const ev = deps.evidence ?? getStaticEvidence();

  if (cache.ttlEntry) {
    const ageMs = nowMs() - cache.ttlEntry.cachedAtMs;
    if (ageMs >= 0 && ageMs < cache.ttlEntry.ttlMs) {
      const entryPayload = cache.ttlEntry.payload;
      const isVerifiedEntry =
        entryPayload.verified &&
        entryPayload.transportOk &&
        entryPayload.dataState === "live-verified";
      return {
        ...entryPayload,
        dataState: isVerifiedEntry ? "cached-verified" : entryPayload.dataState,
        cached: true,
        cacheAgeMs: ageMs,
        upstreamCallsThisRequest: 0,
      };
    }
  }

  let isLeader = false;
  if (!cache.inFlightPromise) {
    isLeader = true;
    const rpcClient =
      deps.rpcClient ?? createDefaultRpcClient(ev.rpcUrl, ev.actors.owner.address, callTimeoutMs);
    cache.inFlightPromise = executeLiveFetchAndVerify({
      rpcClient,
      ev,
      cache,
      nowMs,
      cacheTtlMs,
      negativeCacheTtlMs,
      callTimeoutMs,
      globalTimeoutMs,
      maxUpstreamCalls,
    }).finally(() => {
      cache.inFlightPromise = null;
    });
  }

  const result = await cache.inFlightPromise;
  if (isLeader) {
    return result;
  }
  return {
    ...result,
    upstreamCallsThisRequest: 0,
  };
}
