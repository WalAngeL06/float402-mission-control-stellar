import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_DEFI_POLICY,
  OFFICIAL_TESTNET_USDC_SAC,
  TESTNET_PASSPHRASE,
  describePoolData,
  describeSimulationOutcome,
  evaluatePoolGuardrails,
  parsePolicyInputs,
  type DeFiGuardPolicy,
  type PoolSnapshot,
} from "./pool-guard.ts";

const NOW_ISO = "2026-12-31T21:33:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);

// Real live Blend TestnetV2 snapshot verified at ledger 6543653 (#13)
const BLEND_TESTNET_V2_LIVE_SNAPSHOT: PoolSnapshot = {
  targetId: "blend-testnet-v2",
  protocolName: "Blend Protocol v2 (TestnetV2)",
  networkPassphrase: TESTNET_PASSPHRASE,
  rpcUrl: "https://soroban-testnet.stellar.org",
  checkedAt: "2026-12-31T21:32:50.000Z",
  latestLedger: 6543653,
  poolContractId: "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF",
  factoryContractId: "CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6",
  factoryVerified: true,
  poolStatus: 0,
  poolActive: true,
  reserveAssetContractId: "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU",
  reserveAssetSymbol: "USDC",
  reserveDecimals: 7,
  totalSuppliedStroops: "5808997215285",
  totalBorrowedStroops: "5488353288793",
  availableLiquidityStroops: "320644000797",
  backstopCreditStroops: "2143860770",
  utilizationBps: 9448,
  poolMaxUtilBps: 9500,
  probeError: null,
  unsignedSimulation: {
    action: "supply_official_usdc",
    status: "Rejected during simulation",
    txHash: null,
    minResourceFee: null,
    diagnostic: "HostError: Error(Storage, MissingValue)",
  },
};

// Real live DeFindex Testnet discovery snapshot at ledger 6543653 (#13)
const DEFINDEX_TESTNET_ARCHIVED_SNAPSHOT: PoolSnapshot = {
  targetId: "defindex-testnet",
  protocolName: "DeFindex Testnet",
  networkPassphrase: TESTNET_PASSPHRASE,
  rpcUrl: "https://soroban-testnet.stellar.org",
  checkedAt: "2026-12-31T21:32:50.000Z",
  latestLedger: 6543653,
  poolContractId: "CBNKCU3HGFKHFOF7JTGXQCNKE3G3DXS5RDBQUKQMIIECYKXPIOUGB2S3",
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
  vaultCount: 16,
  checkedVaultCount: 16,
  failedVaultCount: 16,
  officialUsdcMatches: 0,
  probeError: null,
  unsignedSimulation: null,
};

function makeCompliantSnapshot(overrides: Partial<PoolSnapshot> = {}): PoolSnapshot {
  return {
    targetId: "blend-testnet-v2",
    protocolName: "Compliant Official USDC Pool (Synthetic)",
    networkPassphrase: TESTNET_PASSPHRASE,
    rpcUrl: "https://soroban-testnet.stellar.org",
    checkedAt: "2026-12-31T21:32:55.000Z",
    latestLedger: 6543653,
    poolContractId: "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF",
    factoryContractId: "CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6",
    factoryVerified: true,
    poolStatus: 0,
    poolActive: true,
    reserveAssetContractId: OFFICIAL_TESTNET_USDC_SAC,
    reserveAssetSymbol: "USDC",
    reserveDecimals: 7,
    totalSuppliedStroops: "1000000000000", // 100,000 USDC
    totalBorrowedStroops: "620000000000", // 62,000 USDC (6200 bps)
    availableLiquidityStroops: "380000000000", // 38,000 USDC
    backstopCreditStroops: "0",
    utilizationBps: 6200,
    poolMaxUtilBps: 9500,
    probeError: null,
    unsignedSimulation: null,
    ...overrides,
  };
}

