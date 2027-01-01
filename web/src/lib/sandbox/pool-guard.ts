import { formatStroopsToDecimal, MAX_I128, parseDecimalToStroops } from "./policy-engine.mjs";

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

export type DeFiGuardPolicy = {
  expectedAssetContractId: string;
  maxUtilizationBps: number;
  minLiquidityCoverageBps: number;
  maxAllocationPctOfSafeBps: number;
  protocolCapStroops: bigint;
  requireFactoryVerified: boolean;
  emergencyHalt: boolean;
  maxSnapshotAgeSec: number;
};

export type RawDeFiPolicyInputs = {
  maxUtilPct: string;
  minCoverageMultiple: string;
  maxSharePct: string;
  protocolCapUsdc: string;
  emergencyHalt: boolean;
  expectedAssetContractId: string;
};

export type GuardReasonCode =
  | "EMERGENCY_HALT"
  | "ZERO_SAFE_DEPLOYABLE"
  | "PROTOCOL_CAP_ZERO"
  | "RPC_UNAVAILABLE"
  | "STALE_SNAPSHOT"
  | "WRONG_NETWORK"
  | "POOL_NOT_ACTIVE"
  | "FACTORY_UNVERIFIED"
  | "ASSET_MISMATCH"
  | "DECIMALS_MISMATCH"
  | "UTILIZATION_CIRCUIT_BREAKER"
  | "INSUFFICIENT_POOL_LIQUIDITY"
  | "LIQUIDITY_COVERAGE_BELOW_MIN"
  | "UNKNOWN";

export type GuardCheckItem = {
  code: GuardReasonCode | "OK";
  label: string;
  passed: boolean;
  detail: string;
};

export type GuardrailVerdict = {
  status: "BLOCKED" | "ELIGIBLE_UNSIGNED_ONLY";
  safeDeployableStroops: bigint;
  requestedStroops: bigint;
  approvedStroops: bigint;
  cappedByProtocolCap: boolean;
  cappedBySingleProtocolPct: boolean;
  postDepositUtilizationBps: number | null;
  liquidityCoverageBps: number | null;
  failedCodes: GuardReasonCode[];
  checks: GuardCheckItem[];
};

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
export const OFFICIAL_TESTNET_USDC_SAC =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

export const DEFAULT_DEFI_POLICY: DeFiGuardPolicy = {
  expectedAssetContractId: OFFICIAL_TESTNET_USDC_SAC,
  maxUtilizationBps: 8500,
  minLiquidityCoverageBps: 20000,
  maxAllocationPctOfSafeBps: 5000,
  protocolCapStroops: 50_000_000_000n,
  requireFactoryVerified: true,
  emergencyHalt: false,
  maxSnapshotAgeSec: 60,
};

const BPS_DENOMINATOR = 10_000n;
const PCT_STROOPS_PER_BPS = 100_000n;
const MULTIPLE_STROOPS_PER_BPS = 1_000n;
const MAX_DISPLAY_COVERAGE_BPS = 1_000_000n;
const MAX_FUTURE_SKEW_MS = 60_000;

const AMOUNT_PATTERN = /^(0|[1-9]\d{0,11})(\.\d{1,7})?$/;
const PCT_PATTERN = /^(0|[1-9]\d{0,2})(\.\d{1,2})?$/;
const MULTIPLE_PATTERN = /^(0|[1-9]\d{0,2})(\.\d{1,4})?$/;
const STROOPS_INT_PATTERN = /^\d+$/;
const CONTRACT_ID_PATTERN = /^C[A-Z2-7]{55}$/;

