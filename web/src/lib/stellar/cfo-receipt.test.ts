import assert from "node:assert/strict";
import { describe, it } from "node:test";
import rawRun from "../../data/testnet-run.json" with { type: "json" };
import rawSnapshot from "../../data/verified-rpc-snapshot.json" with { type: "json" };
import {
  buildCfoMissionReceipt,
  containsCfoReceiptSecret,
  serializeCfoReceiptJson,
} from "./cfo-receipt.ts";
import { getStaticEvidence, parseStaticEvidence } from "./evidence.ts";

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("CFO Mission Receipt domain builder & secret-guarded exporter", () => {
  it("builds verified 1.00 / 0.30 / 0.70 USDC company totals in bigint stroops strings", () => {
    const ev = getStaticEvidence();
    const receipt = buildCfoMissionReceipt(ev, ev.initialSnapshot, ev.explorerBase);

    assert.equal(receipt.schemaVersion, "float402.cfo-receipt.v1");
    assert.equal(receipt.companyTotals.fundedStroops, "10000000");
    assert.equal(receipt.companyTotals.formattedFunded, "1.00 USDC");
    assert.equal(receipt.companyTotals.realizedOperatingSpendStroops, "3000000");
    assert.equal(receipt.companyTotals.formattedRealizedOperatingSpend, "0.30 USDC");
    assert.equal(receipt.companyTotals.returnedToTreasuryStroops, "7000000");
    assert.equal(receipt.companyTotals.formattedReturnedToTreasury, "0.70 USDC");
    assert.equal(receipt.companyTotals.unallocatedReserveStroops, "3000000");
    assert.equal(receipt.companyTotals.unusedGrantRemainderStroops, "4000000");
    assert.equal(receipt.companyTotals.accountingInvariantOk, true);

    assert.equal(receipt.ownerDeposit.txHash.startsWith("34bbdfb3"), true);
    assert.equal(receipt.ownerDeposit.amountStroops, "10000000");
    assert.equal(
      receipt.ownerDeposit.explorerUrl,
      "https://stellar.expert/explorer/testnet/tx/34bbdfb3a2f99a58c959e95b44deb604bb630a51137ceaf6569bfc1fd6d24163",
    );
  });

  it("includes Research/Vision worker-vendor breakdown, unallocated reserve, and explorer URLs", () => {
    const ev = getStaticEvidence();
    const receipt = buildCfoMissionReceipt(ev, ev.initialSnapshot, `${ev.explorerBase}/`);

    assert.equal(receipt.workerVendorBreakdown.length, 2);

    const research = receipt.workerVendorBreakdown[0];
    assert.equal(research.grantId, "research");
    assert.equal(research.vendorName, "Research Vendor");
    assert.equal(research.capStroops, "4000000");
    assert.equal(research.spentStroops, "2000000");
    assert.equal(research.unusedReclaimedOnCloseStroops, "2000000");
    assert.equal(research.paymentTxs.length, 2);
    assert.equal(research.paymentTxs[0].txHash.startsWith("04794d86"), true);
    assert.equal(research.paymentTxs[0].amountStroops, "1200000");
    assert.equal(
      research.paymentTxs[0].explorerUrl,
      "https://stellar.expert/explorer/testnet/tx/04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36",
    );
    assert.equal(research.paymentTxs[1].txHash.startsWith("31c1ca57"), true);
    assert.equal(research.paymentTxs[1].amountStroops, "800000");
    assert.equal(
      research.paymentTxs[1].explorerUrl,
      "https://stellar.expert/explorer/testnet/tx/31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619",
    );

    const vision = receipt.workerVendorBreakdown[1];
    assert.equal(vision.grantId, "vision");
    assert.equal(vision.vendorName, "Vision Vendor");
    assert.equal(vision.capStroops, "3000000");
    assert.equal(vision.spentStroops, "1000000");
    assert.equal(vision.unusedReclaimedOnCloseStroops, "2000000");
    assert.equal(vision.paymentTxs.length, 1);
    assert.equal(vision.paymentTxs[0].txHash.startsWith("24280e2f"), true);
    assert.equal(vision.paymentTxs[0].amountStroops, "1000000");
    assert.equal(
      vision.paymentTxs[0].explorerUrl,
      "https://stellar.expert/explorer/testnet/tx/24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9",
    );

    assert.equal(receipt.unallocatedReserve.amountStroops, "3000000");
    assert.equal(receipt.unallocatedReserve.totalReturnedOnCloseStroops, "7000000");
    assert.equal(receipt.unallocatedReserve.closeTxHash.startsWith("6c72d953"), true);
    assert.equal(
      receipt.unallocatedReserve.closeExplorerUrl,
      "https://stellar.expert/explorer/testnet/tx/6c72d953e4abee2c4551c1c4c4b184e11f3d6529bc3339f6d7b84c1d4202e16b",
    );
  });

  it("partitions spendable vs paused-reserved remaining balances via partitionGrantRemainingStroops", () => {
    const ev = getStaticEvidence();
    const closedReceipt = buildCfoMissionReceipt(ev, ev.initialSnapshot, ev.explorerBase);
    assert.equal(closedReceipt.snapshotGrantRemainingPartition.spendableStroops, "0");
    assert.equal(closedReceipt.snapshotGrantRemainingPartition.pausedReservedStroops, "0");
    assert.equal(closedReceipt.grantRemainingPartition?.spendableStroops, "0");
    assert.equal(closedReceipt.grantRemainingPartition?.pausedReservedStroops, "0");

    // Live active mission with one paused-pair grant (pair_approved: false) and one spendable grant
    const pausedLivePayload = {
      ...ev.initialSnapshot,
      ok: true,
      transportOk: true,
      verified: true,
      dataState: "live-verified" as const,
      source: "live-rpc" as const,
      cached: false,
      cacheAgeMs: 0,
      upstreamCallsThisRequest: 8,
      atomicLedgerRead: true,
      wasmHashMatches: true,
      invariantOk: true,
      contractStatus: {
        ...ev.initialSnapshot.contractStatus!,
        status: 1,
        expired: false,
        unlocked: "2000000",
        active_allocated: "3500000",
        refunded: "0",
      },
      grants: [
        {
          ...ev.initialSnapshot.grants![0],
          remaining: "2000000",
          revoked: false,
          computed_status: 0,
          expiry: "1893456000",
          pair_approved: true,
        },
        {
          ...ev.initialSnapshot.grants![1],
          remaining: "1500000",
          revoked: false,
          computed_status: 0,
          expiry: "1893456000",
          pair_approved: false,
        },
      ],
    };
    const activeReceipt = buildCfoMissionReceipt(ev, pausedLivePayload, ev.explorerBase);
    assert.equal(activeReceipt.grantRemainingPartition?.spendableStroops, "2000000");
    assert.equal(activeReceipt.grantRemainingPartition?.pausedReservedStroops, "1500000");
    assert.equal(activeReceipt.grantRemainingPartition?.totalRemainingStroops, "3500000");
    assert.deepEqual(activeReceipt.grantRemainingPartition?.spendableGrantIds, ["research"]);
    assert.deepEqual(activeReceipt.grantRemainingPartition?.pausedGrantIds, ["vision"]);
  });

  it("isolates 2.00 USDC gross movement as informational non-expense volume and excludes 5 blocked attempts", () => {
    const ev = getStaticEvidence();
    const receipt = buildCfoMissionReceipt(ev, ev.initialSnapshot, ev.explorerBase);

    assert.equal(receipt.nonExpenseMovementVolumeStroops, "20000000");
    assert.equal(
      receipt.nonExpenseMovementClassification,
      "informational_gross_usdc_transfer_volume_not_operating_expense",
    );
    assert.equal(receipt.nonExpenseMovement.countedAsOperatingExpense, false);
    assert.equal(receipt.nonExpenseMovement.volumeStroops, "20000000");
    assert.equal(receipt.nonExpenseMovement.formattedVolume, "2.00 USDC");
    assert.notEqual(
      receipt.companyTotals.realizedOperatingSpendStroops,
      receipt.nonExpenseMovementVolumeStroops,
    );

    assert.equal(receipt.blockedControlLog.totalAttempts, 5);
    assert.equal(receipt.blockedControlLog.contractSimulationRejectionsCount, 3);
    assert.equal(receipt.blockedControlLog.cliSignerFailuresCount, 2);
    assert.equal(receipt.blockedControlLog.countedAsRealizedSpend, false);
    assert.equal(receipt.blockedControlLog.countedAsProvenSavings, false);
    assert.equal(receipt.blockedControlLog.attempts.length, 5);
    for (const attempt of receipt.blockedControlLog.attempts) {
      assert.equal(attempt.txHash, null);
      assert.equal(attempt.status, "Rejected during simulation");
      assert.equal(attempt.countedAsRealizedSpend, false);
      assert.equal(attempt.countedAsProvenSavings, false);
    }
    assert.equal(receipt.blockedControlLog.postCloseUnsignedProbes.length, 2);
    for (const probe of receipt.blockedControlLog.postCloseUnsignedProbes) {
      assert.equal(probe.txHash, null);
      assert.equal(probe.countedAsRealizedSpend, false);
      assert.equal(probe.countedAsProvenSavings, false);
    }
  });

  it("enforces localCheckoutExcluded: true and on_chain_testnet_evidence origin", () => {
    const ev = getStaticEvidence();
    const receipt = buildCfoMissionReceipt(ev, ev.initialSnapshot, ev.explorerBase);

    assert.equal(receipt.localCheckoutExcluded, true);
    assert.equal(receipt.evidenceOrigin, "on_chain_testnet_evidence");
  });

  it("preserves all 4 deriveLivePresentationState branches fail-closed", () => {
    const ev = getStaticEvidence();

    // 1. snapshot-fallback
    const snapReceipt = buildCfoMissionReceipt(ev, ev.initialSnapshot, ev.explorerBase);
    assert.equal(snapReceipt.provenance.dataState, "snapshot-fallback");
    assert.equal(snapReceipt.provenance.isSnapshotFallback, true);
    assert.equal(snapReceipt.provenance.isLiveVerified, false);
    assert.equal(snapReceipt.provenance.tone, "amber");
    assert.equal(snapReceipt.provenance.bannerKind, "warn");
    assert.equal(snapReceipt.provenance.statusLabel, "CACHED SNAPSHOT");
    assert.ok(!snapReceipt.provenance.statusLabel.includes("LIVE VERIFIED"));

    // 2. live-verified
    const livePayload = {
      ...ev.initialSnapshot,
      ok: true,
      transportOk: true,
      verified: true,
      dataState: "live-verified" as const,
      source: "live-rpc" as const,
      cached: false,
      cacheAgeMs: 0,
      upstreamCallsThisRequest: 10,
      atomicLedgerRead: true,
      wasmHashMatches: true,
      invariantOk: true,
    };
    const liveReceipt = buildCfoMissionReceipt(ev, livePayload, ev.explorerBase);
    assert.equal(liveReceipt.provenance.dataState, "live-verified");
    assert.equal(liveReceipt.provenance.isLiveVerified, true);
    assert.equal(liveReceipt.provenance.tone, "teal");
    assert.equal(liveReceipt.provenance.bannerKind, "none");
    assert.equal(liveReceipt.provenance.statusLabel, "LIVE VERIFIED");

    // 3. cached-verified (never claims LIVE VERIFIED)
    const cachedPayload = {
      ...livePayload,
      dataState: "cached-verified" as const,
      cached: true,
      cacheAgeMs: 3400,
      upstreamCallsThisRequest: 0,
    };
    const cachedReceipt = buildCfoMissionReceipt(ev, cachedPayload, ev.explorerBase);
    assert.equal(cachedReceipt.provenance.dataState, "cached-verified");
    assert.equal(cachedReceipt.provenance.isCachedVerified, true);
    assert.equal(cachedReceipt.provenance.isLiveVerified, false);
    assert.equal(cachedReceipt.provenance.tone, "teal");
    assert.match(cachedReceipt.provenance.statusLabel, /CACHED VERIFIED \(TTL\)/);
    assert.ok(!cachedReceipt.provenance.statusLabel.includes("LIVE VERIFIED"));

    // 4. verification-failed (including contradictory live payload)
    const failedPayload = {
      ...livePayload,
      ok: false,
      verified: false,
      dataState: "verification-failed" as const,
      verificationErrors: ["WASM hash mismatch"],
      wasmHashMatches: false,
      grants: null,
      error: "Verification failed against Soroban RPC",
    };
    const failedReceipt = buildCfoMissionReceipt(ev, failedPayload, ev.explorerBase);
    assert.equal(failedReceipt.provenance.dataState, "verification-failed");
    assert.equal(failedReceipt.provenance.isVerificationFailed, true);
    assert.equal(failedReceipt.provenance.isLiveVerified, false);
    assert.equal(failedReceipt.provenance.tone, "crimson");
    assert.equal(failedReceipt.provenance.bannerKind, "danger");
    assert.equal(failedReceipt.provenance.statusLabel, "VERIFICATION FAILED");
    assert.equal(failedReceipt.grantRemainingPartition, null);

    const contradictoryLive = {
      ...livePayload,
      wasmHashMatches: false,
    };
    const contradictoryReceipt = buildCfoMissionReceipt(ev, contradictoryLive, ev.explorerBase);
    assert.equal(contradictoryReceipt.provenance.dataState, "verification-failed");
    assert.equal(contradictoryReceipt.provenance.isVerificationFailed, true);
    assert.equal(contradictoryReceipt.provenance.tone, "crimson");
    assert.equal(contradictoryReceipt.provenance.statusLabel, "VERIFICATION FAILED");
  });

  it("serializes clean JSON and rejects S... seeds, synthetic seed markers, and isolation tampering fail-closed", () => {
    const ev = getStaticEvidence();
    const receipt = buildCfoMissionReceipt(ev, ev.initialSnapshot, ev.explorerBase);

    const serialized = serializeCfoReceiptJson(receipt);
    const parsed = JSON.parse(serialized) as Record<string, unknown>;
    assert.equal(parsed.localCheckoutExcluded, true);
    assert.equal(parsed.evidenceOrigin, "on_chain_testnet_evidence");
    assert.equal(parsed.nonExpenseMovementVolumeStroops, "20000000");

    // Reject Stellar S... secret key
    const fakeSecret = `S${"A".repeat(55)}`;
    const withSecret = cloneJson(receipt);
    withSecret.provenance.error = `leaked ${fakeSecret}`;
    assert.equal(containsCfoReceiptSecret(withSecret), true);
    assert.throws(() => serializeCfoReceiptJson(withSecret), /Blocked CFO receipt export/);

    // Reject synthetic seed markers (underscore, hyphen, space, and provider tokens)
    const withSeedMarker = cloneJson(receipt);
    withSeedMarker.localCheckoutIsolationNote = "SYNTHETIC_SEED_TEST_DO_NOT_EXPORT";
    assert.throws(() => serializeCfoReceiptJson(withSeedMarker), /Blocked CFO receipt export/);

    const withHyphenSeedMarker = cloneJson(receipt);
    withHyphenSeedMarker.provenance.error = "synthetic-seed-leak";
    assert.throws(() => serializeCfoReceiptJson(withHyphenSeedMarker), /Blocked CFO receipt export/);

    const withProviderToken = cloneJson(receipt);
    withProviderToken.provenance.error = `token ghp_${"A1b2C3d4E5f6G7h8I9j0K1"}`;
    assert.throws(() => serializeCfoReceiptJson(withProviderToken), /Blocked CFO receipt export/);

    // Reject mnemonic / secret property keys / PEM / provider tokens
    const withSecretField = {
      ...cloneJson(receipt),
      secretSeed: "not-for-export",
    };
    assert.throws(() => serializeCfoReceiptJson(withSecretField), /Blocked CFO receipt export/);

    const withPem = cloneJson(receipt);
    withPem.provenance.error = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
    assert.throws(() => serializeCfoReceiptJson(withPem), /Blocked CFO receipt export/);

    // Reject isolation or accounting rule violation
    const unisolated = cloneJson(receipt) as unknown as Record<string, unknown>;
    unisolated.localCheckoutExcluded = false;
    assert.throws(
      () =>
        serializeCfoReceiptJson(
          unisolated as unknown as Parameters<typeof serializeCfoReceiptJson>[0],
        ),
      /localCheckoutExcluded/,
    );

    const expenseTampered = cloneJson(receipt);
    (
      expenseTampered.blockedControlLog as unknown as Record<string, unknown>
    ).countedAsRealizedSpend = true;
    assert.throws(() => serializeCfoReceiptJson(expenseTampered), /realized spend/);
  });

  it("rejects tampered accounting or invalid explorer URLs fail-closed", () => {
    const ev = getStaticEvidence();
    assert.throws(
      () => buildCfoMissionReceipt(ev, ev.initialSnapshot, "javascript:alert(1)"),
      /Unsupported explorerBase protocol/,
    );

    const badRun = cloneJson(rawRun);
    badRun.confirmedTxs[7].amountStroops = "9999999";
    assert.throws(() => {
      const parsed = parseStaticEvidence(badRun, rawSnapshot);
      buildCfoMissionReceipt(parsed, parsed.initialSnapshot, parsed.explorerBase);
    }, /mismatch|spent/i);
  });

  it("B4 & B5: fails closed on wrong-contract snapshot fallback and non-spendable expired/closed grants", () => {
    const ev = getStaticEvidence();

    // B5: Wrong contractId on snapshot-fallback with spoofed .1234567 spendable grant MUST fail closed
    const spoofedFallback = {
      ...ev.initialSnapshot,
      contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      dataState: "snapshot-fallback" as const,
      grants: [
        {
          ...ev.initialSnapshot.grants![0],
          computed_status: 0,
          remaining: "1234567",
          pair_approved: true,
        },
      ],
    };
    const mismatchReceipt = buildCfoMissionReceipt(ev, spoofedFallback, ev.explorerBase);
    assert.equal(mismatchReceipt.provenance.dataState, "verification-failed");
    assert.equal(mismatchReceipt.provenance.isVerificationFailed, true);
    assert.equal(mismatchReceipt.provenance.isSnapshotFallback, false);
    assert.equal(mismatchReceipt.provenance.tone, "crimson");
    assert.equal(mismatchReceipt.grantRemainingPartition, null);
    assert.equal(mismatchReceipt.snapshotGrantRemainingPartition.spendableStroops, "0");

    // B4: Active mission with expired grant (computed_status: 2 or past expiry) never shows spendable > 0
    const expiredGrantLive = {
      ...ev.initialSnapshot,
      ok: true,
      transportOk: true,
      verified: true,
      dataState: "live-verified" as const,
      source: "live-rpc" as const,
      atomicLedgerRead: true,
      wasmHashMatches: true,
      invariantOk: true,
      contractStatus: {
        ...ev.initialSnapshot.contractStatus!,
        status: 1,
        expired: false,
      },
      grants: [
        {
          ...ev.initialSnapshot.grants![0],
          remaining: "2000000",
          revoked: false,
          computed_status: 2,
          pair_approved: true,
        },
      ],
    };
    const expReceipt = buildCfoMissionReceipt(ev, expiredGrantLive, ev.explorerBase);
    assert.equal(expReceipt.grantRemainingPartition?.spendableStroops, "0");
    assert.equal(expReceipt.grantRemainingPartition?.expiredReservedStroops, "2000000");

    // B5: Direct StaticEvidenceBundle with tampered historicalTransfers fails in buildCfoMissionReceipt
    const tamperedEv = cloneJson(ev);
    const researchPayTx = tamperedEv.confirmedTxs.find(
      (t) => t.action === "pay" && t.grantId === "research",
    )!;
    const transfer = tamperedEv.historicalTransfers!.find(
      (t) => t.txHash === researchPayTx.txHash,
    )!;
    transfer.to = tamperedEv.actors.vendor_vision.address;
    assert.throws(
      () => buildCfoMissionReceipt(tamperedEv, tamperedEv.initialSnapshot, tamperedEv.explorerBase),
      /transfer.*mismatch/i,
    );
  });
});