test("Real Blend TestnetV2 live snapshot is BLOCKED with BOTH ASSET_MISMATCH and UTILIZATION_CIRCUIT_BREAKER", () => {
  const verdict = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n, // 2,000 USDC
    snapshot: BLEND_TESTNET_V2_LIVE_SNAPSHOT,
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });

  assert.equal(verdict.status, "BLOCKED");
  assert.equal(verdict.approvedStroops, 0n);
  assert.equal(verdict.requestedStroops, 10_000_000_000n); // 50% of 2,000 USDC = 1,000 USDC
  assert.equal(verdict.cappedBySingleProtocolPct, true);
  assert.equal(verdict.cappedByProtocolCap, false);
  assert.deepEqual(verdict.failedCodes, ["ASSET_MISMATCH", "UTILIZATION_CIRCUIT_BREAKER"]);

  const assetCheck = verdict.checks.find((c) => c.code === "ASSET_MISMATCH");
  assert.ok(assetCheck && !assetCheck.passed);
  assert.match(assetCheck.detail, /Symbol-only "USDC" match rejected/);

  const utilCheck = verdict.checks.find((c) => c.code === "UTILIZATION_CIRCUIT_BREAKER");
  assert.ok(utilCheck && !utilCheck.passed);
  assert.match(utilCheck.detail, /94\.48%/);

  // postDepositUtilizationBps = 5488353288793 * 10000 / (5808997215285 + 10000000000) = 9431
  assert.equal(verdict.postDepositUtilizationBps, 9431);
  // liquidityCoverageBps = 320644000797 * 10000 / 10000000000 = 320644
  assert.equal(verdict.liquidityCoverageBps, 320644);
});

test("Real DeFindex Testnet archived snapshot is BLOCKED fail-closed", () => {
  const verdict = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n, // 2,000 USDC
    snapshot: DEFINDEX_TESTNET_ARCHIVED_SNAPSHOT,
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });

  assert.equal(verdict.status, "BLOCKED");
  assert.equal(verdict.approvedStroops, 0n);
  assert.ok(verdict.failedCodes.includes("POOL_NOT_ACTIVE"));
  assert.ok(verdict.failedCodes.includes("FACTORY_UNVERIFIED"));
  assert.ok(verdict.failedCodes.includes("ASSET_MISMATCH"));
  assert.ok(verdict.failedCodes.includes("DECIMALS_MISMATCH"));
  assert.ok(verdict.failedCodes.includes("INSUFFICIENT_POOL_LIQUIDITY"));
  assert.ok(verdict.failedCodes.includes("LIQUIDITY_COVERAGE_BELOW_MIN"));
});

test("DeFindex without pool data reports UNKNOWN, never a passing freshness or utilization check", () => {
  // Shape returned by the live API on 2027-01-01 (ledger 6558361): every sampled vault rejected.
  const allVaultsRejected: PoolSnapshot = {
    ...DEFINDEX_TESTNET_ARCHIVED_SNAPSHOT,
    checkedVaultCount: 6,
    failedVaultCount: 6,
    probeError:
      "All 6/6 sampled DeFindex Testnet vaults rejected during simulation (HostError: Error(Storage, MissingValue)).",
  };
  // Vaults answered, but none holds the official USDC reserve.
  const noMatchingVault: PoolSnapshot = {
    ...DEFINDEX_TESTNET_ARCHIVED_SNAPSHOT,
    poolActive: true,
    poolStatus: 0,
    failedVaultCount: 2,
  };

  for (const snapshot of [allVaultsRejected, noMatchingVault]) {
    const verdict = evaluatePoolGuardrails({
      safeDeployableStroops: 20_000_000_000n,
      snapshot,
      policy: DEFAULT_DEFI_POLICY,
      nowMs: NOW_MS,
    });
    assert.equal(verdict.status, "BLOCKED");
    assert.equal(verdict.approvedStroops, 0n);
    for (const label of ["Snapshot freshness", "Pool utilization circuit breaker"]) {
      const check = verdict.checks.find((c) => c.label === label);
      assert.equal(check?.passed, false, label);
      assert.equal(check?.code, "UNKNOWN", label);
    }
    assert.deepEqual(describePoolData(snapshot), {
      snapshotKnown: false,
      utilizationKnown: false,
    });
  }
});

test("Pools with real data keep their normal freshness and utilization checks", () => {
  for (const snapshot of [BLEND_TESTNET_V2_LIVE_SNAPSHOT, makeCompliantSnapshot()]) {
    assert.deepEqual(describePoolData(snapshot), {
      snapshotKnown: true,
      utilizationKnown: true,
    });
  }
});

test("Simulation label says rejected only when the network actually rejected a simulation", () => {
  const unanswered = makeCompliantSnapshot({
    probeError: "The operation was aborted due to timeout",
    probeFailure: "no_answer",
  });
  const rejectedProbe = makeCompliantSnapshot({
    probeError: "All 6/6 sampled DeFindex Testnet vaults rejected during simulation.",
    probeFailure: "rejected",
  });
  assert.equal(describeSimulationOutcome(unanswered), "not_completed");
  assert.equal(describeSimulationOutcome(rejectedProbe), "rejected");
  assert.equal(describeSimulationOutcome(BLEND_TESTNET_V2_LIVE_SNAPSHOT), "rejected");
});

