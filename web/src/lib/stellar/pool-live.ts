import {
  Account,
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export type PoolTargetId = "blend-testnet-v2" | "defindex-testnet";

export type UnsignedSimulationResult = {
  action: "supply_official_usdc" | "withdraw_probe";
  status: "Rejected during simulation" | "Simulated OK";
  txHash: null;
  minResourceFee: string | null;
  diagnostic: string;
};

export type PoolSnapshot = {
  targetId: PoolTargetId;
  protocolName: string;
  networkPassphrase: string;
  rpcUrl: string;
  checkedAt: string;
  latestLedger: number;
  poolContractId: string;
  factoryContractId: string | null;
  factoryVerified: boolean;
  poolStatus: number | null;
  poolActive: boolean;
  reserveAssetContractId: string | null;
  reserveAssetSymbol: string | null;
  reserveDecimals: number | null;
  totalSuppliedStroops: string;
  totalBorrowedStroops: string;
  availableLiquidityStroops: string;
  backstopCreditStroops: string;
  utilizationBps: number;
  poolMaxUtilBps: number | null;
  vaultCount?: number;
  checkedVaultCount?: number;
  failedVaultCount?: number;
  officialUsdcMatches?: number;
  probeError?: string | null;
  /** Why the probe failed: the RPC never answered, or the network rejected the simulation. */
  probeFailure?: "no_answer" | "rejected" | null;
  unsignedSimulation?: UnsignedSimulationResult | null;
};

export const SOROBAN_TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const TESTNET_NETWORK_PASSPHRASE = Networks.TESTNET;
export const OFFICIAL_USDC_SAC_ID =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
export const SIMULATION_SOURCE_ADDRESS =
  "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I";

export const BLEND_TESTNET_V2_POOL_ID =
  "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF";
export const BLEND_TESTNET_V2_FACTORY_ID =
  "CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6";
export const BLEND_TESTNET_USDC_SAC_ID =
  "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU";

export const DEFINDEX_TESTNET_DISCOVERY_URL =
  "https://api.defindex.io/vault/discover?network=testnet";

const BLEND_RATE_SCALAR = 1_000_000_000_000n;
const MAX_RPC_BYTES = 1024 * 1024;
const MAX_DISCOVERY_BYTES = 256 * 1024;
const RPC_TIMEOUT_MS = 6_000;
const DISCOVERY_TIMEOUT_MS = 6_000;
const ATTEMPT_DEADLINE_MS = 8_000;
const DEFINDEX_MAX_VAULTS = 6;
const CACHE_TTL_MS = 15_000;
const CONTRACT_ID_RE = /^C[A-Z2-7]{55}$/;
const UNSIGNED_SIM_AMOUNT_STROOPS = 10_000_000n; // 1.0000000 USDC

type RpcSimulationSuccess = {
  ok: true;
  latestLedger: number;
  minResourceFee: string | null;
  resultXdr: string;
  value: unknown;
};

type RpcSimulationRejected = {
  ok: false;
  latestLedger: number;
  minResourceFee: string | null;
  error: string;
};

type RpcSimulationOutcome = RpcSimulationSuccess | RpcSimulationRejected;

class SimulationRejectedError extends Error {}

/** True when the service never gave a usable answer, so asking once more is worthwhile. */
function isNoAnswer(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "TimeoutError" ||
    err.name === "AbortError" ||
    err instanceof TypeError || // fetch network failure
    /^HTTP (429|5\d\d)$/.test(err.message)
  );
}

function classifyProbeFailure(err: unknown): PoolSnapshot["probeFailure"] {
  if (err instanceof SimulationRejectedError) return "rejected";
  return isNoAnswer(err) ? "no_answer" : null;
}

function isLedger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= 0xffffffff
  );
}

export function sanitizeDiagnostic(raw: string): string {
  const collapsed = raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  const scrubbed = collapsed
    .replace(/\bS[A-Z2-7]{55}\b/g, "[REDACTED_SECRET]")
    .replace(
      /\b(secret|password|token|apikey|api_key|bearer)\s*[:=]\s*\S+/gi,
      "$1=[REDACTED]"
    );
  if (scrubbed.length <= 240) return scrubbed;
  return `${scrubbed.slice(0, 237)}...`;
}

