import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import {
  createSandboxState,
  formatStroopsToDecimal,
  simulateMissionPlan,
  validateMissionManifest,
} from "../sandbox/policy-engine.mjs";
import { buildCfoMissionReceipt } from "../stellar/cfo-receipt.ts";
import { getStaticEvidence } from "../stellar/evidence.ts";
import {
  buildIsolatedTestnetRescuePlan,
  computeRescueBaselineComparison,
  computeRiskRadar,
  createInitialRescueSession,
  RESCUE_ACTORS,
  RESCUE_CONTRACTS,
  RESCUE_GRANTS,
  RESCUE_INVOICES,
  RESCUE_TIMESTAMPS,
  runRescueGuardrailProbe,
  runRescueToStage,
  advanceRescueStage,
  serializeRescueReportJson,
  simulateIsolatedPhase2Failover,
  validateStage6KeystoneForPhase2,
} from "./mission-rescue.mjs";
import {
  createVerifiedRescueArtifact,
  sha256HexUtf8,
  validateSvgArtifactMarkup,
} from "./rescue-artifacts.mjs";

describe("R9 rescue-artifacts deterministic SVG & SHA-256 verification", () => {
  it("computes exact FIPS 180-4 SHA-256 matching node:crypto", () => {
    const samples = [
      "",
      "Float402 Mission Rescue",
      "secondary_vision:1000000",
      "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    ];
    for (const s of samples) {
      const expected = crypto.createHash("sha256").update(s, "utf8").digest("hex");
      assert.equal(sha256HexUtf8(s), expected);
    }
  });

  it("produces verified SVG deliverables for secondary (0.10) and backup (0.10) and rejects tampered/malicious SVG", () => {
    const secondary = createVerifiedRescueArtifact("secondary_audit_chart", {
      jobId: "rescue_job_b",
      invoiceId: RESCUE_INVOICES.SECONDARY_B,
      amountStroops: "1000000",
      vendorAlias: RESCUE_ACTORS.vendorVision.alias,
    });
    const backup = createVerifiedRescueArtifact("backup_failover_chart", {
      jobId: "rescue_job_c",
      invoiceId: RESCUE_INVOICES.BACKUP_C,
      amountStroops: "1000000",
      vendorAlias: RESCUE_ACTORS.vendorVision.alias,
    });

    assert.equal(secondary.verified, true);
    assert.equal(secondary.mimeType, "image/svg+xml");
    assert.ok(secondary.svgMarkup.startsWith("<svg"));
    assert.ok(secondary.svgMarkup.endsWith("</svg>"));
    assert.equal(
      secondary.sha256Hex,
      crypto.createHash("sha256").update(secondary.svgMarkup, "utf8").digest("hex"),
    );
    assert.ok(validateSvgArtifactMarkup(secondary.svgMarkup).ok);

    assert.equal(backup.verified, true);
    assert.equal(
      backup.sha256Hex,
      crypto.createHash("sha256").update(backup.svgMarkup, "utf8").digest("hex"),
    );
    assert.ok(validateSvgArtifactMarkup(backup.svgMarkup).ok);
    assert.notEqual(secondary.sha256Hex, backup.sha256Hex);

    // Fail-closed SVG validation checks
    assert.equal(validateSvgArtifactMarkup(secondary.svgMarkup.slice(0, -8)).ok, false);
    assert.equal(validateSvgArtifactMarkup("<html><svg xmlns=\"http://www.w3.org/2000/svg\"></svg></html>").ok, false);
    assert.equal(
      validateSvgArtifactMarkup("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>").ok,
      false,
    );
    assert.equal(
      validateSvgArtifactMarkup("<svg xmlns=\"http://www.w3.org/2000/svg\"><rect onclick=\"x()\"/></svg>").ok,
      false,
    );
  });
});

describe("R9 9-stage Mission Rescue & Risk Radar state machine", () => {
  it("executes all 9 stages deterministically with exact stroop accounting, containment, failover, and 1.00 = 0.32 + 0.68 close", () => {
    const s1 = createInitialRescueSession();
    assert.equal(s1.currentStage, 1);
    assert.equal(s1.vault.invariantOk, true);
    assert.equal(s1.vault.funded, 10_000_000n);
    assert.equal(s1.vault.spent, 0n);
    assert.equal(s1.vault.unlocked, 0n);
    assert.equal(s1.vault.activeAllocated, 10_000_000n);
    assert.equal(s1.vault.refunded, 0n);
    assert.equal(s1.grants.find((g) => g.grantId === RESCUE_GRANTS.PRIMARY_RESEARCH.grantId)?.cap, 7_000_000n);
    assert.equal(s1.grants.find((g) => g.grantId === RESCUE_GRANTS.SECONDARY_VISION.grantId)?.cap, 3_000_000n);

    // Stage 2: A 0.12 paid-delivery-unknown (never delivered, never claimed lost)
    const s2 = advanceRescueStage(s1);
    assert.equal(s2.currentStage, 2);
    assert.equal(s2.vault.spent, 1_200_000n);
    const primaryAfterA = s2.grants.find((g) => g.grantId === RESCUE_GRANTS.PRIMARY_RESEARCH.grantId);
    assert.equal(primaryAfterA?.remaining, 5_800_000n);
    const payA = s2.deliverables.find((d) => d.id === "pay_a");
    assert.equal(payA?.deliveryStatus, "paid_delivery_unknown");
    assert.equal(payA?.artifact, null);
    assert.equal(payA?.fundsClassification, "paid_delivery_unconfirmed");

    // Stage 3: B 0.10 delivered with Artifact #1
    const s3 = advanceRescueStage(s2);
    assert.equal(s3.currentStage, 3);
    assert.equal(s3.vault.spent, 2_200_000n);
    assert.equal(s3.deliverables.filter((d) => d.deliveryStatus === "delivered").length, 1);

    // Stage 4: Reconcile/retry same Invoice A -> #16 InvoiceAlreadyPaid, ZERO debit
    const s4 = advanceRescueStage(s3);
    assert.equal(s4.currentStage, 4);
    assert.equal(s4.vault.spent, 2_200_000n);
    const stage4Entry = s4.ledger[s4.ledger.length - 1];
    assert.equal(stage4Entry?.contractErrorCode, 16);
    assert.equal(stage4Entry?.debitStroops, "0");

    // Stage 5: Pause primary pair via revoke_pair -> 0.58 stays allocated & blocked (NOT unlocked, NOT refunded)
    const s5 = advanceRescueStage(s4);
    assert.equal(s5.currentStage, 5);
    assert.equal(s5.vault.unlocked, 0n);
    assert.equal(s5.vault.refunded, 0n);
    const radar5 = computeRiskRadar(s5);
    assert.equal(radar5.pausedReservedStroops, "5800000");
    assert.equal(radar5.spendableStroops, "2000000");
    assert.equal(radar5.unlockedStroops, "0");
    assert.equal(radar5.refundedStroops, "0");

    // Stage 6: Owner revokes primary_research -> 0.58 moves permanently to unlocked
    const s6 = advanceRescueStage(s5);
    assert.equal(s6.currentStage, 6);
    assert.equal(s6.vault.unlocked, 5_800_000n);
    assert.equal(s6.vault.activeAllocated, 2_000_000n);
    assert.equal(s6.vault.refunded, 0n);
    const radar6 = computeRiskRadar(s6);
    assert.equal(radar6.pausedReservedStroops, "0");
    assert.equal(radar6.unlockedStroops, "5800000");

    // Stage 7: Owner approves backup pair -> Manager grants 0.10 backup_rescue (unlocked -> 0.48)
    const s7 = advanceRescueStage(s6);
    assert.equal(s7.currentStage, 7);
    assert.equal(s7.vault.unlocked, 4_800_000n);
    assert.equal(s7.vault.activeAllocated, 3_000_000n);
    const backupAfterGrant = s7.grants.find((g) => g.grantId === RESCUE_GRANTS.BACKUP_RESCUE.grantId);
    assert.equal(backupAfterGrant?.remaining, 1_000_000n);

    // Stage 8: Backup pays 0.10 delivered -> Artifact #2 verified, spent = 0.32
    const s8 = advanceRescueStage(s7);
    assert.equal(s8.currentStage, 8);
    assert.equal(s8.vault.spent, 3_200_000n);
    assert.equal(s8.deliverables.filter((d) => d.deliveryStatus === "delivered").length, 2);

    // Stage 9: Owner closes mission -> 0.68 refunded (0.48 unlocked + 0.20 secondary remaining)
    const s9 = advanceRescueStage(s8);
    assert.equal(s9.currentStage, 9);
    assert.equal(s9.vault.status, 2);
    assert.equal(s9.vault.funded, 10_000_000n);
    assert.equal(s9.vault.spent, 3_200_000n);
    assert.equal(s9.vault.refunded, 6_800_000n);
    assert.equal(s9.vault.unlocked, 0n);
    assert.equal(s9.vault.activeAllocated, 0n);
    assert.equal(s9.vault.invariantOk, true);
    assert.equal(formatStroopsToDecimal(s9.vault.spent + s9.vault.refunded), "1.00");

    // Step-by-step and direct runRescueToStage must agree identically
    const direct9 = runRescueToStage(9);
    assert.equal(direct9.vault.spent, s9.vault.spent);
    assert.equal(direct9.vault.refunded, s9.vault.refunded);
    assert.equal(direct9.deliverables.length, s9.deliverables.length);
  });

  it("blocks duplicate invoice, paused pair spend, unapproved backup pair grant, and manager close with zero debit", () => {
    const s4 = runRescueToStage(4);
    const dupProbe = runRescueGuardrailProbe(s4, "duplicate_invoice_a");
    assert.equal(dupProbe.blocked, true);
    assert.equal(dupProbe.errorKind, "contract_rule");
    assert.equal(dupProbe.contractErrorCode, 16);
    assert.equal(dupProbe.debitStroops, "0");

    const s5 = runRescueToStage(5);
    const pausedProbe = runRescueGuardrailProbe(s5, "paused_primary_pay");
    assert.equal(pausedProbe.blocked, true);
    assert.equal(pausedProbe.errorKind, "contract_rule");
    assert.equal(pausedProbe.contractErrorCode, 21);
    assert.equal(pausedProbe.debitStroops, "0");

    const s6 = runRescueToStage(6);
    const unapprovedProbe = runRescueGuardrailProbe(s6, "unapproved_backup_grant");
    assert.equal(unapprovedProbe.blocked, true);
    assert.equal(unapprovedProbe.errorKind, "contract_rule");
    assert.equal(unapprovedProbe.contractErrorCode, 21);
    assert.equal(unapprovedProbe.debitStroops, "0");

    const managerCloseProbe = runRescueGuardrailProbe(s6, "manager_close_attempt");
    assert.equal(managerCloseProbe.blocked, true);
    assert.equal(managerCloseProbe.errorKind, "local_planner");
    assert.equal(managerCloseProbe.localErrorCode, "LOCAL_WRONG_ACTOR");
    assert.equal(managerCloseProbe.debitStroops, "0");
  });

  it("reports honest baseline comparison (0.00 delta vs strong idempotent, hypothetical counterfactual label on 0.44/0.56)", () => {
    const baselines = computeRescueBaselineComparison();
    assert.equal(baselines.missionVaultV2.spentStroops, "3200000");
    assert.equal(baselines.missionVaultV2.refundedStroops, "6800000");
    assert.equal(baselines.strongIdempotentBaseline.spentStroops, "3200000");
    assert.equal(baselines.strongIdempotentBaseline.refundedStroops, "6800000");
    assert.equal(baselines.strongIdempotentBaseline.deltaSpendVsMissionVaultStroops, "0");
    assert.equal(baselines.strongIdempotentBaseline.hypotheticalCounterfactual, false);

    assert.equal(baselines.hypotheticalNaiveRetry.spentStroops, "4400000");
    assert.equal(baselines.hypotheticalNaiveRetry.refundedStroops, "5600000");
    assert.equal(baselines.hypotheticalNaiveRetry.deltaSpendVsMissionVaultStroops, "1200000");
    assert.equal(baselines.hypotheticalNaiveRetry.hypotheticalCounterfactual, true);
  });

  it("generates two validateMissionManifest-clean manifests for an isolated Testnet instance and simulates end-to-end", () => {
    const plan = buildIsolatedTestnetRescuePlan();
    assert.equal(plan.requiresFreshContractDeploy, true);
    assert.equal(plan.reusesClosedHistoricalV2Contract, false);
    assert.equal(plan.preservesHistorical3070CfoReceipt, true);
    assert.equal(plan.requiresExplicitOwnerApproval, true);
    assert.equal(plan.mainnetAllowed, false);
    assert.notEqual(plan.plannedContractId, RESCUE_CONTRACTS.HISTORICAL_V2_CONTRACT_ID);

    const v1 = validateMissionManifest(plan.phase1AllocationManifest);
    assert.equal(v1.ok, true, v1.ok ? "" : v1.message);

    const v2 = validateMissionManifest(plan.phase2FailoverManifest);
    assert.equal(v2.ok, true, v2.ok ? "" : v2.message);

    // Chained simulation via real policy-engine.mjs
    const sim1 = simulateMissionPlan(plan.phase1AllocationManifest);
    assert.equal(sim1.ok, true, sim1.message);
    assert.equal(sim1.finalState?.spent, 2_200_000n);
    assert.equal(sim1.finalState?.unlocked, 5_800_000n);

    const sim2 = simulateMissionPlan(plan.phase2FailoverManifest, {
      initialState: sim1.finalState ?? undefined,
    });
    assert.equal(sim2.ok, true, sim2.message);
    assert.equal(sim2.finalState?.status, 2);
    assert.equal(sim2.finalState?.spent, 3_200_000n);
    assert.equal(sim2.finalState?.refunded, 6_800_000n);
    assert.equal(sim2.finalState?.invariantOk, true);
  });

  it("serializes rescue JSON cleanly with secret guard and never mutates the historical 0.30/0.70 Testnet CFO receipt", () => {
    const s9 = runRescueToStage(9);
    const json = serializeRescueReportJson(s9);
    const parsed = JSON.parse(json);
    assert.equal(parsed.scenario, "R9_MISSION_RESCUE_RISK_RADAR");
    assert.equal(parsed.executionMode, "local_missionvault_v2_simulation");
    assert.equal(parsed.historicalCfoReceiptModified, false);
    assert.equal(parsed.accounting.fundedStroops, "10000000");
    assert.equal(parsed.accounting.spentStroops, "3200000");
    assert.equal(parsed.accounting.refundedStroops, "6800000");
    assert.equal(parsed.deliverables.verifiedArtifactCount, 2);

    // Fail-closed secret check without literal key in source
    const syntheticSeed = "S" + "A".repeat(55);
    assert.throws(
      () =>
        serializeRescueReportJson({
          ...s9,
          notes: syntheticSeed,
        }),
      /SECRET_LEAK_BLOCKED/,
    );

    // Confirm historical CFO receipt remains 1.00 / 0.30 / 0.70
    const ev = getStaticEvidence();
    const receipt = buildCfoMissionReceipt(ev, ev.initialSnapshot, ev.explorerBase);
    assert.equal(receipt.companyTotals.fundedStroops, "10000000");
    assert.equal(receipt.companyTotals.realizedOperatingSpendStroops, "3000000");
    assert.equal(receipt.companyTotals.returnedToTreasuryStroops, "7000000");
  });
});

describe("R9.1 narrow hardening regressions", () => {
  it("1. keeps Stage 8 Artifact #2 projected-only (actual refund 0.00) and byte/hash-identical at Stage 9 close", () => {
    const s8 = runRescueToStage(8);
    const s9 = runRescueToStage(9);
    const payC8 = s8.deliverables.find((d) => d.id === "pay_c");
    const payC9 = s9.deliverables.find((d) => d.id === "pay_c");
    assert.ok(payC8?.artifact && payC9?.artifact);

    assert.match(payC8.artifact.svgMarkup, /Projected Reclaimable/i);
    assert.match(payC8.artifact.svgMarkup, /Actual Refund at Stage 8: 0\.00 USDC/i);
    assert.doesNotMatch(payC8.artifact.svgMarkup, /Returned via Owner close\(\): 0\.68 USDC/i);

    assert.equal(payC8.artifact.svgMarkup, payC9.artifact.svgMarkup);
    assert.equal(payC8.artifact.sha256Hex, payC9.artifact.sha256Hex);

    const r8 = JSON.parse(serializeRescueReportJson(s8));
    const r9 = JSON.parse(serializeRescueReportJson(s9));
    assert.equal(r8.accounting.refundedStroops, "0");
    assert.equal(r8.accounting.projectedReclaimableStroops, "6800000");
    assert.equal(r8.stage9CloseSummary, null);

    assert.equal(r9.accounting.refundedStroops, "6800000");
    assert.equal(r9.accounting.projectedReclaimableStroops, "0");
    assert.equal(r9.stage9CloseSummary.actualRefundedStroops, "6800000");
    assert.equal(r9.stage9CloseSummary.backupArtifactSha256Unchanged, true);
  });

  it("2. frames vendor/delivery-path failover honestly, separates evidence layers, and rejects malformed XML", () => {
    assert.equal(
      validateSvgArtifactMarkup('<svg xmlns="http://www.w3.org/2000/svg"><g><rect></g></svg>').ok,
      false,
    );
    assert.equal(
      validateSvgArtifactMarkup('<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>').ok,
      false,
    );
    assert.equal(
      validateSvgArtifactMarkup('<svg xmlns="http://www.w3.org/2000/svg"><rect</svg>').ok,
      false,
    );

    const rep = JSON.parse(serializeRescueReportJson(runRescueToStage(9)));
    assert.equal(rep.failoverSemantics.failoverType, "vendor_delivery_path_failover");
    assert.equal(rep.failoverSemantics.backupUsesSameWorkerSigner, true);
    assert.equal(rep.failoverSemantics.workerOfflineFailoverSupported, false);
    assert.equal(rep.artifactEvidenceDistinction.localGeneratedTemplateSvg, true);
    assert.equal(rep.artifactEvidenceDistinction.externalVendorDeliveryProof, false);
    assert.equal(rep.artifactEvidenceDistinction.onChainReceiptProof, false);
  });

  it("3. blocks Phase 2 against funded-only state (0.90 trap), requires exact Stage 6 keystone, and marks offline template boundaries", () => {
    const plan = buildIsolatedTestnetRescuePlan();
    assert.equal(plan.planScope, "offline_template_planning_only");
    assert.equal(plan.contractIdIsExampleTemplateOnly, true);
    assert.equal(plan.deployedOnChain, false);
    assert.equal(plan.grantsLiveExecutionAuthority, false);
    assert.equal(plan.phase2StandaloneExpectsOkFalse, true);

    // Standalone empty vault fails
    const standaloneRes = simulateMissionPlan(plan.phase2FailoverManifest);
    assert.equal(standaloneRes.ok, false);

    // Funded-only state that would falsely yield 0.10 spent / 0.90 refunded MUST fail Stage 6 keystone gate
    const fundedOnly = createSandboxState({
      networkPassphrase: RESCUE_CONTRACTS.NETWORK_PASSPHRASE,
      contractId: RESCUE_CONTRACTS.PLANNED_ISOLATED_CONTRACT_ID,
      owner: RESCUE_ACTORS.owner.address,
      manager: RESCUE_ACTORS.manager.address,
      assetContractId: RESCUE_CONTRACTS.USDC_ASSET_CONTRACT_ID,
      missionExpiry: RESCUE_TIMESTAMPS.MISSION_EXPIRY,
      now: RESCUE_TIMESTAMPS.BASE + 320n,
      status: 1,
      funded: 10_000_000n,
      unlocked: 10_000_000n,
    });
    const fundedKeystone = validateStage6KeystoneForPhase2(fundedOnly);
    assert.equal(fundedKeystone.ok, false);

    const trappedPhase2 = simulateIsolatedPhase2Failover(plan.phase2FailoverManifest, fundedOnly);
    assert.equal(trappedPhase2.ok, false);
    assert.equal(trappedPhase2.ready, false);
    assert.equal(trappedPhase2.errorCode, "RESCUE_STAGE6_KEYSTONE_UNMET");

    // Exact Stage 6 keystone state passes with 0.32 spent / 0.68 refunded
    const s6 = runRescueToStage(6);
    const validKeystone = validateStage6KeystoneForPhase2(s6.vault);
    assert.equal(validKeystone.ok, true);
    const okPhase2 = simulateIsolatedPhase2Failover(plan.phase2FailoverManifest, s6.vault);
    assert.equal(okPhase2.ok, true);
    assert.equal(okPhase2.ready, true);
    assert.equal(okPhase2.finalSpentStroops, "3200000");
    assert.equal(okPhase2.finalRefundedStroops, "6800000");
  });

  it("4. preserves duplicate-probe rule precedence, counts 3 settled/4 attempted payments, enforces monotonic observedAt, distinguishes cumulative vs single-tx cap, and scopes approve_pair", () => {
    const s1 = runRescueToStage(1);
    const s4 = runRescueToStage(4);
    const s5 = runRescueToStage(5);
    const s6 = runRescueToStage(6);
    const s9 = runRescueToStage(9);

    assert.equal(runRescueGuardrailProbe(s1, "duplicate_invoice_a").executed, false);
    assert.equal(runRescueGuardrailProbe(s4, "duplicate_invoice_a").contractErrorCode, 16);
    assert.equal(runRescueGuardrailProbe(s5, "duplicate_invoice_a").contractErrorCode, 21);
    assert.equal(runRescueGuardrailProbe(s6, "duplicate_invoice_a").contractErrorCode, 10);
    assert.equal(runRescueGuardrailProbe(s9, "duplicate_invoice_a").contractErrorCode, 4);

    assert.deepEqual(s9.paymentStats, {
      settledPaymentCount: 3,
      attemptedPaymentCount: 4,
      blockedPaymentAttemptCount: 1,
    });

    // Strict monotonic observedAt across ALL ledger entries (accepted and rejected) & 0 debit on rejected
    for (let i = 0; i < s9.ledger.length; i += 1) {
      if (s9.ledger[i].outcome === "BLOCKED") {
        assert.equal(s9.ledger[i].debitStroops, "0");
      }
      if (i > 0) {
        assert.ok(
          BigInt(s9.ledger[i].observedAt) > BigInt(s9.ledger[i - 1].observedAt),
          `Non-monotonic observedAt at index ${i}`,
        );
      }
    }

    const r1 = computeRiskRadar(s1);
    assert.equal(r1.cumulativeEligibleStroops, "10000000");
    assert.equal(r1.maxSinglePaymentEligibleStroops, "2000000");

    const r5 = computeRiskRadar(s5);
    assert.equal(r5.cumulativeEligibleStroops, "2000000");
    assert.equal(r5.maxSinglePaymentEligibleStroops, "2000000");

    const r7 = computeRiskRadar(runRescueToStage(7));
    assert.equal(r7.cumulativeEligibleStroops, "3000000");
    assert.equal(r7.maxSinglePaymentEligibleStroops, "2000000");

    const json9 = JSON.parse(serializeRescueReportJson(s9));
    assert.equal(json9.paymentStats.settledPaymentCount, 3);
    assert.equal(json9.paymentStats.attemptedPaymentCount, 4);
    assert.match(json9.failoverSemantics.ownerPairApprovalScope, /does not allocate 0\.10/i);
  });

  it("5. advances Stage 4 probe observedAt monotonically past last ledger entry without mutating financial state", () => {
    const s4 = runRescueToStage(4);
    const lastLedgerObservedAt = s4.ledger[s4.ledger.length - 1]?.observedAt ?? "0";
    assert.equal(lastLedgerObservedAt, "1798500200");

    const probe = runRescueGuardrailProbe(s4, "duplicate_invoice_a");
    assert.equal(probe.executed, true);
    assert.equal(probe.blocked, true);
    assert.equal(probe.contractErrorCode, 16);
    assert.equal(probe.debitStroops, "0");
    assert.ok(
      BigInt(probe.observedAt) > BigInt(lastLedgerObservedAt),
      `Expected probe observedAt (${probe.observedAt}) > last ledger observedAt (${lastLedgerObservedAt})`,
    );
    assert.equal(probe.observedAt, "1798500201");
    assert.equal(s4.vault.funded, 10_000_000n);
    assert.equal(s4.vault.spent, 2_200_000n);
  });

  it("6. rejects malformed Stage 6 inputs, coherent mutations, and non-canonical Phase 2 variants while exposing paidInvoices swap limitation", () => {
    const plan = buildIsolatedTestnetRescuePlan();
    const s6 = runRescueToStage(6);

    // Malformed fail-closed checks
    assert.equal(validateStage6KeystoneForPhase2(null as never).ok, false);
    assert.equal(validateStage6KeystoneForPhase2({} as never).ok, false);
    assert.equal(simulateIsolatedPhase2Failover(null as never, s6.vault).ok, false);
    assert.equal(simulateIsolatedPhase2Failover(plan.phase2FailoverManifest, null as never).ready, false);

    // Coherent Stage 6 identity / grant / pair / paid-ID mutations fail cleanly
    assert.equal(
      validateStage6KeystoneForPhase2({
        ...s6.vault,
        owner: RESCUE_ACTORS.manager.address,
      }).ok,
      false,
    );
    assert.equal(
      validateStage6KeystoneForPhase2({
        ...s6.vault,
        approvedPairs: [
          ...s6.vault.approvedPairs,
          {
            agent: RESCUE_GRANTS.PRIMARY_RESEARCH.agentAddress,
            vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
          },
        ],
      }).ok,
      false,
    );

    // Non-canonical valid-schema Phase 2 manifests MUST NOT be READY
    const p2Base = plan.phase2FailoverManifest;
    const closeOnlyManifest = {
      ...p2Base,
      operations: p2Base.operations.filter((op) => op.action === "close"),
    };
    const closeOnlyRes = simulateIsolatedPhase2Failover(closeOnlyManifest, s6.vault);
    assert.equal(closeOnlyRes.ok, false);
    assert.equal(closeOnlyRes.ready, false);
    assert.equal(closeOnlyRes.errorCode, "RESCUE_PHASE2_CANONICAL_MISMATCH");

    const pay005Manifest = {
      ...p2Base,
      operations: p2Base.operations.map((op) =>
        op.action === "pay" ? { ...op, amountStroops: "500000" } : op,
      ),
    };
    const pay005Res = simulateIsolatedPhase2Failover(pay005Manifest, s6.vault);
    assert.equal(pay005Res.ok, false);
    assert.equal(pay005Res.ready, false);
    assert.equal(pay005Res.errorCode, "RESCUE_PHASE2_CANONICAL_MISMATCH");

    const closeMissingManifest = {
      ...p2Base,
      operations: p2Base.operations.filter((op) => op.action !== "close"),
    };
    const closeMissingRes = simulateIsolatedPhase2Failover(closeMissingManifest, s6.vault);
    assert.equal(closeMissingRes.ok, false);
    assert.equal(closeMissingRes.ready, false);
    assert.equal(closeMissingRes.errorCode, "RESCUE_PHASE2_CANONICAL_MISMATCH");

    // Canonical Phase 2 + exact Stage 6 succeeds with strict post-conditions & explicit limitations
    const okRes = simulateIsolatedPhase2Failover(p2Base, s6.vault);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.ready, true);
    assert.equal(okRes.finalSpentStroops, "3200000");
    assert.equal(okRes.finalRefundedStroops, "6800000");
    assert.equal(okRes.backupInvoicePaid, true);
    assert.equal(okRes.backupGrantRemainingStroops, "0");
    assert.equal(okRes.planHelperOnly, true);
    assert.equal(okRes.grantsSigningAuthority, false);
    assert.match(okRes.sandboxStateInvoiceLimitation, /swapped/i);
  });
});