function formatBpsPercent(bps: bigint | number): string {
  const value = typeof bps === "bigint" ? bps : BigInt(bps);
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${sign}${whole}.${frac}%`;
}

function formatCoverageMultiple(bps: bigint | number): string {
  const value = typeof bps === "bigint" ? bps : BigInt(bps);
  const whole = value / BPS_DENOMINATOR;
  const frac = ((value % BPS_DENOMINATOR) / 100n).toString().padStart(2, "0");
  return `${whole}.${frac}x`;
}

function parseUnsignedStroopsString(value: unknown): bigint | null {
  if (typeof value !== "string" || !STROOPS_INT_PATTERN.test(value)) {
    return null;
  }
  const parsed = BigInt(value);
  if (parsed < 0n || parsed > MAX_I128) {
    return null;
  }
  return parsed;
}

/**
 * Separates "measured" from "no data": a failed probe, or a response without any pool reserve,
 * must never be shown as fresh or as 0% utilization.
 */
export function describePoolData(snapshot: PoolSnapshot): {
  snapshotKnown: boolean;
  utilizationKnown: boolean;
} {
  const snapshotKnown =
    !snapshot.probeError && snapshot.latestLedger > 0 && snapshot.reserveAssetContractId !== null;
  const totalSupplied = parseUnsignedStroopsString(snapshot.totalSuppliedStroops);
  return {
    snapshotKnown,
    utilizationKnown: snapshotKnown && totalSupplied !== null && totalSupplied > 0n,
  };
}

/** "rejected" is reserved for simulations the network actually answered with a rejection. */
export function describeSimulationOutcome(
  snapshot: PoolSnapshot,
): "ok" | "rejected" | "not_completed" {
  if (snapshot.unsignedSimulation) {
    return snapshot.unsignedSimulation.status === "Simulated OK" ? "ok" : "rejected";
  }
  return snapshot.probeFailure === "rejected" ? "rejected" : "not_completed";
}

function minBigInt(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

function validatePolicy(policy: DeFiGuardPolicy): void {
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) {
    throw new Error("policy: Must be a DeFiGuardPolicy object.");
  }
  if (
    typeof policy.expectedAssetContractId !== "string" ||
    !CONTRACT_ID_PATTERN.test(policy.expectedAssetContractId)
  ) {
    throw new Error(
      "policy.expectedAssetContractId: Must be a valid 56-character Soroban contract ID starting with C.",
    );
  }
  if (
    typeof policy.maxUtilizationBps !== "number" ||
    !Number.isInteger(policy.maxUtilizationBps) ||
    policy.maxUtilizationBps < 1 ||
    policy.maxUtilizationBps > 10_000
  ) {
    throw new Error("policy.maxUtilizationBps: Must be an integer between 1 and 10000.");
  }
  if (
    typeof policy.minLiquidityCoverageBps !== "number" ||
    !Number.isInteger(policy.minLiquidityCoverageBps) ||
    policy.minLiquidityCoverageBps < 10_000 ||
    policy.minLiquidityCoverageBps > 1_000_000
  ) {
    throw new Error(
      "policy.minLiquidityCoverageBps: Must be an integer between 10000 and 1000000.",
    );
  }
  if (
    typeof policy.maxAllocationPctOfSafeBps !== "number" ||
    !Number.isInteger(policy.maxAllocationPctOfSafeBps) ||
    policy.maxAllocationPctOfSafeBps < 0 ||
    policy.maxAllocationPctOfSafeBps > 10_000
  ) {
    throw new Error("policy.maxAllocationPctOfSafeBps: Must be an integer between 0 and 10000.");
  }
  if (
    typeof policy.protocolCapStroops !== "bigint" ||
    policy.protocolCapStroops < 0n ||
    policy.protocolCapStroops > MAX_I128
  ) {
    throw new Error(
      "policy.protocolCapStroops: Must be a non-negative bigint within Soroban i128 bounds.",
    );
  }
  if (typeof policy.requireFactoryVerified !== "boolean") {
    throw new Error("policy.requireFactoryVerified: Must be a boolean.");
  }
  if (typeof policy.emergencyHalt !== "boolean") {
    throw new Error("policy.emergencyHalt: Must be a boolean.");
  }
  if (
    typeof policy.maxSnapshotAgeSec !== "number" ||
    !Number.isInteger(policy.maxSnapshotAgeSec) ||
    policy.maxSnapshotAgeSec < 5 ||
    policy.maxSnapshotAgeSec > 3600
  ) {
    throw new Error("policy.maxSnapshotAgeSec: Must be an integer between 5 and 3600.");
  }
}

export function parsePolicyInputs(raw: RawDeFiPolicyInputs): DeFiGuardPolicy {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Policy inputs must be an object.");
  }

  if (typeof raw.maxUtilPct !== "string" || !PCT_PATTERN.test(raw.maxUtilPct)) {
    throw new Error("maxUtilPct: Enter a percentage from 0.01 to 100 with up to 2 decimals.");
  }
  const maxUtilBpsBig = parseDecimalToStroops(raw.maxUtilPct) / PCT_STROOPS_PER_BPS;
  if (maxUtilBpsBig < 1n || maxUtilBpsBig > BPS_DENOMINATOR) {
    throw new Error("maxUtilPct: Enter a percentage from 0.01 to 100 with up to 2 decimals.");
  }

  if (
    typeof raw.minCoverageMultiple !== "string" ||
    !MULTIPLE_PATTERN.test(raw.minCoverageMultiple)
  ) {
    throw new Error(
      "minCoverageMultiple: Enter a coverage multiple from 1 to 100 with up to 4 decimals.",
    );
  }
  const minCoverageBpsBig =
    parseDecimalToStroops(raw.minCoverageMultiple) / MULTIPLE_STROOPS_PER_BPS;
  if (minCoverageBpsBig < 10_000n || minCoverageBpsBig > 1_000_000n) {
    throw new Error(
      "minCoverageMultiple: Enter a coverage multiple from 1 to 100 with up to 4 decimals.",
    );
  }

  if (typeof raw.maxSharePct !== "string" || !PCT_PATTERN.test(raw.maxSharePct)) {
    throw new Error("maxSharePct: Enter a percentage from 0 to 100 with up to 2 decimals.");
  }
  const maxShareBpsBig = parseDecimalToStroops(raw.maxSharePct) / PCT_STROOPS_PER_BPS;
  if (maxShareBpsBig < 0n || maxShareBpsBig > BPS_DENOMINATOR) {
    throw new Error("maxSharePct: Enter a percentage from 0 to 100 with up to 2 decimals.");
  }

  if (typeof raw.protocolCapUsdc !== "string" || !AMOUNT_PATTERN.test(raw.protocolCapUsdc)) {
    throw new Error(
      "protocolCapUsdc: Enter a non-negative USDC amount with up to 12 digits and 7 decimals.",
    );
  }
  const protocolCapStroops = parseDecimalToStroops(raw.protocolCapUsdc);

  if (typeof raw.emergencyHalt !== "boolean") {
    throw new Error("emergencyHalt: Must be a boolean.");
  }

  if (
    typeof raw.expectedAssetContractId !== "string" ||
    !CONTRACT_ID_PATTERN.test(raw.expectedAssetContractId)
  ) {
    throw new Error(
      "expectedAssetContractId: Must be a valid 56-character Soroban contract ID starting with C.",
    );
  }

  const parsed: DeFiGuardPolicy = {
    expectedAssetContractId: raw.expectedAssetContractId,
    maxUtilizationBps: Number(maxUtilBpsBig),
    minLiquidityCoverageBps: Number(minCoverageBpsBig),
    maxAllocationPctOfSafeBps: Number(maxShareBpsBig),
    protocolCapStroops,
    requireFactoryVerified: DEFAULT_DEFI_POLICY.requireFactoryVerified,
    emergencyHalt: raw.emergencyHalt,
    maxSnapshotAgeSec: DEFAULT_DEFI_POLICY.maxSnapshotAgeSec,
  };

  validatePolicy(parsed);
  return parsed;
}

export function evaluatePoolGuardrails(params: {
  safeDeployableStroops: bigint;
  snapshot: PoolSnapshot | null;
  policy: DeFiGuardPolicy;
  nowMs?: number;
}): GuardrailVerdict {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    throw new Error("evaluatePoolGuardrails: params must be an object.");
  }

  const { safeDeployableStroops, snapshot, policy } = params;
  if (
    typeof safeDeployableStroops !== "bigint" ||
    safeDeployableStroops < 0n ||
    safeDeployableStroops > MAX_I128
  ) {
    throw new Error(
      "safeDeployableStroops: Must be a non-negative bigint within Soroban i128 bounds.",
    );
  }

  validatePolicy(policy);

  const nowMs = params.nowMs === undefined ? Date.now() : params.nowMs;
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs) || nowMs < 0) {
    throw new Error("nowMs: Must be a finite non-negative timestamp in milliseconds.");
  }

  const shareCap =
    (safeDeployableStroops * BigInt(policy.maxAllocationPctOfSafeBps)) / BPS_DENOMINATOR;
  const requestedStroops = minBigInt(
    safeDeployableStroops,
    minBigInt(shareCap, policy.protocolCapStroops),
  );
  const cappedBySingleProtocolPct =
    safeDeployableStroops > 0n &&
    shareCap < safeDeployableStroops &&
    shareCap <= policy.protocolCapStroops;
  const cappedByProtocolCap =
    safeDeployableStroops > 0n &&
    policy.protocolCapStroops < safeDeployableStroops &&
    policy.protocolCapStroops <= shareCap;

  const checks: GuardCheckItem[] = [];
  const failedCodes: GuardReasonCode[] = [];

  const record = (
    reasonCode: GuardReasonCode,
    label: string,
    passed: boolean,
    detail: string,
  ): void => {
    checks.push({
      code: passed ? "OK" : reasonCode,
      label,
      passed,
      detail,
    });
    if (!passed) {
      failedCodes.push(reasonCode);
    }
  };

  // 1. EMERGENCY_HALT
  record(
    "EMERGENCY_HALT",
    "Emergency halt switch",
    !policy.emergencyHalt,
    policy.emergencyHalt
      ? "Emergency halt is active; all DeFi deployments are blocked."
      : "Emergency halt is off.",
  );

  // 2. ZERO_SAFE_DEPLOYABLE
  const hasSafeDeployable = safeDeployableStroops > 0n;
  record(
    "ZERO_SAFE_DEPLOYABLE",
    "Safe deployable surplus",
    hasSafeDeployable,
    hasSafeDeployable
      ? `Safe deployable surplus is ${formatStroopsToDecimal(safeDeployableStroops)} USDC.`
      : "Safe deployable surplus is 0 USDC; no funds may be deployed.",
  );

  // 3. PROTOCOL_CAP_ZERO
  const protocolCapPositive = !(safeDeployableStroops > 0n && requestedStroops <= 0n);
  record(
    "PROTOCOL_CAP_ZERO",
    "Protocol allocation cap",
    protocolCapPositive,
    protocolCapPositive
      ? `Candidate allocation is ${formatStroopsToDecimal(requestedStroops)} USDC.`
      : "Effective allocation cap is 0 USDC (protocol cap or single-protocol share limit is 0).",
  );

  if (!snapshot) {
    record(
      "RPC_UNAVAILABLE",
      "Live Soroban RPC snapshot",
      false,
      "No live pool snapshot is available from Soroban RPC.",
    );

    return {
      status: "BLOCKED",
      safeDeployableStroops,
      requestedStroops,
      approvedStroops: 0n,
      cappedByProtocolCap,
      cappedBySingleProtocolPct,
      postDepositUtilizationBps: null,
      liquidityCoverageBps: null,
      failedCodes,
      checks,
    };
  }

  // 4. RPC_UNAVAILABLE
  const totalSupplied = parseUnsignedStroopsString(snapshot.totalSuppliedStroops);
  const totalBorrowed = parseUnsignedStroopsString(snapshot.totalBorrowedStroops);
  const availableLiquidity = parseUnsignedStroopsString(snapshot.availableLiquidityStroops);
  const backstopCredit = parseUnsignedStroopsString(snapshot.backstopCreditStroops);
  const validLedger =
    typeof snapshot.latestLedger === "number" &&
    Number.isInteger(snapshot.latestLedger) &&
    snapshot.latestLedger > 0;
  const stroopsValid =
    totalSupplied !== null &&
    totalBorrowed !== null &&
    availableLiquidity !== null &&
    backstopCredit !== null;
  const rpcOk = !snapshot.probeError && validLedger && stroopsValid;

  record(
    "RPC_UNAVAILABLE",
    "Live Soroban RPC snapshot",
    rpcOk,
    rpcOk
      ? `Verified live snapshot at ledger ${snapshot.latestLedger}.`
      : snapshot.probeError
        ? `RPC probe reported an error: ${snapshot.probeError}`
        : !validLedger
          ? `Invalid or missing latestLedger (${String(snapshot.latestLedger)}).`
          : "Snapshot contains invalid non-integer stroop balance fields.",
  );

  const { snapshotKnown, utilizationKnown } = describePoolData(snapshot);

  // 5. STALE_SNAPSHOT
  const checkedMs =
    typeof snapshot.checkedAt === "string" && snapshot.checkedAt.trim().length > 0
      ? Date.parse(snapshot.checkedAt)
      : Number.NaN;
  const maxAgeMs = policy.maxSnapshotAgeSec * 1000;
  const snapshotFresh =
    Number.isFinite(checkedMs) &&
    nowMs - checkedMs <= maxAgeMs &&
    checkedMs - nowMs <= MAX_FUTURE_SKEW_MS;

  record(
    snapshotKnown ? "STALE_SNAPSHOT" : "UNKNOWN",
    "Snapshot freshness",
    snapshotKnown && snapshotFresh,
    !snapshotKnown
      ? "No verified pool data; freshness cannot be confirmed."
      : !Number.isFinite(checkedMs)
      ? `Snapshot timestamp is unparseable (${String(snapshot.checkedAt)}).`
      : checkedMs - nowMs > MAX_FUTURE_SKEW_MS
        ? "Snapshot timestamp is more than 60 seconds in the future."
        : nowMs - checkedMs > maxAgeMs
          ? `Snapshot is stale (exceeds max age of ${policy.maxSnapshotAgeSec}s).`
          : `Snapshot is within the ${policy.maxSnapshotAgeSec}s freshness window.`,
  );

  // 6. WRONG_NETWORK
  const networkOk = snapshot.networkPassphrase === TESTNET_PASSPHRASE;
  record(
    "WRONG_NETWORK",
    "Stellar Testnet passphrase",
    networkOk,
    networkOk
      ? "Network passphrase matches Stellar Testnet."
      : `Unexpected network passphrase: "${snapshot.networkPassphrase}".`,
  );

  // 7. POOL_NOT_ACTIVE
  const poolActiveOk = snapshot.poolActive === true && snapshot.poolStatus === 0;
  record(
    "POOL_NOT_ACTIVE",
    "Pool active status",
    poolActiveOk,
    poolActiveOk
      ? "Pool is active (status 0)."
      : `Pool is not active (poolActive=${String(snapshot.poolActive)}, poolStatus=${String(snapshot.poolStatus)}).`,
  );

  // 8. FACTORY_UNVERIFIED
  const factoryOk = !policy.requireFactoryVerified || snapshot.factoryVerified === true;
  record(
    "FACTORY_UNVERIFIED",
    "Protocol factory verification",
    factoryOk,
    factoryOk
      ? policy.requireFactoryVerified
        ? `Pool verified by factory ${snapshot.factoryContractId ?? "unknown"}.`
        : "Factory verification not required by policy."
      : "Pool is not verified by the canonical protocol factory contract.",
  );

  // 9. ASSET_MISMATCH
  const assetOk = snapshot.reserveAssetContractId === policy.expectedAssetContractId;
  record(
    "ASSET_MISMATCH",
    "Reserve asset SAC exact match",
    assetOk,
    assetOk
      ? `Reserve asset matches expected SAC (${policy.expectedAssetContractId}).`
      : snapshot.reserveAssetSymbol === "USDC"
        ? `Symbol-only "USDC" match rejected: pool reserve SAC (${snapshot.reserveAssetContractId ?? "none"}) does not match expected Official USDC SAC (${policy.expectedAssetContractId}).`
        : `Reserve asset SAC (${snapshot.reserveAssetContractId ?? "none"}) does not match expected SAC (${policy.expectedAssetContractId}).`,
  );

  // 10. DECIMALS_MISMATCH
  const decimalsOk = snapshot.reserveDecimals === 7;
  record(
    "DECIMALS_MISMATCH",
    "7-decimal Stellar asset precision",
    decimalsOk,
    decimalsOk
      ? "Reserve asset uses standard 7 Stellar decimals."
      : `Reserve asset decimals (${String(snapshot.reserveDecimals)}) must be 7.`,
  );

  // 11. UTILIZATION_CIRCUIT_BREAKER
  const reportedUtilValid =
    typeof snapshot.utilizationBps === "number" &&
    Number.isInteger(snapshot.utilizationBps) &&
    snapshot.utilizationBps >= 0 &&
    snapshot.utilizationBps <= 10_000;

  const recomputedUtilBpsBig =
    totalSupplied !== null && totalBorrowed !== null && totalSupplied > 0n
      ? (totalBorrowed * BPS_DENOMINATOR) / totalSupplied
      : null;

  const effectiveUtilBpsBig = reportedUtilValid
    ? recomputedUtilBpsBig !== null && recomputedUtilBpsBig > BigInt(snapshot.utilizationBps)
      ? recomputedUtilBpsBig
      : BigInt(snapshot.utilizationBps)
    : null;

  const utilOk =
    utilizationKnown &&
    effectiveUtilBpsBig !== null && effectiveUtilBpsBig <= BigInt(policy.maxUtilizationBps);

  const postDepositUtilizationBps =
    totalSupplied !== null && totalBorrowed !== null && totalSupplied + requestedStroops > 0n
      ? Number((totalBorrowed * BPS_DENOMINATOR) / (totalSupplied + requestedStroops))
      : null;

  record(
    utilizationKnown ? "UTILIZATION_CIRCUIT_BREAKER" : "UNKNOWN",
    "Pool utilization circuit breaker",
    utilOk,
    !utilizationKnown
      ? "No verified pool balances; utilization cannot be evaluated."
      : !reportedUtilValid
      ? `Reported utilizationBps (${String(snapshot.utilizationBps)}) is invalid.`
      : utilOk
        ? `Effective utilization ${formatBpsPercent(effectiveUtilBpsBig!)} is within the ${formatBpsPercent(policy.maxUtilizationBps)} cap.`
        : recomputedUtilBpsBig !== null && recomputedUtilBpsBig > BigInt(snapshot.utilizationBps)
          ? `Utilization circuit breaker tripped: recomputed utilization ${formatBpsPercent(recomputedUtilBpsBig)} (reported ${formatBpsPercent(snapshot.utilizationBps)}) exceeds ${formatBpsPercent(policy.maxUtilizationBps)} limit.`
          : `Utilization circuit breaker tripped: ${formatBpsPercent(effectiveUtilBpsBig!)} exceeds ${formatBpsPercent(policy.maxUtilizationBps)} limit.`,
  );

  // 12. INSUFFICIENT_POOL_LIQUIDITY
  const liquiditySufficient =
    requestedStroops === 0n ||
    (availableLiquidity !== null && availableLiquidity >= requestedStroops);

  record(
    "INSUFFICIENT_POOL_LIQUIDITY",
    "Withdrawable pool liquidity",
    liquiditySufficient,
    requestedStroops === 0n
      ? "No deployment requested; liquidity check skipped."
      : availableLiquidity === null
        ? "Available pool liquidity could not be parsed."
        : liquiditySufficient
          ? `Available liquidity (${formatStroopsToDecimal(availableLiquidity)} USDC) covers requested ${formatStroopsToDecimal(requestedStroops)} USDC.`
          : `Available liquidity (${formatStroopsToDecimal(availableLiquidity)} USDC) is below requested ${formatStroopsToDecimal(requestedStroops)} USDC.`,
  );

  // 13. LIQUIDITY_COVERAGE_BELOW_MIN
  let liquidityCoverageBps: number | null = null;
  if (requestedStroops > 0n && availableLiquidity !== null) {
    const rawCoverageBps = (availableLiquidity * BPS_DENOMINATOR) / requestedStroops;
    liquidityCoverageBps = Number(
      rawCoverageBps > MAX_DISPLAY_COVERAGE_BPS ? MAX_DISPLAY_COVERAGE_BPS : rawCoverageBps,
    );
  }

  const coverageOk =
    requestedStroops === 0n ||
    (availableLiquidity !== null &&
      availableLiquidity * BPS_DENOMINATOR >=
        requestedStroops * BigInt(policy.minLiquidityCoverageBps));

  record(
    "LIQUIDITY_COVERAGE_BELOW_MIN",
    "Minimum liquidity coverage ratio",
    coverageOk,
    requestedStroops === 0n
      ? "No deployment requested; coverage ratio check skipped."
      : availableLiquidity === null || liquidityCoverageBps === null
        ? "Liquidity coverage ratio could not be computed."
        : coverageOk
          ? `Liquidity coverage ${formatCoverageMultiple(liquidityCoverageBps)} meets minimum ${formatCoverageMultiple(policy.minLiquidityCoverageBps)}.`
          : `Liquidity coverage ${formatCoverageMultiple(liquidityCoverageBps)} is below minimum ${formatCoverageMultiple(policy.minLiquidityCoverageBps)}.`,
  );

  const eligible = failedCodes.length === 0;
  return {
    status: eligible ? "ELIGIBLE_UNSIGNED_ONLY" : "BLOCKED",
    safeDeployableStroops,
    requestedStroops,
    approvedStroops: eligible ? requestedStroops : 0n,
    cappedByProtocolCap,
    cappedBySingleProtocolPct,
    postDepositUtilizationBps,
    liquidityCoverageBps,
    failedCodes,
    checks,
  };
}