async function readBoundedJson(
  response: Response,
  maxBytes: number
): Promise<unknown> {
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error("Response too large");
    }
    return JSON.parse(text);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("Response too large");
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

function buildUnsignedContractCallXdr(
  contractId: string,
  method: string,
  args: xdr.ScVal[]
): string {
  const sourceAccount = new Account(SIMULATION_SOURCE_ADDRESS, "0");
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(sourceAccount, {
    fee: "100",
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
  return tx.toXDR();
}

async function simulateContractCall(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  fetchFn: typeof fetch,
  signal: AbortSignal
): Promise<RpcSimulationOutcome> {
  const txXdr = buildUnsignedContractCallXdr(contractId, method, args);
  const rpcId = `pool-live:${method}:${contractId.slice(0, 8)}`;

  const response = await fetchFn(SOROBAN_TESTNET_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId,
      method: "simulateTransaction",
      params: { transaction: txXdr },
    }),
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    signal,
  });

  const rpc = (await readBoundedJson(response, MAX_RPC_BYTES)) as Record<
    string,
    unknown
  >;
  if (rpc?.jsonrpc !== "2.0") {
    throw new Error("Invalid JSON-RPC response");
  }
  if ("error" in rpc && rpc.error) {
    const errObj = rpc.error as Record<string, unknown>;
    const msg =
      typeof errObj.message === "string"
        ? errObj.message
        : "Soroban RPC error";
    throw new Error(sanitizeDiagnostic(msg));
  }
  const result = rpc.result as Record<string, unknown> | undefined;
  if (!result || typeof result !== "object") {
    throw new Error("Missing simulation result");
  }
  const latestLedger = isLedger(result.latestLedger) ? result.latestLedger : 0;
  const minResourceFee =
    typeof result.minResourceFee === "string" &&
    /^\d+$/.test(result.minResourceFee)
      ? result.minResourceFee
      : null;

  if (typeof result.error === "string" && result.error.length > 0) {
    return {
      ok: false,
      latestLedger,
      minResourceFee,
      error: sanitizeDiagnostic(result.error),
    };
  }

  const results = result.results;
  if (
    !Array.isArray(results) ||
    results.length === 0 ||
    typeof (results[0] as Record<string, unknown>)?.xdr !== "string"
  ) {
    return {
      ok: false,
      latestLedger,
      minResourceFee,
      error: "Simulation returned no XDR result",
    };
  }

  const resultXdr = (results[0] as { xdr: string }).xdr;
  const scVal = xdr.ScVal.fromXDR(resultXdr, "base64");
  const value = scValToNative(scVal);

  return {
    ok: true,
    latestLedger,
    minResourceFee,
    resultXdr,
    value,
  };
}

function toBigInt(value: unknown, fieldName: string): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isInteger(value)) {
    return BigInt(value);
  }
  if (typeof value === "string" && /^-?\d+$/.test(value)) {
    return BigInt(value);
  }
  throw new Error(`Expected integer for ${fieldName}`);
}

function toNonNegativeInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "bigint" && value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number(value);
  }
  return null;
}

function getRecordField(
  obj: unknown,
  key: string
): unknown {
  if (obj instanceof Map) {
    return obj.get(key);
  }
  if (obj && typeof obj === "object" && key in obj) {
    return (obj as Record<string, unknown>)[key];
  }
  return undefined;
}

function maxLedger(ledgers: number[]): number {
  let max = 0;
  for (const l of ledgers) {
    if (isLedger(l) && l > max) max = l;
  }
  return max;
}

