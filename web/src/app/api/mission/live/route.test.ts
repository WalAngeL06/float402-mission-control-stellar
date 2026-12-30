import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import { Address, Networks } from "@stellar/stellar-sdk";
import { getStaticEvidence, resolveMissionPayload, type StaticEvidenceBundle } from "../../../../lib/stellar/evidence.ts";
import {
  createLiveMissionCacheState,
  fetchAndVerifyLiveMission,
  LIVE_CACHE_TTL_MS,
  resetLiveMissionCache,
  type LiveMissionRpcClient,
} from "./live-mission.ts";
import { dynamic, GET } from "./route.ts";

const OWNER_ADDR = "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I";
const MANAGER_ADDR = "GDBRVEOL4L3ORKNEBJMUKQE3ZCLG4QVLF672UQX3U26PYESMXSMWVPGO";
const RESEARCH_ADDR = "GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW";
const VISION_ADDR = "GCONQXSRTF2IJ5SUIKDVJQWHSKPLRX7FOXUKA25OLYCOPNKKUKGBVSXE";
const VENDOR_R_ADDR = "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2";
const VENDOR_V_ADDR = "GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL";
const CONTRACT_ID = "CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ";
const ASSET_ID = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const FAKE_WASM_BYTES = Uint8Array.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
const EXPECTED_WASM_HASH = crypto.createHash("sha256").update(FAKE_WASM_BYTES).digest("hex");

function makeTestEvidence(): StaticEvidenceBundle {
  return {
    project: "Float402 Mission Control",
    version: "v2-owner-allowlist",
    hackathon: "Stellar Hacks: Full Orbit 2026",
    network: "testnet",
    networkPassphrase: Networks.TESTNET,
    rpcUrl: "https://soroban-testnet.stellar.org",
    explorerBase: "https://stellar.expert/explorer/testnet",
    contractId: CONTRACT_ID,
    wasmHash: EXPECTED_WASM_HASH,
    wasmByteLength: FAKE_WASM_BYTES.length,
    previousV1Reference: {
      gitTag: "v1-trusted-manager",
      commit: "dcca4f7",
      contractId: "CAW4WZ3L3BXK7A7XAK4L3F45DO4WDZ2NUYNIDLRJ27DFNHXY4LDUHH4D",
      wasmHash: "deac71e988976dd3a5165fa7cd7898592e8df854481cd041d5ca5d0735b2dbd1",
    },
    missionExpiry: 1799100079,
    grantExpiry: 1798581679,
    asset: {
      symbol: "USDC",
      code: "USDC",
      issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      contractId: ASSET_ID,
      decimals: 7,
      stroopsPerUnit: "10000000",
    },
    actors: {
      owner: { alias: "f402-owner", address: OWNER_ADDR, role: "Owner" },
      manager: { alias: "f402-manager", address: MANAGER_ADDR, role: "Manager" },
      research: { alias: "f402-research", address: RESEARCH_ADDR, role: "Research" },
      vision: { alias: "f402-vision", address: VISION_ADDR, role: "Vision" },
      vendor_research: { alias: "f402-vendor-research", address: VENDOR_R_ADDR, role: "VR" },
      vendor_vision: { alias: "f402-vendor-vision", address: VENDOR_V_ADDR, role: "VV" },
    },
    preDemoSacBalancesStroops: {
      vault: "0",
      owner: "47000000",
      vendor_research: "2000000",
      vendor_vision: "1000000",
    },
    expectedAccounting: {
      fundedStroops: "10000000",
      researchCapStroops: "4000000",
      visionCapStroops: "3000000",
      initialReserveStroops: "3000000",
      researchSpentStroops: "2000000",
      visionSpentStroops: "1000000",
      totalSpentStroops: "3000000",
      refundedStroops: "7000000",
      vaultFinalBalanceStroops: "0",
    },
    historicalTransferDeltasStroops: {
      vault: "0",
      owner: "-3000000",
      vendor_research: "2000000",
      vendor_vision: "1000000",
    },
    historicalTransferTotalStroops: "20000000",
    confirmedTxs: [],
    rejectedSimulations: [],
    postCloseUnsignedProbes: [],
    initialSnapshot: {
      ok: false,
      transportOk: false,
      verified: false,
      dataState: "snapshot-fallback",
      verificationErrors: [],
      source: "verified-snapshot",
      observedAtUtc: "2026-12-28T22:10:25.588Z",
      cached: false,
      cacheAgeMs: 0,
      upstreamCallsThisRequest: 0,
      latestLedger: 6494431,
      ledgerRange: { min: 6494431, max: 6494431 },
      atomicLedgerRead: null,
      protocolVersion: 30,
      networkPassphrase: Networks.TESTNET,
      contractId: CONTRACT_ID,
      onChainWasmHash: EXPECTED_WASM_HASH,
      wasmByteLength: FAKE_WASM_BYTES.length,
      wasmHashMatches: true,
      assetContractId: ASSET_ID,
      assetSymbol: "USDC",
      contractStatus: {
        owner: OWNER_ADDR,
        manager: MANAGER_ADDR,
        asset: ASSET_ID,
        mission_expiry: "1799100079",
        status: 2,
        funded: "10000000",
        spent: "3000000",
        unlocked: "0",
        active_allocated: "0",
        refunded: "7000000",
        grant_count: 2,
        actual_token_balance: "0",
        untracked_surplus: "0",
        expired: false,
      },
      grants: [],
      approvedPairs: [],
      sacBalancesStroops: {
        vault: "0",
        owner: "44000000",
        vendor_research: "4000000",
        vendor_vision: "2000000",
      },
      sacBalanceDeltasStroops: {
        vault: "0",
        owner: "-3000000",
        vendor_research: "2000000",
        vendor_vision: "1000000",
      },
      invariantOk: true,
      invariantLabel: "PASS: funded == spent + unlocked + active_allocated + refunded",
    },
  };
}