test("Synthetic compliant Official USDC pool is ELIGIBLE_UNSIGNED_ONLY with exact 50% share cap and protocolCapStroops", () => {
  // Case A: Capped by 50% single-protocol share (safe = 8,000 USDC -> requested = 4,000 USDC < 5,000 cap)
  const shareCapped = evaluatePoolGuardrails({
    safeDeployableStroops: 80_000_000_000n, // 8,000 USDC
    snapshot: makeCompliantSnapshot(),
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });

  assert.equal(shareCapped.status, "ELIGIBLE_UNSIGNED_ONLY");
  assert.equal(shareCapped.failedCodes.length, 0);
  assert.equal(shareCapped.requestedStroops, 40_000_000_000n); // 4,000 USDC
  assert.equal(shareCapped.approvedStroops, 40_000_000_000n);
  assert.equal(shareCapped.cappedBySingleProtocolPct, true);
  assert.equal(shareCapped.cappedByProtocolCap, false);
  // 62000 * 10000 / (100000 + 4000) = 5961 bps
  assert.equal(shareCapped.postDepositUtilizationBps, 5961);
  // 38000 / 4000 = 9.50x = 95000 bps
  assert.equal(shareCapped.liquidityCoverageBps, 95000);
  assert.ok(shareCapped.checks.every((c) => c.passed && c.code === "OK"));

  // Case B: Capped by protocolCapStroops (safe = 20,000 USDC -> 50% is 10,000 USDC, capped at 5,000 USDC)
  const protocolCapped = evaluatePoolGuardrails({
    safeDeployableStroops: 200_000_000_000n, // 20,000 USDC
    snapshot: makeCompliantSnapshot(),
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });

  assert.equal(protocolCapped.status, "ELIGIBLE_UNSIGNED_ONLY");
  assert.equal(protocolCapped.failedCodes.length, 0);
  assert.equal(protocolCapped.requestedStroops, 50_000_000_000n); // 5,000 USDC
  assert.equal(protocolCapped.approvedStroops, 50_000_000_000n);
  assert.equal(protocolCapped.cappedBySingleProtocolPct, false);
  assert.equal(protocolCapped.cappedByProtocolCap, true);
  // 38000 / 5000 = 7.60x = 76000 bps
  assert.equal(protocolCapped.liquidityCoverageBps, 76000);
});

test("Tampered low utilizationBps cannot bypass UTILIZATION_CIRCUIT_BREAKER", () => {
  const tampered = makeCompliantSnapshot({
    totalSuppliedStroops: "1000000000000", // 100,000 USDC
    totalBorrowedStroops: "920000000000", // 92,000 USDC -> real 9200 bps > 8500 bps
    availableLiquidityStroops: "80000000000", // 8,000 USDC
    utilizationBps: 5000, // tampered low value!
  });

  const verdict = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n, // 2,000 USDC -> requested 1,000 USDC
    snapshot: tampered,
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });

  assert.equal(verdict.status, "BLOCKED");
  assert.equal(verdict.approvedStroops, 0n);
  assert.deepEqual(verdict.failedCodes, ["UTILIZATION_CIRCUIT_BREAKER"]);
  const check = verdict.checks.find((c) => c.code === "UTILIZATION_CIRCUIT_BREAKER");
  assert.ok(check && /92\.00%/.test(check.detail) && /50\.00%/.test(check.detail));
});

test("EMERGENCY_HALT blocks even a fully compliant pool", () => {
  const policy: DeFiGuardPolicy = { ...DEFAULT_DEFI_POLICY, emergencyHalt: true };
  const verdict = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n,
    snapshot: makeCompliantSnapshot(),
    policy,
    nowMs: NOW_MS,
  });

  assert.equal(verdict.status, "BLOCKED");
  assert.equal(verdict.approvedStroops, 0n);
  assert.deepEqual(verdict.failedCodes, ["EMERGENCY_HALT"]);
});