async function simulateSupplyOfficialUsdc(
  fetchFn: typeof fetch,
  signal: AbortSignal
): Promise<{ ledger: number; result: UnsignedSimulationResult }> {
  const ownerVal = Address.fromString(SIMULATION_SOURCE_ADDRESS).toScVal();
  const requestStruct = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("address"),
      val: Address.fromString(OFFICIAL_USDC_SAC_ID).toScVal(),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("amount"),
      val: nativeToScVal(UNSIGNED_SIM_AMOUNT_STROOPS, { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("request_type"),
      val: xdr.ScVal.scvU32(0),
    }),
  ]);
  const requestsVec = xdr.ScVal.scvVec([requestStruct]);

  const outcome = await simulateContractCall(
    BLEND_TESTNET_V2_POOL_ID,
    "submit",
    [ownerVal, ownerVal, ownerVal, requestsVec],
    fetchFn,
    signal
  );

  if (outcome.ok) {
    return {
      ledger: outcome.latestLedger,
      result: {
        action: "supply_official_usdc",
        status: "Simulated OK",
        txHash: null,
        minResourceFee: outcome.minResourceFee,
        diagnostic:
          "Unsigned simulation succeeded on Testnet (not signed or submitted).",
      },
    };
  }

  return {
    ledger: outcome.latestLedger,
    result: {
      action: "supply_official_usdc",
      status: "Rejected during simulation",
      txHash: null,
      minResourceFee: outcome.minResourceFee,
      diagnostic: outcome.error,
    },
  };
}