function makeMockRpc(overrides: {
  passphrase?: string;
  protocolVersion?: string | number;
  status?: Record<string, unknown>;
  grants?: unknown;
  pairs?: unknown;
  wasmBytes?: Uint8Array;
  instanceHashHex?: string;
  executableType?: string;
  vaultBalance?: unknown;
  ownerBalance?: unknown;
  vrBalance?: unknown;
  vvBalance?: unknown;
  ledgers?: Partial<Record<string, number>>;
  delayMs?: number;
  throwOn?: string;
} = {}) {
  const counts = {
    getNetwork: 0,
    getContractInstance: 0,
    getContractWasmByHash: 0,
    simulateReadOnly: 0,
  };

  const defaultLedger = 6494500;
  const ledgerFor = (key: string) => overrides.ledgers?.[key] ?? defaultLedger;

  const baseStatus: Record<string, unknown> = {
    owner: OWNER_ADDR,
    manager: MANAGER_ADDR,
    asset: ASSET_ID,
    mission_expiry: 1799100079n,
    status: 2,
    funded: 10_000_000n,
    spent: 3_000_000n,
    unlocked: 0n,
    active_allocated: 0n,
    refunded: 7_000_000n,
    grant_count: 2,
    actual_token_balance: 0n,
    untracked_surplus: 0n,
    expired: false,
    ...(overrides.status ?? {}),
  };

  const baseGrants = overrides.grants ?? [
    {
      grant_id: "research",
      agent: RESEARCH_ADDR,
      vendor: VENDOR_R_ADDR,
      cap: 4_000_000n,
      spent: 2_000_000n,
      remaining: 0n,
      max_per_payment: 2_000_000n,
      expiry: 1798581679n,
      revoked: false,
      computed_status: 1,
      pair_approved: true,
    },
    {
      grant_id: "vision",
      agent: VISION_ADDR,
      vendor: VENDOR_V_ADDR,
      cap: 3_000_000n,
      spent: 1_000_000n,
      remaining: 0n,
      max_per_payment: 2_500_000n,
      expiry: 1798581679n,
      revoked: false,
      computed_status: 1,
      pair_approved: true,
    },
  ];

  const basePairs = overrides.pairs ?? [
    { agent: RESEARCH_ADDR, vendor: VENDOR_R_ADDR },
    { agent: VISION_ADDR, vendor: VENDOR_V_ADDR },
  ];

  const maybeDelayAndThrow = async (label: string, signal?: AbortSignal) => {
    if (overrides.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, overrides.delayMs);
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(t);
            reject(new Error("Aborted"));
          },
          { once: true },
        );
      });
    }
    if (overrides.throwOn === label) {
      throw new Error(`Simulated RPC error on ${label}`);
    }
  };

  const client: LiveMissionRpcClient = {
    async getNetwork(signal) {
      counts.getNetwork += 1;
      await maybeDelayAndThrow("getNetwork", signal);
      return {
        passphrase: overrides.passphrase ?? Networks.TESTNET,
        protocolVersion: overrides.protocolVersion ?? "30",
      };
    },
    async getContractInstance(_contractId, signal) {
      counts.getContractInstance += 1;
      await maybeDelayAndThrow("getContractInstance", signal);
      return {
        latestLedger: ledgerFor("getContractInstance"),
        executableType: overrides.executableType ?? "contractExecutableWasm",
        wasmHashHex: overrides.instanceHashHex ?? EXPECTED_WASM_HASH,
      };
    },
    async getContractWasmByHash(_wasmHashHex, signal) {
      counts.getContractWasmByHash += 1;
      await maybeDelayAndThrow("getContractWasmByHash", signal);
      return {
        latestLedger: ledgerFor("getContractWasmByHash"),
        wasmBytes: overrides.wasmBytes ?? FAKE_WASM_BYTES,
      };
    },
    async simulateReadOnly(contractId, method, args = [], signal) {
      counts.simulateReadOnly += 1;
      await maybeDelayAndThrow(method, signal);
      if (contractId === CONTRACT_ID) {
        if (method === "status") return { latestLedger: ledgerFor("status"), value: baseStatus };
        if (method === "list_grants") return { latestLedger: ledgerFor("list_grants"), value: baseGrants };
        if (method === "list_approved_pairs") {
          return { latestLedger: ledgerFor("list_approved_pairs"), value: basePairs };
        }
      }
      if (contractId === ASSET_ID && method === "balance" && args[0]) {
        const addrHex = args[0].toXDR("hex");
        const balanceByAddrHex: Record<string, unknown> = {
          [new Address(CONTRACT_ID).toScVal().toXDR("hex")]:
            "vaultBalance" in overrides ? overrides.vaultBalance : 0n,
          [new Address(OWNER_ADDR).toScVal().toXDR("hex")]:
            "ownerBalance" in overrides ? overrides.ownerBalance : 44_000_000n,
          [new Address(VENDOR_R_ADDR).toScVal().toXDR("hex")]:
            "vrBalance" in overrides ? overrides.vrBalance : 4_000_000n,
          [new Address(VENDOR_V_ADDR).toScVal().toXDR("hex")]:
            "vvBalance" in overrides ? overrides.vvBalance : 2_000_000n,
        };
        return {
          latestLedger: ledgerFor("balance"),
          value: addrHex in balanceByAddrHex ? balanceByAddrHex[addrHex] : 0n,
        };
      }
      return { latestLedger: ledgerFor("balance"), value: 0n };
    },
  };

  return { client, counts };
}

