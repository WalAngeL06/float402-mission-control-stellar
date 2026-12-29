import assert from "node:assert/strict";
import { describe, it } from "node:test";
import rawRun from "../../data/testnet-run.json" with { type: "json" };
import rawSnapshot from "../../data/verified-rpc-snapshot.json" with { type: "json" };
import {
  buildStageSnapshots,
  deriveLivePresentationState,
  formatLedgerRangeLabel,
  getStaticEvidence,
  grantStatusLabel,
  isValidLiveMissionPayload,
  missionStatusLabel,
  nextStageForTabKey,
  parseContractStatus,
  parseGrants,
  parseSacBalances,
  parseStaticEvidence,
  partitionGrantRemainingStroops,
  validateEvidenceIntegrity,
} from "./evidence.ts";

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("Stellar Testnet v2 evidence integrity, dynamic replay & partition helpers", () => {
  it("passes strict StrKey, tx hash, WASM match, null rejection hash, and invariant checks", () => {
    assert.doesNotThrow(() => validateEvidenceIntegrity());
    const ev = getStaticEvidence();
    assert.equal(ev.confirmedTxs.length, 11);
    assert.equal(ev.rejectedSimulations.length, 5);
    assert.equal(ev.initialSnapshot.wasmHashMatches, true);
    assert.equal(ev.initialSnapshot.dataState, "snapshot-fallback");
    assert.equal(ev.initialSnapshot.transportOk, false);
    assert.equal(ev.initialSnapshot.verified, false);
    assert.equal(ev.initialSnapshot.atomicLedgerRead, null);
    assert.equal(ev.postCloseUnsignedProbes.length, 2);
    assert.equal(ev.initialSnapshot.approvedPairs?.length, 2);
    assert.equal(ev.initialSnapshot.sacBalancesStroops?.vault, "0");
    assert.equal(ev.historicalTransferDeltasStroops.owner, "-3000000");
    assert.equal(ev.historicalTransferDeltasStroops.vendor_research, "2000000");
    assert.equal(ev.historicalTransferDeltasStroops.vendor_vision, "1000000");
  });

  it("derives all 5 mission stages dynamically from confirmedTxs and expectedAccounting", () => {
    const stages = buildStageSnapshots();
    assert.equal(stages.length, 5);
    assert.equal(stages[0].funded, 10_000_000n);
    assert.equal(stages[0].unlocked, 3_000_000n);
    assert.equal(stages[0].activeAllocated, 7_000_000n);
    assert.equal(stages[1].spent, 2_200_000n);
    assert.equal(stages[1].vaultBalance, 7_800_000n);
    assert.equal(stages[2].blockedAlerts.length, 5);
    assert.equal(stages[2].vision.statusLabel, "SIMULATION REJECTED");
    assert.equal(stages[3].spent, 3_000_000n);
    assert.equal(stages[3].vaultBalance, 7_000_000n);
    assert.equal(stages[4].refunded, 7_000_000n);
    assert.equal(stages[4].spent, 3_000_000n);
    assert.equal(stages[4].vaultBalance, 0n);

    // Mutated tx amount triggers replay mismatch failure instead of silently using hardcoded numbers
    const mutatedRun = cloneJson(rawRun);
    mutatedRun.confirmedTxs[4].amountStroops = "9000000";
    assert.throws(() => validateEvidenceIntegrity(mutatedRun, rawSnapshot), /Stage 1 replay mismatch/);
  });

  it("rejects WASM hash mismatch, unverified snapshot, and malformed fields", () => {
    const badWasm = cloneJson(rawSnapshot);
    badWasm.wasmHashMatches = false;
    assert.throws(() => parseStaticEvidence(rawRun, badWasm), /WASM hash mismatch/);

    const badWasmHex = cloneJson(rawSnapshot);
    badWasmHex.onChainWasmHash = "0".repeat(64);
    assert.throws(() => parseStaticEvidence(rawRun, badWasmHex), /onChainWasmHash/);

    const unverified = cloneJson(rawSnapshot);
    (unverified as Record<string, unknown>).verified = false;
    assert.throws(() => parseStaticEvidence(rawRun, unverified), /verified flag/);

    const statusMissing = parseContractStatus({
      ...rawSnapshot.contractStatus,
      funded: null,
      owner: "BAD_OWNER",
      status: undefined,
    });
    assert.equal(statusMissing.ok, false);
    assert.ok(statusMissing.errors.some((e) => e.includes("funded")));
    assert.ok(statusMissing.errors.some((e) => e.includes("owner")));
    assert.ok(statusMissing.errors.some((e) => e.includes("status")));

    const badGrants = parseGrants([
      {
        ...rawSnapshot.grants[0],
        remaining: "1.25",
        pair_approved: "yes",
      },
    ]);
    assert.equal(badGrants.ok, false);

    const badBalances = parseSacBalances({
      vault: null,
      owner: "100",
      vendor_research: "-5",
      vendor_vision: "200",
    });
    assert.equal(badBalances.ok, false);
  });

  it("partitions spendable vs paused-reserved grants accurately and rejects malformed remaining", () => {
    const part = partitionGrantRemainingStroops([
      { grant_id: "g_spendable", remaining: "2500000", revoked: false, pair_approved: true },
      { grant_id: "g_paused", remaining: "1750000", revoked: false, pair_approved: false },
      { grant_id: "g_revoked", remaining: "500000", revoked: true, pair_approved: true },
      { grant_id: "g_zero", remaining: "0", revoked: false, pair_approved: false },
    ]);
    assert.equal(part.spendable, 2_500_000n);
    assert.equal(part.pausedReserved, 1_750_000n);
    assert.equal(part.totalRemaining, 4_750_000n);
    assert.deepEqual(part.spendableGrantIds, ["g_spendable"]);
    assert.deepEqual(part.pausedGrantIds, ["g_paused"]);

    assert.throws(() =>
      partitionGrantRemainingStroops([
        { grant_id: "bad", remaining: "not_an_int", revoked: false, pair_approved: true },
      ]),
    );
  });

  it("handles WAI-ARIA tab keyboard navigation, ledger range labels, and enum mappings", () => {
    assert.equal(nextStageForTabKey(1, "ArrowRight"), 2);
    assert.equal(nextStageForTabKey(5, "ArrowRight"), 1);
    assert.equal(nextStageForTabKey(1, "ArrowLeft"), 5);
    assert.equal(nextStageForTabKey(3, "ArrowLeft"), 2);
    assert.equal(nextStageForTabKey(3, "Home"), 1);
    assert.equal(nextStageForTabKey(2, "End"), 5);
    assert.equal(nextStageForTabKey(2, "Enter"), null);

    assert.equal(formatLedgerRangeLabel({ min: 6494431, max: 6494431 }, null, 6494431), "#6494431 (historical snapshot)");
    assert.equal(
      formatLedgerRangeLabel({ min: 6502900, max: 6502901 }, null, 6502901),
      "#6502900–#6502901 (historical snapshot, non-atomic)",
    );
    assert.equal(formatLedgerRangeLabel({ min: 6494431, max: 6494431 }, true, 6494431), "#6494431");
    assert.equal(
      formatLedgerRangeLabel({ min: 6494431, max: 6494433 }, false, 6494433),
      "#6494431–#6494433 (non-atomic reads)",
    );
    assert.equal(formatLedgerRangeLabel(null, false, 0), "Unavailable");

    assert.equal(missionStatusLabel(0), "CREATED");
    assert.equal(missionStatusLabel(1), "ACTIVE");
    assert.equal(missionStatusLabel(2), "CLOSED");
    assert.equal(grantStatusLabel(1, 2, false), "RECLAIMED ON CLOSE");
    assert.equal(grantStatusLabel(1, 1, true), "REVOKED");
    assert.equal(grantStatusLabel(0, 1, false), "ACTIVE");
  });

  it("derives 4-state UI presentation fail-closed without green badges on failure or LIVE PASS on snapshot", () => {
    const ev = getStaticEvidence();
    const snapState = deriveLivePresentationState(ev.initialSnapshot);
    assert.equal(snapState.isSnapshotFallback, true);
    assert.equal(snapState.bannerKind, "warn");
    assert.equal(snapState.stateBadgeTone, "amber");
    assert.equal(snapState.wasmBadgeTone, "amber");
    assert.equal(snapState.invariantBadgeTone, "amber");
    assert.ok(!snapState.stateBadgeLabel.includes("LIVE"));
    assert.ok(!snapState.wasmBadgeLabel.includes("LIVE"));
    assert.ok(!snapState.invariantBadgeLabel.includes("LIVE"));

    const livePayload = {
      ...ev.initialSnapshot,
      ok: true,
      transportOk: true,
      verified: true,
      dataState: "live-verified" as const,
      source: "live-rpc" as const,
      atomicLedgerRead: true,
      cached: false,
      upstreamCallsThisRequest: 10,
      wasmHashMatches: true,
      invariantOk: true,
    };
    const liveState = deriveLivePresentationState(livePayload);
    assert.equal(isValidLiveMissionPayload(livePayload), true);
    assert.equal(liveState.isLiveVerified, true);
    assert.equal(liveState.bannerKind, "none");
    assert.equal(liveState.stateBadgeTone, "teal");
    assert.equal(liveState.wasmBadgeTone, "teal");
    assert.equal(liveState.invariantBadgeTone, "teal");

    const cachedPayload = {
      ...livePayload,
      dataState: "cached-verified" as const,
      cached: true,
      cacheAgeMs: 4200,
      upstreamCallsThisRequest: 0,
    };
    const cachedState = deriveLivePresentationState(cachedPayload);
    assert.equal(isValidLiveMissionPayload(cachedPayload), true);
    assert.equal(cachedState.isCachedVerified, true);
    assert.equal(cachedState.stateBadgeTone, "teal");
    assert.match(cachedState.stateBadgeLabel, /CACHED VERIFIED \(TTL\)/);
    assert.match(cachedState.stateBadgeLabel, /age 4\.2s/);
    assert.ok(!cachedState.stateBadgeLabel.includes("LIVE"));
    assert.ok(!cachedState.invariantBadgeLabel.includes("LIVE"));

    // Even if verified were mistakenly true with wasmHashMatches: false, UI must fail crimson
    const wasmFailState = deriveLivePresentationState({
      ...livePayload,
      ok: false,
      verified: false,
      dataState: "verification-failed",
      verificationErrors: ["WASM mismatch"],
      wasmHashMatches: false,
      error: "Live Soroban RPC verification failed (1): WASM mismatch",
    });
    assert.equal(wasmFailState.isVerificationFailed, true);
    assert.equal(wasmFailState.bannerKind, "danger");
    assert.equal(wasmFailState.stateBadgeTone, "crimson");
    assert.equal(wasmFailState.wasmBadgeTone, "crimson");
    assert.equal(wasmFailState.invariantBadgeTone, "crimson");
    assert.ok(!wasmFailState.stateBadgeLabel.includes("LIVE"));

    // Astra R2 P0 regression: verified=true with null state / non-empty errors / wrong flags must NEVER validate or show green
    const contradictoryVerifiedCases = [
      { ...livePayload, contractStatus: null },
      { ...livePayload, grants: null },
      { ...livePayload, approvedPairs: null },
      { ...livePayload, sacBalancesStroops: null },
      { ...livePayload, sacBalanceDeltasStroops: null },
      { ...livePayload, verificationErrors: ["hidden failure"] },
      { ...livePayload, source: "verified-snapshot" as const },
      { ...livePayload, ok: false },
      { ...livePayload, cached: true },
      { ...cachedPayload, cached: false },
      { ...cachedPayload, upstreamCallsThisRequest: 3 },
      { ...livePayload, invariantOk: false },
      { ...livePayload, atomicLedgerRead: null },
      { ...livePayload, error: "unexpected error string" },
    ];
    for (const badVerified of contradictoryVerifiedCases) {
      assert.equal(isValidLiveMissionPayload(badVerified), false);
      const ui = deriveLivePresentationState(badVerified);
      assert.notEqual(ui.stateBadgeTone, "teal");
      assert.notEqual(ui.invariantBadgeTone, "teal");
      assert.equal(ui.isVerificationFailed, true);
      assert.equal(ui.stateBadgeTone, "crimson");
    }

    // Non-string error objects (e.g. { message: "boom" }) must be rejected on all states
    assert.equal(
      isValidLiveMissionPayload({
        ...livePayload,
        ok: false,
        verified: false,
        dataState: "verification-failed",
        verificationErrors: ["err"],
        error: { message: "boom" },
      }),
      false,
    );
    assert.equal(
      isValidLiveMissionPayload({
        ...ev.initialSnapshot,
        error: { message: "boom" },
      }),
      false,
    );

    // Malformed verification-failed and snapshot-fallback payloads rejected fail-closed
    assert.equal(
      isValidLiveMissionPayload({
        ...livePayload,
        ok: false,
        verified: false,
        dataState: "verification-failed",
        verificationErrors: [],
        error: "missing errors array entries",
      }),
      false,
    );
    assert.equal(
      isValidLiveMissionPayload({
        ...ev.initialSnapshot,
        transportOk: true,
      }),
      false,
    );
    assert.equal(
      isValidLiveMissionPayload({
        ...ev.initialSnapshot,
        verified: true,
      }),
      false,
    );
    assert.equal(
      isValidLiveMissionPayload({
        ...ev.initialSnapshot,
        contractStatus: null,
      }),
      false,
    );

    // Runtime schema validator must reject malformed/truncated payloads cleanly
    assert.equal(isValidLiveMissionPayload(ev.initialSnapshot), true);
    assert.equal(isValidLiveMissionPayload(null), false);
    assert.equal(isValidLiveMissionPayload({ ...ev.initialSnapshot, dataState: "bogus" }), false);
    assert.equal(
      isValidLiveMissionPayload({ ...ev.initialSnapshot, contractStatus: { funded: "bad" } }),
      false,
    );
  });
});