async function inspectBlendTestnetV2(
  includeSimulation: boolean,
  fetchFn: typeof fetch
): Promise<PoolSnapshot> {
  const checkedAt = new Date().toISOString();
  const signal = AbortSignal.timeout(RPC_TIMEOUT_MS);
  const ledgers: number[] = [];

  try {
    const [factoryOutcome, configOutcome, reserveListOutcome] =
      await Promise.all([
        simulateContractCall(
          BLEND_TESTNET_V2_FACTORY_ID,
          "is_pool",
          [Address.fromString(BLEND_TESTNET_V2_POOL_ID).toScVal()],
          fetchFn,
          signal
        ),
        simulateContractCall(
          BLEND_TESTNET_V2_POOL_ID,
          "get_config",
          [],
          fetchFn,
          signal
        ),
        simulateContractCall(
          BLEND_TESTNET_V2_POOL_ID,
          "get_reserve_list",
          [],
          fetchFn,
          signal
        ),
      ]);

    ledgers.push(
      factoryOutcome.latestLedger,
      configOutcome.latestLedger,
      reserveListOutcome.latestLedger
    );

    if (!factoryOutcome.ok) {
      throw new SimulationRejectedError(`Factory check failed: ${factoryOutcome.error}`);
    }
    if (!configOutcome.ok) {
      throw new SimulationRejectedError(`Pool config check failed: ${configOutcome.error}`);
    }
    if (!reserveListOutcome.ok) {
      throw new SimulationRejectedError(`Reserve list check failed: ${reserveListOutcome.error}`);
    }

    const factoryVerified = factoryOutcome.value === true;
    const poolStatus = toNonNegativeInt(
      getRecordField(configOutcome.value, "status")
    );
    const poolActive = poolStatus === 0;

    const reserveList = Array.isArray(reserveListOutcome.value)
      ? reserveListOutcome.value.filter(
          (item): item is string =>
            typeof item === "string" && CONTRACT_ID_RE.test(item)
        )
      : [];

    const selectedReserveId = reserveList.includes(OFFICIAL_USDC_SAC_ID)
      ? OFFICIAL_USDC_SAC_ID
      : reserveList.includes(BLEND_TESTNET_USDC_SAC_ID)
        ? BLEND_TESTNET_USDC_SAC_ID
        : null;

    if (!selectedReserveId) {
      const simPromise = includeSimulation
        ? simulateSupplyOfficialUsdc(fetchFn, signal)
        : Promise.resolve(null);
      const simOut = await simPromise;
      if (simOut) ledgers.push(simOut.ledger);

      return {
        targetId: "blend-testnet-v2",
        protocolName: "Blend Protocol v2 (TestnetV2)",
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        rpcUrl: SOROBAN_TESTNET_RPC_URL,
        checkedAt,
        latestLedger: maxLedger(ledgers),
        poolContractId: BLEND_TESTNET_V2_POOL_ID,
        factoryContractId: BLEND_TESTNET_V2_FACTORY_ID,
        factoryVerified,
        poolStatus,
        poolActive,
        reserveAssetContractId: null,
        reserveAssetSymbol: null,
        reserveDecimals: null,
        totalSuppliedStroops: "0",
        totalBorrowedStroops: "0",
        availableLiquidityStroops: "0",
        backstopCreditStroops: "0",
        utilizationBps: 0,
        poolMaxUtilBps: null,
        probeError: "No USDC reserve found in Blend TestnetV2 reserve list.",
        unsignedSimulation: simOut ? simOut.result : null,
      };
    }

    const [
      reserveOutcome,
      balanceOutcome,
      symbolOutcome,
      decimalsOutcome,
      simOut,
    ] = await Promise.all([
      simulateContractCall(
        BLEND_TESTNET_V2_POOL_ID,
        "get_reserve",
        [Address.fromString(selectedReserveId).toScVal()],
        fetchFn,
        signal
      ),
      simulateContractCall(
        selectedReserveId,
        "balance",
        [Address.fromString(BLEND_TESTNET_V2_POOL_ID).toScVal()],
        fetchFn,
        signal
      ),
      simulateContractCall(selectedReserveId, "symbol", [], fetchFn, signal),
      simulateContractCall(selectedReserveId, "decimals", [], fetchFn, signal),
      includeSimulation
        ? simulateSupplyOfficialUsdc(fetchFn, signal)
        : Promise.resolve(null),
    ]);

    ledgers.push(
      reserveOutcome.latestLedger,
      balanceOutcome.latestLedger,
      symbolOutcome.latestLedger,
      decimalsOutcome.latestLedger
    );
    if (simOut) ledgers.push(simOut.ledger);

    if (!reserveOutcome.ok) {
      throw new SimulationRejectedError(`Reserve query failed: ${reserveOutcome.error}`);
    }
    if (!balanceOutcome.ok) {
      throw new SimulationRejectedError(`Token balance query failed: ${balanceOutcome.error}`);
    }

    const reserveData = getRecordField(reserveOutcome.value, "data");
    const reserveConfig = getRecordField(reserveOutcome.value, "config");

    const bSupply = toBigInt(getRecordField(reserveData, "b_supply"), "b_supply");
    const bRate = toBigInt(getRecordField(reserveData, "b_rate"), "b_rate");
    const dSupply = toBigInt(getRecordField(reserveData, "d_supply"), "d_supply");
    const dRate = toBigInt(getRecordField(reserveData, "d_rate"), "d_rate");
    const backstopCredit = toBigInt(
      getRecordField(reserveData, "backstop_credit"),
      "backstop_credit"
    );
    const poolTokenBalance = toBigInt(balanceOutcome.value, "balance");

    if (
      bSupply < 0n ||
      bRate < 0n ||
      dSupply < 0n ||
      dRate < 0n ||
      backstopCredit < 0n ||
      poolTokenBalance < 0n
    ) {
      throw new Error("Negative reserve metric returned by Soroban RPC");
    }

    const totalSupplied = (bSupply * bRate) / BLEND_RATE_SCALAR;
    const totalBorrowed = (dSupply * dRate) / BLEND_RATE_SCALAR;
    const availableLiquidity =
      poolTokenBalance > backstopCredit
        ? poolTokenBalance - backstopCredit
        : 0n;

    let utilizationBps = 0;
    if (totalSupplied > 0n) {
      const rawUtil = (totalBorrowed * 10000n) / totalSupplied;
      utilizationBps = Number(rawUtil > 10000n ? 10000n : rawUtil);
    }

    const maxUtilRaw = getRecordField(reserveConfig, "max_util");
    let poolMaxUtilBps: number | null = null;
    if (maxUtilRaw !== undefined && maxUtilRaw !== null) {
      const maxUtilBig = toBigInt(maxUtilRaw, "max_util");
      if (maxUtilBig >= 0n) {
        const bps = maxUtilBig / 1000n;
        poolMaxUtilBps = Number(bps > 10000n ? 10000n : bps);
      }
    }

    const reserveAssetSymbol =
      symbolOutcome.ok && typeof symbolOutcome.value === "string"
        ? sanitizeDiagnostic(symbolOutcome.value)
        : null;
    const reserveDecimals = decimalsOutcome.ok
      ? toNonNegativeInt(decimalsOutcome.value)
      : toNonNegativeInt(getRecordField(reserveConfig, "decimals"));

    return {
      targetId: "blend-testnet-v2",
      protocolName: "Blend Protocol v2 (TestnetV2)",
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      rpcUrl: SOROBAN_TESTNET_RPC_URL,
      checkedAt,
      latestLedger: maxLedger(ledgers),
      poolContractId: BLEND_TESTNET_V2_POOL_ID,
      factoryContractId: BLEND_TESTNET_V2_FACTORY_ID,
      factoryVerified,
      poolStatus,
      poolActive,
      reserveAssetContractId: selectedReserveId,
      reserveAssetSymbol,
      reserveDecimals,
      totalSuppliedStroops: totalSupplied.toString(),
      totalBorrowedStroops: totalBorrowed.toString(),
      availableLiquidityStroops: availableLiquidity.toString(),
      backstopCreditStroops: backstopCredit.toString(),
      utilizationBps,
      poolMaxUtilBps,
      probeError: null,
      unsignedSimulation: simOut ? simOut.result : null,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Blend TestnetV2 RPC probe failed";
    return {
      targetId: "blend-testnet-v2",
      protocolName: "Blend Protocol v2 (TestnetV2)",
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      rpcUrl: SOROBAN_TESTNET_RPC_URL,
      checkedAt,
      latestLedger: maxLedger(ledgers),
      poolContractId: BLEND_TESTNET_V2_POOL_ID,
      factoryContractId: BLEND_TESTNET_V2_FACTORY_ID,
      factoryVerified: false,
      poolStatus: null,
      poolActive: false,
      reserveAssetContractId: null,
      reserveAssetSymbol: null,
      reserveDecimals: null,
      totalSuppliedStroops: "0",
      totalBorrowedStroops: "0",
      availableLiquidityStroops: "0",
      backstopCreditStroops: "0",
      utilizationBps: 0,
      poolMaxUtilBps: null,
      probeError: sanitizeDiagnostic(message),
      probeFailure: classifyProbeFailure(err),
      unsignedSimulation: null,
    };
  }
}

function extractVaultAddresses(payload: unknown): string[] {
  let rawList: unknown[] = [];
  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (payload && typeof payload === "object") {
    const rec = payload as Record<string, unknown>;
    if (Array.isArray(rec.vaults)) rawList = rec.vaults;
    else if (Array.isArray(rec.data)) rawList = rec.data;
    else if (Array.isArray(rec.addresses)) rawList = rec.addresses;
  }

  const unique = new Set<string>();
  for (const item of rawList) {
    let candidate: unknown = item;
    if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      candidate = rec.address ?? rec.contractId ?? rec.vaultAddress ?? rec.id;
    }
    if (typeof candidate === "string" && CONTRACT_ID_RE.test(candidate)) {
      unique.add(candidate);
    }
  }
  return Array.from(unique);
}