test("STALE_SNAPSHOT rejects expired, future-skewed, and unparseable timestamps", () => {
  const stale = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n,
    snapshot: makeCompliantSnapshot({ checkedAt: "2026-12-31T21:31:59.000Z" }), // 61s old
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(stale.status, "BLOCKED");
  assert.deepEqual(stale.failedCodes, ["STALE_SNAPSHOT"]);

  const future = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n,
    snapshot: makeCompliantSnapshot({ checkedAt: "2026-12-31T21:34:01.000Z" }), // 61s in future
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(future.status, "BLOCKED");
  assert.deepEqual(future.failedCodes, ["STALE_SNAPSHOT"]);

  const invalidDate = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n,
    snapshot: makeCompliantSnapshot({ checkedAt: "not-a-timestamp" }),
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(invalidDate.status, "BLOCKED");
  assert.deepEqual(invalidDate.failedCodes, ["STALE_SNAPSHOT"]);
});

test("WRONG_NETWORK and FACTORY_UNVERIFIED block non-testnet or unverified pools", () => {
  const wrongNet = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n,
    snapshot: makeCompliantSnapshot({
      networkPassphrase: "Public Global Stellar Network ; September 2015",
    }),
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(wrongNet.status, "BLOCKED");
  assert.deepEqual(wrongNet.failedCodes, ["WRONG_NETWORK"]);

  const unverified = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n,
    snapshot: makeCompliantSnapshot({ factoryVerified: false }),
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(unverified.status, "BLOCKED");
  assert.deepEqual(unverified.failedCodes, ["FACTORY_UNVERIFIED"]);
});

test("INSUFFICIENT_POOL_LIQUIDITY and LIQUIDITY_COVERAGE_BELOW_MIN enforce exact stroop bounds", () => {
  // Available liquidity = 500 USDC, requested = 1,000 USDC -> both liquidity & coverage fail
  const insufficient = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n, // 2,000 USDC -> 50% = 1,000 USDC
    snapshot: makeCompliantSnapshot({
      availableLiquidityStroops: "5000000000", // 500 USDC
    }),
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(insufficient.status, "BLOCKED");
  assert.deepEqual(insufficient.failedCodes, [
    "INSUFFICIENT_POOL_LIQUIDITY",
    "LIQUIDITY_COVERAGE_BELOW_MIN",
  ]);
  assert.equal(insufficient.liquidityCoverageBps, 5000); // 0.50x

  // Available liquidity = 1,999.9999999 USDC (1 stroop shy of 2.00x of 1,000 USDC) -> only coverage fails
  const oneStroopShy = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n, // requested 1,000 USDC (10_000_000_000n)
    snapshot: makeCompliantSnapshot({
      availableLiquidityStroops: "19999999999",
    }),
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(oneStroopShy.status, "BLOCKED");
  assert.deepEqual(oneStroopShy.failedCodes, ["LIQUIDITY_COVERAGE_BELOW_MIN"]);

  // Exact 2.00x boundary (20_000_000_000n) -> ELIGIBLE_UNSIGNED_ONLY
  const exactBoundary = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n,
    snapshot: makeCompliantSnapshot({
      availableLiquidityStroops: "20000000000",
    }),
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(exactBoundary.status, "ELIGIBLE_UNSIGNED_ONLY");
  assert.equal(exactBoundary.liquidityCoverageBps, 20000);
});

test("ZERO_SAFE_DEPLOYABLE, PROTOCOL_CAP_ZERO, and RPC_UNAVAILABLE (null snapshot / invalid stroops)", () => {
  const zeroSafe = evaluatePoolGuardrails({
    safeDeployableStroops: 0n,
    snapshot: makeCompliantSnapshot(),
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(zeroSafe.status, "BLOCKED");
  assert.deepEqual(zeroSafe.failedCodes, ["ZERO_SAFE_DEPLOYABLE"]);
  assert.equal(zeroSafe.liquidityCoverageBps, null);

  const zeroCap = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n,
    snapshot: makeCompliantSnapshot(),
    policy: { ...DEFAULT_DEFI_POLICY, protocolCapStroops: 0n },
    nowMs: NOW_MS,
  });
  assert.equal(zeroCap.status, "BLOCKED");
  assert.deepEqual(zeroCap.failedCodes, ["PROTOCOL_CAP_ZERO"]);

  const nullSnap = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n,
    snapshot: null,
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(nullSnap.status, "BLOCKED");
  assert.deepEqual(nullSnap.failedCodes, ["RPC_UNAVAILABLE"]);
  assert.equal(nullSnap.approvedStroops, 0n);

  const badStroops = evaluatePoolGuardrails({
    safeDeployableStroops: 20_000_000_000n,
    snapshot: makeCompliantSnapshot({ availableLiquidityStroops: "123.45" }),
    policy: DEFAULT_DEFI_POLICY,
    nowMs: NOW_MS,
  });
  assert.equal(badStroops.status, "BLOCKED");
  assert.ok(badStroops.failedCodes.includes("RPC_UNAVAILABLE"));
});