describe("GET /api/mission/live verification, caching, coalescing & fail-closed checks", () => {
  it("verifies live RPC path, hits 15s TTL cache, and preserves immutable WASM cache across TTL expiry", async () => {
    let clockMs = 1_767_000_000_000;
    const cacheState = createLiveMissionCacheState();
    const ev = makeTestEvidence();
    const { client, counts } = makeMockRpc();

    // 1. Cold live verified request
    const res1 = await fetchAndVerifyLiveMission({
      rpcClient: client,
      nowMs: () => clockMs,
      evidence: ev,
      cacheState,
    });
    assert.equal(res1.transportOk, true);
    assert.equal(res1.verified, true);
    assert.equal(res1.dataState, "live-verified");
    assert.equal(res1.cached, false);
    assert.equal(res1.cacheAgeMs, 0);
    assert.equal(res1.upstreamCallsThisRequest, 10);
    assert.equal(res1.atomicLedgerRead, true);
    assert.deepEqual(res1.ledgerRange, { min: 6494500, max: 6494500 });
    assert.equal(res1.wasmHashMatches, true);
    assert.equal(res1.invariantOk, true);
    assert.equal(counts.getContractWasmByHash, 1);

    // 2. TTL cache hit after 5s (zero upstream RPC calls)
    clockMs += 5_000;
    const res2 = await fetchAndVerifyLiveMission({
      rpcClient: client,
      nowMs: () => clockMs,
      evidence: ev,
      cacheState,
    });
    assert.equal(res2.transportOk, true);
    assert.equal(res2.verified, true);
    assert.equal(res2.dataState, "cached-verified");
    assert.equal(res2.cached, true);
    assert.equal(res2.cacheAgeMs, 5_000);
    assert.equal(res2.upstreamCallsThisRequest, 0);
    assert.equal(res2.observedAtUtc, res1.observedAtUtc);
    assert.equal(counts.getNetwork, 1);

    // 3. TTL expiry after 15s: refreshes live state, checks getContractInstance, does NOT re-download WASM
    clockMs += LIVE_CACHE_TTL_MS;
    const res3 = await fetchAndVerifyLiveMission({
      rpcClient: client,
      nowMs: () => clockMs,
      evidence: ev,
      cacheState,
    });
    assert.equal(res3.dataState, "live-verified");
    assert.equal(res3.cached, false);
    assert.equal(res3.upstreamCallsThisRequest, 9);
    assert.equal(counts.getContractInstance, 2);
    assert.equal(counts.getContractWasmByHash, 1);
  });

  it("coalesces concurrent requests via single-flight inFlightPromise", async () => {
    const clockMs = 1_767_000_000_000;
    const cacheState = createLiveMissionCacheState();
    const ev = makeTestEvidence();
    const { client, counts } = makeMockRpc({ delayMs: 20 });

    const results = await Promise.all([
      fetchAndVerifyLiveMission({ rpcClient: client, nowMs: () => clockMs, evidence: ev, cacheState }),
      fetchAndVerifyLiveMission({ rpcClient: client, nowMs: () => clockMs, evidence: ev, cacheState }),
      fetchAndVerifyLiveMission({ rpcClient: client, nowMs: () => clockMs, evidence: ev, cacheState }),
      fetchAndVerifyLiveMission({ rpcClient: client, nowMs: () => clockMs, evidence: ev, cacheState }),
    ]);

    assert.equal(counts.getNetwork, 1);
    assert.equal(counts.getContractInstance, 1);
    assert.equal(counts.getContractWasmByHash, 1);
    assert.equal(counts.simulateReadOnly, 7);

    const totalReportedCalls = results.reduce((sum, r) => sum + r.upstreamCallsThisRequest, 0);
    assert.equal(totalReportedCalls, 10);
    for (const r of results) {
      assert.equal(r.verified, true);
      assert.equal(r.observedAtUtc, results[0].observedAtUtc);
    }
  });

  it("fails closed without defaulting missing or malformed fields to zero", async () => {
    const cacheState = createLiveMissionCacheState();
    const ev = makeTestEvidence();
    const { client } = makeMockRpc({
      status: { funded: null, owner: undefined, status: "2" },
      vaultBalance: undefined,
    });

    const res = await fetchAndVerifyLiveMission({
      rpcClient: client,
      evidence: ev,
      cacheState,
    });

    assert.equal(res.transportOk, true);
    assert.equal(res.verified, false);
    assert.equal(res.dataState, "verification-failed");
    assert.equal(res.contractStatus, null);
    assert.equal(res.sacBalancesStroops, null);
    assert.ok(res.verificationErrors.some((e) => e.includes("funded")));
    assert.ok(res.verificationErrors.some((e) => e.includes("owner")));
    assert.ok(res.verificationErrors.some((e) => e.includes("vault")));
  });

  it("detects WASM hash mismatch and byte corruption as verification-failed", async () => {
    const ev = makeTestEvidence();
    const badBytes = Uint8Array.from([0xde, 0xad, 0xbe, 0xef]);
    const badHash = crypto.createHash("sha256").update(badBytes).digest("hex");

    const res1 = await fetchAndVerifyLiveMission({
      rpcClient: makeMockRpc({ instanceHashHex: badHash, wasmBytes: badBytes }).client,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(res1.transportOk, true);
    assert.equal(res1.verified, false);
    assert.equal(res1.wasmHashMatches, false);
    assert.equal(res1.dataState, "verification-failed");
    assert.ok(res1.verificationErrors.some((e) => e.includes("WASM hash mismatch")));

    const res2 = await fetchAndVerifyLiveMission({
      rpcClient: makeMockRpc({ instanceHashHex: EXPECTED_WASM_HASH, wasmBytes: badBytes }).client,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(res2.transportOk, true);
    assert.equal(res2.verified, false);
    assert.equal(res2.wasmHashMatches, false);
    assert.equal(res2.dataState, "verification-failed");
  });

  it("flags owner, manager, asset, balance, grants sum, and network mismatches as verification-failed", async () => {
    const ev = makeTestEvidence();

    // Wrong owner / asset / manager / vault balance mismatch
    const res1 = await fetchAndVerifyLiveMission({
      rpcClient: makeMockRpc({
        status: {
          owner: RESEARCH_ADDR,
          manager: VISION_ADDR,
          asset: CONTRACT_ID,
          active_allocated: 1_000_000n,
          refunded: 6_000_000n,
        },
        vaultBalance: 1_000_000n,
      }).client,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(res1.transportOk, true);
    assert.equal(res1.verified, false);
    assert.equal(res1.dataState, "verification-failed");
    assert.ok(res1.verificationErrors.some((e) => e.includes("owner mismatch")));
    assert.ok(res1.verificationErrors.some((e) => e.includes("manager mismatch")));
    assert.ok(res1.verificationErrors.some((e) => e.includes("asset mismatch")));
    assert.ok(res1.verificationErrors.some((e) => e.includes("Grants remaining sum")));
    assert.ok(res1.verificationErrors.some((e) => e.includes("SAC vault balance")));

    // Wrong network passphrase
    const res2 = await fetchAndVerifyLiveMission({
      rpcClient: makeMockRpc({ passphrase: Networks.PUBLIC }).client,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(res2.transportOk, true);
    assert.equal(res2.verified, false);
    assert.equal(res2.dataState, "verification-failed");
    assert.ok(res2.verificationErrors.some((e) => e.includes("passphrase")));
  });

  it("records cross-ledger reads as non-atomic (atomicLedgerRead: false)", async () => {
    const ev = makeTestEvidence();
    const { client } = makeMockRpc({
      ledgers: {
        getContractInstance: 6494500,
        status: 6494501,
        list_grants: 6494502,
        balance: 6494503,
      },
    });
    const res = await fetchAndVerifyLiveMission({
      rpcClient: client,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(res.transportOk, true);
    assert.equal(res.verified, true);
    assert.equal(res.atomicLedgerRead, false);
    assert.deepEqual(res.ledgerRange, { min: 6494500, max: 6494503 });
    assert.equal(res.latestLedger, 6494503);
  });

  it("falls back cleanly on RPC error, timeout, and upstream budget guard (transportOk: false)", async () => {
    const ev = makeTestEvidence();

    const errRes = await fetchAndVerifyLiveMission({
      rpcClient: makeMockRpc({ throwOn: "status" }).client,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(errRes.transportOk, false);
    assert.equal(errRes.verified, false);
    assert.equal(errRes.dataState, "snapshot-fallback");
    assert.match(errRes.error ?? "", /Simulated RPC error/);

    const timeoutRes = await fetchAndVerifyLiveMission({
      rpcClient: makeMockRpc({ delayMs: 60 }).client,
      callTimeoutMs: 15,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(timeoutRes.transportOk, false);
    assert.equal(timeoutRes.verified, false);
    assert.equal(timeoutRes.dataState, "snapshot-fallback");
    assert.match(timeoutRes.error ?? "", /timed out/);

    const budgetRes = await fetchAndVerifyLiveMission({
      rpcClient: makeMockRpc().client,
      maxUpstreamCalls: 3,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(budgetRes.transportOk, false);
    assert.equal(budgetRes.verified, false);
    assert.equal(budgetRes.dataState, "snapshot-fallback");
    assert.match(budgetRes.error ?? "", /budget exceeded/);
  });

  it("verifies active mission with paused-pair grants and exports valid Next.js GET handler", async () => {
    assert.equal(dynamic, "force-dynamic");
    assert.equal(typeof GET, "function");
    resetLiveMissionCache();

    const ev = makeTestEvidence();
    const { client } = makeMockRpc({
      status: {
        status: 1,
        funded: 10_000_000n,
        spent: 2_200_000n,
        unlocked: 3_000_000n,
        active_allocated: 4_800_000n,
        refunded: 0n,
        actual_token_balance: 7_800_000n,
      },
      grants: [
        {
          grant_id: "research",
          agent: RESEARCH_ADDR,
          vendor: VENDOR_R_ADDR,
          cap: 4_000_000n,
          spent: 1_200_000n,
          remaining: 2_800_000n,
          max_per_payment: 2_000_000n,
          expiry: 1798581679n,
          revoked: false,
          computed_status: 0,
          pair_approved: true,
        },
        {
          grant_id: "vision",
          agent: VISION_ADDR,
          vendor: VENDOR_V_ADDR,
          cap: 3_000_000n,
          spent: 1_000_000n,
          remaining: 2_000_000n,
          max_per_payment: 2_500_000n,
          expiry: 1798581679n,
          revoked: false,
          computed_status: 0,
          pair_approved: false,
        },
      ],
      pairs: [{ agent: RESEARCH_ADDR, vendor: VENDOR_R_ADDR }],
      vaultBalance: 7_800_000n,
    });

    const res = await fetchAndVerifyLiveMission({
      rpcClient: client,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(res.transportOk, true);
    assert.equal(res.verified, true);
    assert.equal(res.dataState, "live-verified");
    assert.equal(res.grants?.length, 2);
    assert.equal(res.approvedPairs?.length, 1);
  });

  it("Astra #4: flags contradictory grant.pair_approved vs approvedPairs as verification-failed", async () => {
    const ev = makeTestEvidence();
    const { client } = makeMockRpc({
      status: {
        status: 1,
        funded: 10_000_000n,
        spent: 2_200_000n,
        unlocked: 3_000_000n,
        active_allocated: 4_800_000n,
        refunded: 0n,
        actual_token_balance: 7_800_000n,
      },
      grants: [
        {
          grant_id: "research",
          agent: RESEARCH_ADDR,
          vendor: VENDOR_R_ADDR,
          cap: 4_000_000n,
          spent: 1_200_000n,
          remaining: 2_800_000n,
          max_per_payment: 2_000_000n,
          expiry: 1798581679n,
          revoked: false,
          computed_status: 0,
          pair_approved: true,
        },
        {
          grant_id: "vision",
          agent: VISION_ADDR,
          vendor: VENDOR_V_ADDR,
          cap: 3_000_000n,
          spent: 1_000_000n,
          remaining: 2_000_000n,
          max_per_payment: 2_500_000n,
          expiry: 1798581679n,
          revoked: false,
          computed_status: 0,
          pair_approved: false,
        },
      ],
      // Contradiction: vision pair is still inside list_approved_pairs while grant claims pair_approved=false
      pairs: [
        { agent: RESEARCH_ADDR, vendor: VENDOR_R_ADDR },
        { agent: VISION_ADDR, vendor: VENDOR_V_ADDR },
      ],
      vaultBalance: 7_800_000n,
    });

    const res = await fetchAndVerifyLiveMission({
      rpcClient: client,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(res.transportOk, true);
    assert.equal(res.verified, false);
    assert.equal(res.dataState, "verification-failed");
    assert.ok(res.verificationErrors.some((e) => e.includes("Contradictory pair_approved")));
  });

  it("Astra #5: negatively caches failures/mismatches for 5s without promoting to cached-verified and enforces global timeout", async () => {
    const ev = makeTestEvidence();

    // 1. verification-failed cached for 5s preserves dataState === "verification-failed"
    let now = 2_000_000;
    const mismatchMock = makeMockRpc({ passphrase: Networks.PUBLIC });
    const cacheMismatch = createLiveMissionCacheState();
    const m1 = await fetchAndVerifyLiveMission({
      rpcClient: mismatchMock.client,
      nowMs: () => now,
      negativeCacheTtlMs: 5_000,
      evidence: ev,
      cacheState: cacheMismatch,
    });
    assert.equal(m1.dataState, "verification-failed");
    assert.equal(m1.verified, false);
    assert.equal(m1.cached, false);
    assert.equal(m1.upstreamCallsThisRequest, 1);

    now += 2_500;
    const m2 = await fetchAndVerifyLiveMission({
      rpcClient: mismatchMock.client,
      nowMs: () => now,
      negativeCacheTtlMs: 5_000,
      evidence: ev,
      cacheState: cacheMismatch,
    });
    assert.equal(m2.dataState, "verification-failed");
    assert.equal(m2.verified, false);
    assert.equal(m2.cached, true);
    assert.equal(m2.cacheAgeMs, 2_500);
    assert.equal(m2.upstreamCallsThisRequest, 0);
    assert.equal(mismatchMock.counts.getNetwork, 1);

    // After 5s negative TTL expires, re-queries upstream cleanly
    now += 3_000;
    const m3 = await fetchAndVerifyLiveMission({
      rpcClient: makeMockRpc().client,
      nowMs: () => now,
      negativeCacheTtlMs: 5_000,
      evidence: ev,
      cacheState: cacheMismatch,
    });
    assert.equal(m3.dataState, "live-verified");
    assert.equal(m3.verified, true);
    assert.equal(m3.cached, false);

    // 2. snapshot-fallback cached for 5s preserves snapshot-fallback (never cached-verified)
    let fNow = 3_000_000;
    const errMock = makeMockRpc({ throwOn: "getNetwork" });
    const cacheErr = createLiveMissionCacheState();
    const f1 = await fetchAndVerifyLiveMission({
      rpcClient: errMock.client,
      nowMs: () => fNow,
      negativeCacheTtlMs: 5_000,
      evidence: ev,
      cacheState: cacheErr,
    });
    assert.equal(f1.dataState, "snapshot-fallback");
    assert.equal(f1.cached, false);
    assert.equal(f1.verified, false);

    fNow += 1_200;
    const f2 = await fetchAndVerifyLiveMission({
      rpcClient: errMock.client,
      nowMs: () => fNow,
      negativeCacheTtlMs: 5_000,
      evidence: ev,
      cacheState: cacheErr,
    });
    assert.equal(f2.dataState, "snapshot-fallback");
    assert.equal(f2.cached, true);
    assert.equal(f2.verified, false);
    assert.equal(f2.upstreamCallsThisRequest, 0);
    assert.equal(errMock.counts.getNetwork, 1);

    // 3. Global request timeout bounds total multi-stage request duration
    const globalSlow = await fetchAndVerifyLiveMission({
      rpcClient: makeMockRpc({ delayMs: 25 }).client,
      callTimeoutMs: 500,
      globalTimeoutMs: 10,
      evidence: ev,
      cacheState: createLiveMissionCacheState(),
    });
    assert.equal(globalSlow.transportOk, false);
    assert.equal(globalSlow.verified, false);
    assert.equal(globalSlow.dataState, "snapshot-fallback");
    assert.match(globalSlow.error ?? "", /timed out|Global live verification timeout/i);
  });
});

it("B5: offline RPC and negative cache preserve the pinned snapshot and transport metadata", async () => {
  const evidence = getStaticEvidence();
  const cacheState = createLiveMissionCacheState();
  const { client: rpcClient } = makeMockRpc({ throwOn: "getNetwork" });
  for (const age of [0, 1200]) {
    const response = await fetchAndVerifyLiveMission({
      evidence, cacheState, rpcClient, nowMs: () => 3000000 + age, negativeCacheTtlMs: 5000,
    });
    const view = resolveMissionPayload(response, evidence.initialSnapshot);
    assert.equal(view.dataState, "snapshot-fallback");
    assert.equal(view.cacheAgeMs, age);
    assert.equal(view.cached, age > 0);
    assert.equal(view.upstreamCallsThisRequest, age ? 0 : 1);
    assert.deepEqual(view.sacBalancesStroops, evidence.initialSnapshot.sacBalancesStroops);
  }
});