function vaultAssetsIncludeOfficialUsdc(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  for (const entry of value) {
    if (entry === OFFICIAL_USDC_SAC_ID) return true;
    const addr =
      getRecordField(entry, "address") ?? getRecordField(entry, "asset");
    if (addr === OFFICIAL_USDC_SAC_ID) return true;
  }
  return false;
}

async function inspectDefindexTestnet(
  fetchFn: typeof fetch
): Promise<PoolSnapshot> {
  const checkedAt = new Date().toISOString();
  const discoverySignal = AbortSignal.timeout(DISCOVERY_TIMEOUT_MS);
  const ledgers: number[] = [];

  try {
    const discoveryRes = await fetchFn(DEFINDEX_TESTNET_DISCOVERY_URL, {
      method: "GET",
      headers: { Accept: "application/json" },
      redirect: "error",
      cache: "no-store",
      credentials: "omit",
      signal: discoverySignal,
    });

    const discoveryJson = await readBoundedJson(
      discoveryRes,
      MAX_DISCOVERY_BYTES
    );
    const vaults = extractVaultAddresses(discoveryJson);
    const sample = vaults.slice(0, DEFINDEX_MAX_VAULTS);

    if (sample.length === 0) {
      return {
        targetId: "defindex-testnet",
        protocolName: "DeFindex Vaults (Testnet)",
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        rpcUrl: SOROBAN_TESTNET_RPC_URL,
        checkedAt,
        latestLedger: 0,
        poolContractId: "defindex-testnet-discovery",
        factoryContractId: null,
        factoryVerified: false,
        poolStatus: null,
        poolActive: false,
        reserveAssetContractId: null,
        reserveAssetSymbol: null,
        reserveDecimals: null,
        totalSuppliedStroops: "0",
        totalBorrowedStroops: "0",
        availableLiquidityStroops: "0",
        backstopCreditStroops: "0",
        utilizationBps: 0,
        poolMaxUtilBps: null,
        vaultCount: 0,
        checkedVaultCount: 0,
        failedVaultCount: 0,
        officialUsdcMatches: 0,
        probeError: "DeFindex Testnet discovery returned no valid vault contracts.",
        unsignedSimulation: null,
      };
    }

    const rpcSignal = AbortSignal.timeout(RPC_TIMEOUT_MS);
    const probes = await Promise.all(
      sample.map(async (vaultId) => {
        try {
          const outcome = await simulateContractCall(
            vaultId,
            "get_assets",
            [],
            fetchFn,
            rpcSignal
          );
          return { vaultId, outcome, threw: null as string | null, noAnswer: false };
        } catch (err) {
          return {
            vaultId,
            outcome: null as RpcSimulationOutcome | null,
            threw: sanitizeDiagnostic(
              err instanceof Error ? err.message : "Vault probe failed"
            ),
            noAnswer: isNoAnswer(err),
          };
        }
      })
    );

    let failedVaultCount = 0;
    let officialUsdcMatches = 0;
    let firstError: string | null = null;
    let matchedVaultId: string | null = null;

    for (const probe of probes) {
      if (probe.outcome) {
        ledgers.push(probe.outcome.latestLedger);
        if (!probe.outcome.ok) {
          failedVaultCount++;
          if (!firstError) firstError = probe.outcome.error;
        } else if (vaultAssetsIncludeOfficialUsdc(probe.outcome.value)) {
          officialUsdcMatches++;
          if (!matchedVaultId) matchedVaultId = probe.vaultId;
        }
      } else {
        failedVaultCount++;
        if (!firstError) firstError = probe.threw;
      }
    }

    const allFailed = failedVaultCount === sample.length;
    const unansweredCount = probes.filter((probe) => !probe.outcome).length;
    const probeError = !allFailed
      ? null
      : unansweredCount > 0
      ? sanitizeDiagnostic(
          `No usable answer from ${unansweredCount}/${sample.length} sampled DeFindex Testnet vaults (${probes.find((probe) => probe.threw)?.threw}).`
        )
      : sanitizeDiagnostic(
          `All ${sample.length}/${sample.length} sampled DeFindex Testnet vaults rejected during simulation (${firstError ?? "Storage MissingValue"}).`
        );
    const probeFailure: PoolSnapshot["probeFailure"] = !allFailed
      ? null
      : unansweredCount === 0
        ? "rejected"
        : probes.some((probe) => probe.noAnswer)
          ? "no_answer"
          : null;

    return {
      targetId: "defindex-testnet",
      protocolName: "DeFindex Vaults (Testnet)",
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      rpcUrl: SOROBAN_TESTNET_RPC_URL,
      checkedAt,
      latestLedger: maxLedger(ledgers),
      poolContractId: matchedVaultId ?? sample[0],
      factoryContractId: null,
      factoryVerified: false,
      poolStatus: allFailed ? null : 0,
      poolActive: !allFailed,
      reserveAssetContractId: matchedVaultId ? OFFICIAL_USDC_SAC_ID : null,
      reserveAssetSymbol: matchedVaultId ? "USDC" : null,
      reserveDecimals: matchedVaultId ? 7 : null,
      totalSuppliedStroops: "0",
      totalBorrowedStroops: "0",
      availableLiquidityStroops: "0",
      backstopCreditStroops: "0",
      utilizationBps: 0,
      poolMaxUtilBps: null,
      vaultCount: vaults.length,
      checkedVaultCount: sample.length,
      failedVaultCount,
      officialUsdcMatches,
      probeError,
      probeFailure,
      unsignedSimulation: null,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "DeFindex Testnet discovery failed";
    return {
      targetId: "defindex-testnet",
      protocolName: "DeFindex Vaults (Testnet)",
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      rpcUrl: SOROBAN_TESTNET_RPC_URL,
      checkedAt,
      latestLedger: maxLedger(ledgers),
      poolContractId: "defindex-testnet-discovery",
      factoryContractId: null,
      factoryVerified: false,
      poolStatus: null,
      poolActive: false,
      reserveAssetContractId: null,
      reserveAssetSymbol: null,
      reserveDecimals: null,
      totalSuppliedStroops: "0",
      totalBorrowedStroops: "0",
      availableLiquidityStroops: "0",
      backstopCreditStroops: "0",
      utilizationBps: 0,
      poolMaxUtilBps: null,
      vaultCount: 0,
      checkedVaultCount: 0,
      failedVaultCount: 0,
      officialUsdcMatches: 0,
      probeError: sanitizeDiagnostic(message),
      probeFailure: classifyProbeFailure(err),
      unsignedSimulation: null,
    };
  }
}

/**
 * A second, independent limit: on the hosted site AbortSignal.timeout() was seen not to fire, which
 * left the request open. A held timer always settles.
 */
async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new DOMException("The live pool check did not finish in time.", "TimeoutError")),
      ms,
    );
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export async function inspectLivePool(opts: {
  target: PoolTargetId;
  includeSimulation?: boolean;
  fetchFn?: typeof fetch;
  /** Hard limit for one attempt; tests shorten it. */
  attemptDeadlineMs?: number;
}): Promise<PoolSnapshot> {
  const fetchFn = opts.fetchFn ?? fetch;
  const includeSimulation = opts.includeSimulation === true;

  const inspect = (): Promise<PoolSnapshot> => {
    if (opts.target === "blend-testnet-v2") {
      return inspectBlendTestnetV2(includeSimulation, fetchFn);
    }
    if (opts.target === "defindex-testnet") {
      return inspectDefindexTestnet(fetchFn);
    }
    throw new Error("Unsupported pool target.");
  };

  const attempt = () => withDeadline(inspect(), opts.attemptDeadlineMs ?? ATTEMPT_DEADLINE_MS);

  // Testnet RPC is occasionally slow: retry once, then report the failure honestly.
  const first = await attempt().catch((err: unknown) => {
    if (isNoAnswer(err)) return null;
    throw err;
  });
  return first === null || first.probeFailure === "no_answer" ? attempt() : first;
}

type CacheEntry = {
  expiresAtMs: number;
  snapshot: PoolSnapshot;
};

const poolLiveCache = new Map<string, CacheEntry>();

export function clearPoolLiveCache(): void {
  poolLiveCache.clear();
}

export async function inspectLivePoolCached(opts: {
  target: PoolTargetId;
  includeSimulation?: boolean;
  fetchFn?: typeof fetch;
  nowMs?: number;
}): Promise<PoolSnapshot> {
  const now = opts.nowMs ?? Date.now();
  const key = `${opts.target}:${opts.includeSimulation === true ? "1" : "0"}`;
  const existing = poolLiveCache.get(key);
  if (existing && existing.expiresAtMs > now) {
    return existing.snapshot;
  }
  const snapshot = await inspectLivePool(opts);
  // Caching an unanswered probe would make the next click repeat the same failure.
  if (snapshot.probeFailure === "no_answer") return snapshot;
  poolLiveCache.set(key, {
    expiresAtMs: now + CACHE_TTL_MS,
    snapshot,
  });
  return snapshot;
}