test("parsePolicyInputs parses valid integer/decimal strings into exact stroops/bps and rejects malformed inputs", () => {
  const parsed = parsePolicyInputs({
    maxUtilPct: "82.5",
    minCoverageMultiple: "2.25",
    maxSharePct: "45.75",
    protocolCapUsdc: "12345.6789012",
    emergencyHalt: false,
    expectedAssetContractId: OFFICIAL_TESTNET_USDC_SAC,
  });

  assert.equal(parsed.maxUtilizationBps, 8250);
  assert.equal(parsed.minLiquidityCoverageBps, 22500);
  assert.equal(parsed.maxAllocationPctOfSafeBps, 4575);
  assert.equal(parsed.protocolCapStroops, 123_456_789_012n);
  assert.equal(parsed.emergencyHalt, false);
  assert.equal(parsed.requireFactoryVerified, true);
  assert.equal(parsed.maxSnapshotAgeSec, 60);

  const baseRaw = {
    maxUtilPct: "85",
    minCoverageMultiple: "2",
    maxSharePct: "50",
    protocolCapUsdc: "5000",
    emergencyHalt: false,
    expectedAssetContractId: OFFICIAL_TESTNET_USDC_SAC,
  };

  const invalidCases = [
    { ...baseRaw, maxUtilPct: "0" },
    { ...baseRaw, maxUtilPct: "100.01" },
    { ...baseRaw, maxUtilPct: "-5" },
    { ...baseRaw, maxUtilPct: "85.123" },
    { ...baseRaw, maxUtilPct: "1e2" },
    { ...baseRaw, minCoverageMultiple: "0.99" },
    { ...baseRaw, minCoverageMultiple: "100.0001" },
    { ...baseRaw, minCoverageMultiple: "-2" },
    { ...baseRaw, minCoverageMultiple: "2.12345" },
    { ...baseRaw, maxSharePct: "-1" },
    { ...baseRaw, maxSharePct: "101" },
    { ...baseRaw, protocolCapUsdc: "-100" },
    { ...baseRaw, protocolCapUsdc: "10.12345678" },
    { ...baseRaw, protocolCapUsdc: "1,000" },
    { ...baseRaw, expectedAssetContractId: "USDC" },
    { ...baseRaw, expectedAssetContractId: "GBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA" },
  ];

  for (const invalid of invalidCases) {
    assert.throws(() => parsePolicyInputs(invalid));
  }
});

test("evaluatePoolGuardrails rejects invalid policy bounds and negative safeDeployableStroops", () => {
  assert.throws(() =>
    evaluatePoolGuardrails({
      safeDeployableStroops: -1n,
      snapshot: makeCompliantSnapshot(),
      policy: DEFAULT_DEFI_POLICY,
      nowMs: NOW_MS,
    }),
  );

  const badPolicies: DeFiGuardPolicy[] = [
    { ...DEFAULT_DEFI_POLICY, maxUtilizationBps: 0 },
    { ...DEFAULT_DEFI_POLICY, maxUtilizationBps: 10001 },
    { ...DEFAULT_DEFI_POLICY, maxUtilizationBps: 85.5 },
    { ...DEFAULT_DEFI_POLICY, minLiquidityCoverageBps: 9999 },
    { ...DEFAULT_DEFI_POLICY, minLiquidityCoverageBps: 1_000_001 },
    { ...DEFAULT_DEFI_POLICY, maxAllocationPctOfSafeBps: -1 },
    { ...DEFAULT_DEFI_POLICY, maxAllocationPctOfSafeBps: 10001 },
    { ...DEFAULT_DEFI_POLICY, protocolCapStroops: -1n },
    { ...DEFAULT_DEFI_POLICY, maxSnapshotAgeSec: 4 },
    { ...DEFAULT_DEFI_POLICY, maxSnapshotAgeSec: 3601 },
  ];

  for (const policy of badPolicies) {
    assert.throws(() =>
      evaluatePoolGuardrails({
        safeDeployableStroops: 10_000_000_000n,
        snapshot: makeCompliantSnapshot(),
        policy,
        nowMs: NOW_MS,
      }),
    );
  }
});
