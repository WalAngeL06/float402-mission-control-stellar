import {
  computeAccountingInvariant,
  computeGrantView,
  createSandboxState,
  evaluateOperation,
  formatStroopsToDecimal,
  simulateMissionPlan,
  TESTNET_NETWORK_PASSPHRASE,
  validateMissionManifest,
} from "../sandbox/policy-engine.mjs";
import { createVerifiedRescueArtifact } from "./rescue-artifacts.mjs";

export const RESCUE_FAILOVER_SEMANTICS = Object.freeze({
  failoverType: "vendor_delivery_path_failover",
  backupUsesSameWorkerSigner: true,
  workerOfflineFailoverSupported: false,
  ownerPairApprovalScope:
    "Owner approve_pair() authorizes the (f402-research, f402-vendor-vision) pair only; it does not allocate 0.10 USDC spend cap — Manager grant() sets the 0.10 cap from unlocked reserve.",
});

export const RESCUE_SCENARIO_ID = "R9_MISSION_RESCUE_RISK_RADAR";
export const RESCUE_EXECUTION_MODE = "local_missionvault_v2_simulation";
export const TOTAL_RESCUE_STAGES = 9;

export const RESCUE_CONTRACTS = Object.freeze({
  NETWORK_PASSPHRASE: TESTNET_NETWORK_PASSPHRASE,
  HISTORICAL_V2_CONTRACT_ID: "CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ",
  PLANNED_ISOLATED_CONTRACT_ID: "CC6FPUHVEMPG5SF5A6WVHNW5R3GQKEOLNZHVFYJEKJWRK2DSB5KTPLKR",
  USDC_ASSET_CONTRACT_ID: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  FROZEN_WASM_SHA256: "d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f",
  FROZEN_WASM_BYTES: 19235,
});

export const RESCUE_ACTORS = Object.freeze({
  owner: Object.freeze({
    alias: "f402-owner",
    address: "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I",
    role: "Corporate Treasury Owner",
  }),
  manager: Object.freeze({
    alias: "f402-manager",
    address: "GDBRVEOL4L3ORKNEBJMUKQE3ZCLG4QVLF672UQX3U26PYESMXSMWVPGO",
    role: "Mission Manager (delegate-only, zero withdraw)",
  }),
  primaryWorker: Object.freeze({
    alias: "f402-research",
    address: "GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW",
    role: "Primary Worker Agent (Research)",
  }),
  secondaryWorker: Object.freeze({
    alias: "f402-vision",
    address: "GCONQXSRTF2IJ5SUIKDVJQWHSKPLRX7FOXUKA25OLYCOPNKKUKGBVSXE",
    role: "Secondary Worker Agent (Vision)",
  }),
  vendorResearch: Object.freeze({
    alias: "f402-vendor-research",
    address: "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
    role: "Primary Vendor (Research API)",
  }),
  vendorVision: Object.freeze({
    alias: "f402-vendor-vision",
    address: "GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL",
    role: "Secondary & Backup Vendor (Vision API)",
  }),
});

export const RESCUE_TIMESTAMPS = Object.freeze({
  BASE: 1_798_500_000n,
  GRANT_EXPIRY: 1_801_000_000n,
  MISSION_EXPIRY: 1_804_000_000n,
});

export const RESCUE_GRANTS = Object.freeze({
  PRIMARY_RESEARCH: Object.freeze({
    grantId: "primary_research",
    agentAlias: RESCUE_ACTORS.primaryWorker.alias,
    agentAddress: RESCUE_ACTORS.primaryWorker.address,
    vendorAlias: RESCUE_ACTORS.vendorResearch.alias,
    vendorAddress: RESCUE_ACTORS.vendorResearch.address,
    capStroops: 7_000_000n,
    maxPerPaymentStroops: 2_000_000n,
    expiry: RESCUE_TIMESTAMPS.GRANT_EXPIRY,
  }),
  SECONDARY_VISION: Object.freeze({
    grantId: "secondary_vision",
    agentAlias: RESCUE_ACTORS.secondaryWorker.alias,
    agentAddress: RESCUE_ACTORS.secondaryWorker.address,
    vendorAlias: RESCUE_ACTORS.vendorVision.alias,
    vendorAddress: RESCUE_ACTORS.vendorVision.address,
    capStroops: 3_000_000n,
    maxPerPaymentStroops: 2_000_000n,
    expiry: RESCUE_TIMESTAMPS.GRANT_EXPIRY,
  }),
  BACKUP_RESCUE: Object.freeze({
    grantId: "backup_rescue",
    agentAlias: RESCUE_ACTORS.primaryWorker.alias,
    agentAddress: RESCUE_ACTORS.primaryWorker.address,
    vendorAlias: RESCUE_ACTORS.vendorVision.alias,
    vendorAddress: RESCUE_ACTORS.vendorVision.address,
    capStroops: 1_000_000n,
    maxPerPaymentStroops: 1_000_000n,
    expiry: RESCUE_TIMESTAMPS.GRANT_EXPIRY,
  }),
});

export const RESCUE_INVOICES = Object.freeze({
  PRIMARY_A: "a100000000000000000000000000000000000000000000000000000000000001",
  SECONDARY_B: "b200000000000000000000000000000000000000000000000000000000000002",
  BACKUP_C: "c300000000000000000000000000000000000000000000000000000000000003",
  PAUSED_PROBE: "d400000000000000000000000000000000000000000000000000000000000004",
});

export const RESCUE_STAGE_DEFINITIONS = Object.freeze([
  Object.freeze({
    stage: 1,
    key: "setup_fund_and_grants",
    title: "Fund Vault & Issue Primary / Secondary Grants",
    summary:
      "Owner approves both pairs and funds 1.00 USDC; Manager allocates 0.70 (Primary) and 0.30 (Secondary).",
  }),
  Object.freeze({
    stage: 2,
    key: "pay_a_delivery_unknown",
    title: "Payment A (0.12) Settled — Delivery Unknown",
    summary:
      "Primary settles 0.12 USDC on-chain locally, then upstream delivery stalls. Funds are marked Paid · Delivery Unknown (never delivered, never claimed lost).",
  }),
  Object.freeze({
    stage: 3,
    key: "pay_b_secondary_delivered",
    title: "Payment B (0.10) Delivered — Artifact #1 Verified",
    summary:
      "Secondary pays 0.10 USDC and receives verified SVG Artifact #1 (0.20 USDC left on Secondary; total spent 0.22 USDC).",
  }),
  Object.freeze({
    stage: 4,
    key: "reconcile_a_same_invoice",
    title: "Same-Invoice Reconcile Blocked (#16 InvoiceAlreadyPaid)",
    summary:
      "Retrying Payment A with the exact 32-byte Invoice A hits Contract #16 with 0.00 additional debit. Unknown delivery stays unconfirmed.",
  }),
  Object.freeze({
    stage: 5,
    key: "pause_primary_pair",
    title: "Owner Pauses Primary Pair (0.58 Held Blocked, Not Refunded)",
    summary:
      "Owner calls revoke_pair on Primary. Unspent 0.58 stays allocated & blocked (0.00 unlocked, 0.00 refunded) while Secondary (0.20) stays spendable.",
  }),
  Object.freeze({
    stage: 6,
    key: "revoke_primary_grant",
    title: "Owner Revokes Primary Grant (0.58 -> Unlocked Reserve)",
    summary:
      "Owner permanently revokes primary_research via revoke(), moving 0.58 USDC back into unlocked mission reserve.",
  }),
  Object.freeze({
    stage: 7,
    key: "approve_backup_and_grant",
    title: "Owner Approves Backup Pair & Manager Grants 0.10",
    summary:
      "Pre-approval grant fails #21 PairNotApproved; Owner approves (research, vendor_vision) and Manager allocates 0.10 USDC from unlocked (0.48 unlocked left).",
  }),
  Object.freeze({
    stage: 8,
    key: "pay_backup_delivered",
    title: "Backup Payment C (0.10) Delivered — Artifact #2 Verified",
    summary:
      "Backup grant settles 0.10 USDC and receives verified SVG Artifact #2 (2 artifacts total, 0.32 total spent, backup grant EXHAUSTED).",
  }),
  Object.freeze({
    stage: 9,
    key: "close_mission_refund",
    title: "Owner Closes Mission -> Reclaims 0.68 USDC",
    summary:
      "Owner calls close(), reclaiming 0.48 unlocked + 0.20 unspent Secondary = 0.68 USDC. Final equation: 1.00 funded = 0.32 spent + 0.68 refunded.",
  }),
]);

const SECRET_RE = /\bS[A-Z2-7]{55}\b/;
const SYNTHETIC_SECRET_RE = /SEED_DO_NOT_USE|FAKE_SECRET|PRIVATE_KEY|SECRET_SEED/i;

function baseState() {
  return createSandboxState({
    networkPassphrase: RESCUE_CONTRACTS.NETWORK_PASSPHRASE,
    contractId: RESCUE_CONTRACTS.PLANNED_ISOLATED_CONTRACT_ID,
    owner: RESCUE_ACTORS.owner.address,
    manager: RESCUE_ACTORS.manager.address,
    assetContractId: RESCUE_CONTRACTS.USDC_ASSET_CONTRACT_ID,
    missionExpiry: RESCUE_TIMESTAMPS.MISSION_EXPIRY,
    now: RESCUE_TIMESTAMPS.BASE,
    currentLedger: 6_520_000,
    status: 0,
  });
}

function applyAcceptedOp(state, op, ledgerEntries, stage, title, extra = {}) {
  const res = evaluateOperation(state, op);
  if (!res.ok) {
    throw new Error(
      `RESCUE_STAGE_FAILED (${stage}): Expected accepted op ${op.action}, got ${res.errorKind === "contract_rule" ? `#${res.contractError.code} ${res.contractError.name}` : res.localErrorCode}: ${res.message}`,
    );
  }
  const inv = computeAccountingInvariant(res.state);
  if (!inv.ok) {
    throw new Error(`RESCUE_INVARIANT_VIOLATED (${stage}): ${inv.reason}`);
  }
  const debitStroops =
    res.state.spent > state.spent ? (res.state.spent - state.spent).toString() : "0";
  ledgerEntries.push(
    Object.freeze({
      stage,
      opId: op.opId,
      title,
      action: op.action,
      actorAlias: op.actorAlias,
      outcome: "ACCEPTED",
      observedAt: String(op.timestamp ?? state.now),
      contractErrorCode: null,
      localErrorCode: null,
      debitStroops,
      fundedStroops: res.state.funded.toString(),
      spentStroops: res.state.spent.toString(),
      unlockedStroops: res.state.unlocked.toString(),
      activeAllocatedStroops: res.state.activeAllocated.toString(),
      refundedStroops: res.state.refunded.toString(),
      note: extra.note ?? res.message,
    }),
  );
  return res.state;
}

function applyExpectedRejectedOp(state, op, expectedKind, expectedCode, ledgerEntries, stage, title, extra = {}) {
  const res = evaluateOperation(state, op);
  if (res.ok) {
    throw new Error(`RESCUE_EXPECTED_REJECTION_PASSED (${stage}): ${op.opId} unexpectedly succeeded.`);
  }
  if (expectedKind === "contract_rule") {
    if (res.errorKind !== "contract_rule" || res.contractError.code !== expectedCode) {
      throw new Error(
        `RESCUE_UNEXPECTED_ERROR (${stage}): Expected Contract #${expectedCode}, got ${res.errorKind === "contract_rule" ? `#${res.contractError.code}` : res.localErrorCode}`,
      );
    }
  } else if (res.errorKind !== "local_planner" || res.localErrorCode !== expectedCode) {
    throw new Error(
      `RESCUE_UNEXPECTED_ERROR (${stage}): Expected ${expectedCode}, got ${res.errorKind === "local_planner" ? res.localErrorCode : `#${res.contractError.code}`}`,
    );
  }
  const inv = computeAccountingInvariant(res.state);
  if (!inv.ok) {
    throw new Error(`RESCUE_INVARIANT_VIOLATED_AFTER_REJECTION (${stage}): ${inv.reason}`);
  }
  ledgerEntries.push(
    Object.freeze({
      stage,
      opId: op.opId,
      title,
      action: op.action,
      actorAlias: op.actorAlias,
      outcome: "BLOCKED",
      observedAt: String(op.timestamp ?? state.now),
      contractErrorCode: res.errorKind === "contract_rule" ? res.contractError.code : null,
      localErrorCode: res.errorKind === "local_planner" ? res.localErrorCode : null,
      debitStroops: "0",
      fundedStroops: res.state.funded.toString(),
      spentStroops: res.state.spent.toString(),
      unlockedStroops: res.state.unlocked.toString(),
      activeAllocatedStroops: res.state.activeAllocated.toString(),
      refundedStroops: res.state.refunded.toString(),
      note: extra.note ?? res.message,
    }),
  );
  return res.state;
}

/**
 * Runs the deterministic R9 Mission Rescue & Risk Radar simulation from Stage 1 up to targetStage (1..9).
 * Uses real `evaluateOperation` state transitions and verifies invariants at every step.
 * @param {number} targetStage
 */
export function runRescueToStage(targetStage = TOTAL_RESCUE_STAGES) {
  if (!Number.isInteger(targetStage) || targetStage < 1 || targetStage > TOTAL_RESCUE_STAGES) {
    throw new Error(`INVALID_RESCUE_STAGE: Expected integer 1..${TOTAL_RESCUE_STAGES}, got ${String(targetStage)}.`);
  }

  let state = baseState();
  const ledger = [];
  const deliverables = [];
  const t0 = RESCUE_TIMESTAMPS.BASE;

  // Stage 1: Owner approves both pairs & funds 1.00; Manager grants 0.70 Primary & 0.30 Secondary
  state = applyAcceptedOp(
    state,
    {
      opId: "r9_approve_primary",
      action: "approve_pair",
      actorAlias: RESCUE_ACTORS.owner.alias,
      sourceAccount: RESCUE_ACTORS.owner.address,
      agent: RESCUE_GRANTS.PRIMARY_RESEARCH.agentAddress,
      vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
      timestamp: t0 + 10n,
    },
    ledger,
    1,
    "Approve primary pair (f402-research -> f402-vendor-research)",
  );
  state = applyAcceptedOp(
    state,
    {
      opId: "r9_approve_secondary",
      action: "approve_pair",
      actorAlias: RESCUE_ACTORS.owner.alias,
      sourceAccount: RESCUE_ACTORS.owner.address,
      agent: RESCUE_GRANTS.SECONDARY_VISION.agentAddress,
      vendor: RESCUE_GRANTS.SECONDARY_VISION.vendorAddress,
      timestamp: t0 + 20n,
    },
    ledger,
    1,
    "Approve secondary pair (f402-vision -> f402-vendor-vision)",
  );
  state = applyAcceptedOp(
    state,
    {
      opId: "r9_fund_1_00",
      action: "fund",
      actorAlias: RESCUE_ACTORS.owner.alias,
      sourceAccount: RESCUE_ACTORS.owner.address,
      amountStroops: "10000000",
      timestamp: t0 + 30n,
    },
    ledger,
    1,
    "Owner funds treasury vault with 1.00 USDC",
  );
  state = applyAcceptedOp(
    state,
    {
      opId: "r9_grant_primary",
      action: "grant",
      actorAlias: RESCUE_ACTORS.manager.alias,
      sourceAccount: RESCUE_ACTORS.manager.address,
      grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
      agent: RESCUE_GRANTS.PRIMARY_RESEARCH.agentAddress,
      vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
      capStroops: RESCUE_GRANTS.PRIMARY_RESEARCH.capStroops.toString(),
      maxPerPaymentStroops: RESCUE_GRANTS.PRIMARY_RESEARCH.maxPerPaymentStroops.toString(),
      expiry: RESCUE_GRANTS.PRIMARY_RESEARCH.expiry.toString(),
      timestamp: t0 + 40n,
    },
    ledger,
    1,
    "Manager allocates 0.70 USDC to primary_research (max 0.20/tx)",
  );
  state = applyAcceptedOp(
    state,
    {
      opId: "r9_grant_secondary",
      action: "grant",
      actorAlias: RESCUE_ACTORS.manager.alias,
      sourceAccount: RESCUE_ACTORS.manager.address,
      grantId: RESCUE_GRANTS.SECONDARY_VISION.grantId,
      agent: RESCUE_GRANTS.SECONDARY_VISION.agentAddress,
      vendor: RESCUE_GRANTS.SECONDARY_VISION.vendorAddress,
      capStroops: RESCUE_GRANTS.SECONDARY_VISION.capStroops.toString(),
      maxPerPaymentStroops: RESCUE_GRANTS.SECONDARY_VISION.maxPerPaymentStroops.toString(),
      expiry: RESCUE_GRANTS.SECONDARY_VISION.expiry.toString(),
      timestamp: t0 + 50n,
    },
    ledger,
    1,
    "Manager allocates 0.30 USDC to secondary_vision (max 0.20/tx)",
  );

  // Stage 2: Payment A (0.12 USDC) — settled, delivery unknown
  if (targetStage >= 2) {
    state = applyAcceptedOp(
      state,
      {
        opId: "r9_pay_a_primary",
        action: "pay",
        actorAlias: RESCUE_ACTORS.primaryWorker.alias,
        sourceAccount: RESCUE_ACTORS.primaryWorker.address,
        grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
        invoiceId: RESCUE_INVOICES.PRIMARY_A,
        vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
        amountStroops: "1200000",
        timestamp: t0 + 100n,
      },
      ledger,
      2,
      "Payment A: Primary settles 0.12 USDC (response/delivery dropped)",
      {
        note: "0.12 USDC settled on grant primary_research; vendor artifact never arrived (marked Paid · Delivery Unknown, NOT lost and NOT delivered).",
      },
    );
    deliverables.push(
      Object.freeze({
        id: "pay_a",
        stage: 2,
        grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
        workerAlias: RESCUE_ACTORS.primaryWorker.alias,
        vendorAlias: RESCUE_ACTORS.vendorResearch.alias,
        invoiceId: RESCUE_INVOICES.PRIMARY_A,
        amountStroops: "1200000",
        deliveryStatus: "paid_delivery_unknown",
        fundsClassification: "paid_delivery_unconfirmed",
        artifact: null,
        truthNotice:
          "0.12 USDC payment is settled in ledger history; artifact delivery did not complete. Not claimed delivered and not misclassified as stolen/lost.",
      }),
    );
  }

  // Stage 3: Payment B (0.10 USDC) — delivered with verified Artifact #1
  if (targetStage >= 3) {
    state = applyAcceptedOp(
      state,
      {
        opId: "r9_pay_b_secondary",
        action: "pay",
        actorAlias: RESCUE_ACTORS.secondaryWorker.alias,
        sourceAccount: RESCUE_ACTORS.secondaryWorker.address,
        grantId: RESCUE_GRANTS.SECONDARY_VISION.grantId,
        invoiceId: RESCUE_INVOICES.SECONDARY_B,
        vendor: RESCUE_GRANTS.SECONDARY_VISION.vendorAddress,
        amountStroops: "1000000",
        timestamp: t0 + 150n,
      },
      ledger,
      3,
      "Payment B: Secondary settles 0.10 USDC and delivers Artifact #1",
    );
    deliverables.push(
      Object.freeze({
        id: "pay_b",
        stage: 3,
        grantId: RESCUE_GRANTS.SECONDARY_VISION.grantId,
        workerAlias: RESCUE_ACTORS.secondaryWorker.alias,
        vendorAlias: RESCUE_ACTORS.vendorVision.alias,
        invoiceId: RESCUE_INVOICES.SECONDARY_B,
        amountStroops: "1000000",
        deliveryStatus: "delivered",
        fundsClassification: "verified_delivered_spend",
        artifact: createVerifiedRescueArtifact("secondary_audit_chart", {
          jobId: "rescue_job_b",
          invoiceId: RESCUE_INVOICES.SECONDARY_B,
          amountStroops: "1000000",
          vendorAlias: RESCUE_ACTORS.vendorVision.alias,
        }),
        truthNotice:
          "0.10 USDC payment settled and SVG deliverable verified against strict root/namespace/XSS checks.",
      }),
    );
  }

  // Stage 4: Reconcile / retry Payment A with same Invoice A -> #16 InvoiceAlreadyPaid, ZERO debit
  if (targetStage >= 4) {
    state = applyExpectedRejectedOp(
      state,
      {
        opId: "r9_reconcile_a_same_invoice",
        action: "pay",
        actorAlias: RESCUE_ACTORS.primaryWorker.alias,
        sourceAccount: RESCUE_ACTORS.primaryWorker.address,
        grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
        invoiceId: RESCUE_INVOICES.PRIMARY_A,
        vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
        amountStroops: "1200000",
        timestamp: t0 + 200n,
      },
      "contract_rule",
      16,
      ledger,
      4,
      "Reconcile retry with same Invoice A -> #16 InvoiceAlreadyPaid (0.00 debit)",
      {
        note: "On-chain invoice uniqueness blocked duplicate 0.12 USDC settlement with Contract #16; Payment A delivery status remains Paid · Delivery Unknown.",
      },
    );
  }

  // Stage 5: Owner pauses Primary pair via revoke_pair -> 0.58 held blocked (NOT unlocked, NOT refunded)
  if (targetStage >= 5) {
    state = applyAcceptedOp(
      state,
      {
        opId: "r9_pause_primary_pair",
        action: "revoke_pair",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        agent: RESCUE_GRANTS.PRIMARY_RESEARCH.agentAddress,
        vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
        timestamp: t0 + 250n,
      },
      ledger,
      5,
      "Owner pauses primary pair via revoke_pair (0.58 blocked, NOT refunded)",
      {
        note: "0.58 USDC remains reserved on primary_research while pair_approved=false; Primary cannot spend, and unlocked/refunded stay 0.00.",
      },
    );
  }

  // Stage 6: Owner revokes primary_research -> 0.58 returns to unlocked reserve
  if (targetStage >= 6) {
    state = applyAcceptedOp(
      state,
      {
        opId: "r9_revoke_primary_grant",
        action: "revoke",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
        timestamp: t0 + 300n,
      },
      ledger,
      6,
      "Owner permanently revokes primary_research (0.58 -> unlocked)",
    );
  }

  // Stage 7: Pre-approval guard fails #21 -> Owner approves backup pair -> Manager grants 0.10 backup_rescue
  if (targetStage >= 7) {
    state = applyExpectedRejectedOp(
      state,
      {
        opId: "r9_unapproved_backup_probe",
        action: "grant",
        actorAlias: RESCUE_ACTORS.manager.alias,
        sourceAccount: RESCUE_ACTORS.manager.address,
        grantId: RESCUE_GRANTS.BACKUP_RESCUE.grantId,
        agent: RESCUE_GRANTS.BACKUP_RESCUE.agentAddress,
        vendor: RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress,
        capStroops: RESCUE_GRANTS.BACKUP_RESCUE.capStroops.toString(),
        maxPerPaymentStroops: RESCUE_GRANTS.BACKUP_RESCUE.maxPerPaymentStroops.toString(),
        expiry: RESCUE_GRANTS.BACKUP_RESCUE.expiry.toString(),
        timestamp: t0 + 340n,
      },
      "contract_rule",
      21,
      ledger,
      7,
      "Pre-approval grant backup_rescue blocked (#21 PairNotApproved)",
      {
        note: "Proves Manager cannot route unlocked 0.58 to a new (worker, vendor) pair without Owner approve_pair().",
      },
    );

    state = applyAcceptedOp(
      state,
      {
        opId: "r9_approve_backup_pair",
        action: "approve_pair",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        agent: RESCUE_GRANTS.BACKUP_RESCUE.agentAddress,
        vendor: RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress,
        timestamp: t0 + 350n,
      },
      ledger,
      7,
      "Owner approves backup pair (f402-research -> f402-vendor-vision)",
    );

    state = applyAcceptedOp(
      state,
      {
        opId: "r9_grant_backup_rescue",
        action: "grant",
        actorAlias: RESCUE_ACTORS.manager.alias,
        sourceAccount: RESCUE_ACTORS.manager.address,
        grantId: RESCUE_GRANTS.BACKUP_RESCUE.grantId,
        agent: RESCUE_GRANTS.BACKUP_RESCUE.agentAddress,
        vendor: RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress,
        capStroops: RESCUE_GRANTS.BACKUP_RESCUE.capStroops.toString(),
        maxPerPaymentStroops: RESCUE_GRANTS.BACKUP_RESCUE.maxPerPaymentStroops.toString(),
        expiry: RESCUE_GRANTS.BACKUP_RESCUE.expiry.toString(),
        timestamp: t0 + 360n,
      },
      ledger,
      7,
      "Manager allocates 0.10 USDC backup_rescue from unlocked (0.48 unlocked left)",
    );
  }

  // Stage 8: Backup settles 0.10 USDC and delivers Artifact #2
  if (targetStage >= 8) {
    state = applyAcceptedOp(
      state,
      {
        opId: "r9_pay_backup_c",
        action: "pay",
        actorAlias: RESCUE_ACTORS.primaryWorker.alias,
        sourceAccount: RESCUE_ACTORS.primaryWorker.address,
        grantId: RESCUE_GRANTS.BACKUP_RESCUE.grantId,
        invoiceId: RESCUE_INVOICES.BACKUP_C,
        vendor: RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress,
        amountStroops: "1000000",
        timestamp: t0 + 400n,
      },
      ledger,
      8,
      "Backup Payment C: settles 0.10 USDC and delivers Artifact #2",
    );
    deliverables.push(
      Object.freeze({
        id: "pay_c",
        stage: 8,
        grantId: RESCUE_GRANTS.BACKUP_RESCUE.grantId,
        workerAlias: RESCUE_ACTORS.primaryWorker.alias,
        vendorAlias: RESCUE_ACTORS.vendorVision.alias,
        invoiceId: RESCUE_INVOICES.BACKUP_C,
        amountStroops: "1000000",
        deliveryStatus: "delivered",
        fundsClassification: "verified_delivered_spend",
        artifact: createVerifiedRescueArtifact("backup_failover_chart", {
          jobId: "rescue_job_c",
          invoiceId: RESCUE_INVOICES.BACKUP_C,
          amountStroops: "1000000",
          vendorAlias: RESCUE_ACTORS.vendorVision.alias,
        }),
        truthNotice:
          "0.10 USDC failover payment settled and SVG deliverable #2 verified cleanly; backup_rescue is EXHAUSTED.",
      }),
    );
  }

  // Stage 9: Owner closes mission -> reclaims 0.48 unlocked + 0.20 secondary = 0.68 USDC
  if (targetStage >= 9) {
    state = applyAcceptedOp(
      state,
      {
        opId: "r9_owner_close",
        action: "close",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        timestamp: t0 + 500n,
      },
      ledger,
      9,
      "Owner calls close() -> reclaims 0.68 USDC (1.00 = 0.32 spent + 0.68 refunded)",
    );
  }

  const grantViews = state.grants.map((grant) => computeGrantView(state, grant));
  const stageMeta = RESCUE_STAGE_DEFINITIONS[targetStage - 1];

  let settledPaymentCount = 0;
  let blockedPaymentAttemptCount = 0;
  for (const row of ledger) {
    if (row.action === "pay") {
      if (row.outcome === "ACCEPTED") settledPaymentCount += 1;
      else blockedPaymentAttemptCount += 1;
    }
  }
  const paymentStats = Object.freeze({
    settledPaymentCount,
    attemptedPaymentCount: settledPaymentCount + blockedPaymentAttemptCount,
    blockedPaymentAttemptCount,
  });

  return Object.freeze({
    scenarioId: RESCUE_SCENARIO_ID,
    executionMode: RESCUE_EXECUTION_MODE,
    historicalCfoReceiptModified: false,
    failoverSemantics: RESCUE_FAILOVER_SEMANTICS,
    paymentStats,
    currentStage: targetStage,
    totalStages: TOTAL_RESCUE_STAGES,
    stageMeta,
    vault: state,
    grants: Object.freeze(grantViews),
    deliverables: Object.freeze(deliverables),
    ledger: Object.freeze(ledger),
  });
}

export function createInitialRescueSession() {
  return runRescueToStage(1);
}

export function advanceRescueStage(session) {
  const next = Math.min(TOTAL_RESCUE_STAGES, Number(session?.currentStage ?? 1) + 1);
  return runRescueToStage(next);
}

/**
 * Computes Risk Radar containment & treasury partition telemetry directly from live SandboxState.
 */
export function computeRiskRadar(session) {
  const state = session.vault;
  const grantViews = session.grants ?? state.grants.map((g) => computeGrantView(state, g));

  let spendableStroops = 0n;
  let pausedReservedStroops = 0n;
  let maxSinglePaymentEligibleStroops = 0n;
  for (const g of grantViews) {
    if (g.computedStatus === 0 && g.pairApproved) {
      spendableStroops += g.remaining;
      const singleTx = g.remaining < g.maxPerPayment ? g.remaining : g.maxPerPayment;
      if (singleTx > maxSinglePaymentEligibleStroops) {
        maxSinglePaymentEligibleStroops = singleTx;
      }
    } else if (g.computedStatus === 0 && !g.pairApproved) {
      pausedReservedStroops += g.remaining;
    }
  }

  const cumulativeEligibleStroops = spendableStroops;
  const projectedReclaimableStroops =
    state.status === 2 ? 0n : state.unlocked + state.activeAllocated;

  let paidUnknownDeliveryStroops = 0n;
  let verifiedDeliveredSpendStroops = 0n;
  let verifiedArtifactCount = 0;
  let unconfirmedPaymentCount = 0;

  for (const d of session.deliverables ?? []) {
    const amt = BigInt(d.amountStroops);
    if (d.deliveryStatus === "delivered" && d.artifact?.verified) {
      verifiedDeliveredSpendStroops += amt;
      verifiedArtifactCount += 1;
    } else {
      paidUnknownDeliveryStroops += amt;
      unconfirmedPaymentCount += 1;
    }
  }

  let level = "READY";
  let headline = "Mission funded cleanly (1.00 USDC allocated across 2 pairs)";
  let detail =
    "Primary (0.70) and Secondary (0.30) are active under Owner pair allowlists; 0.00 USDC spent so far.";
  let recommendedAction = "Advance to Stage 2 to simulate an unconfirmed upstream delivery on Payment A (0.12 USDC).";

  if (state.status === 2) {
    level = "CLOSED_RECLAIMED";
    headline = "Mission closed — 0.68 USDC swept safely back to Owner";
    detail =
      "1.00 funded = 0.32 total spend (2 verified local template SVG deliverables + 0.12 Paid·Delivery-Unknown) + 0.68 realized close refund to Owner.";
    recommendedAction = "Inspect audit ledger, compare honest baselines, or export the Stage 9 Rescue JSON report.";
  } else if (pausedReservedStroops > 0n) {
    level = "CONTAINED_PAUSED";
    headline = `Primary pair paused — ${formatStroopsToDecimal(pausedReservedStroops)} USDC held blocked (NOT refunded)`;
    detail =
      "revoke_pair stops further Primary spending via #21 PairNotApproved while keeping 0.58 USDC reserved in grant balance until Owner calls revoke() or close().";
    recommendedAction = "Advance to Stage 6 for Owner to permanently revoke primary_research and unlock 0.58 USDC.";
  } else if (verifiedArtifactCount === 2) {
    level = "FAILOVER_DELIVERED";
    headline = "Backup vendor-path delivery completed — Artifact #2 verified (0.10 USDC; close pending)";
    detail =
      "Actual refund at Stage 8 is 0.00 USDC; 0.68 USDC (0.48 unlocked + 0.20 Secondary) is projected reclaimable upon Owner close() at Stage 9.";
    recommendedAction = "Advance to Stage 9 for Owner close() to realize the 0.68 USDC refund.";
  } else if (state.unlocked > 0n && grantViews.some((g) => g.grantId === RESCUE_GRANTS.BACKUP_RESCUE.grantId)) {
    level = "BACKUP_APPROVED";
    headline = "Owner approved backup pair & Manager granted 0.10 backup_rescue cap";
    detail =
      "Owner approve_pair() authorized (f402-research, f402-vendor-vision); Manager allocated 0.10 USDC cap from unlocked, leaving 0.48 USDC reserve.";
    recommendedAction = "Advance to Stage 8 to execute backup settlement (0.10 USDC) and verify Artifact #2.";
  } else if (state.unlocked > 0n) {
    level = "UNLOCKED_RECOVERED";
    headline = `Primary revoked — ${formatStroopsToDecimal(state.unlocked)} USDC unlocked in vault reserve`;
    detail =
      "Unspent 0.58 USDC returned to unlocked reserve; Manager still cannot assign a backup pair until Owner executes approve_pair().";
    recommendedAction = "Advance to Stage 7 to test the #21 PairNotApproved gate and approve backup vendor failover.";
  } else if (unconfirmedPaymentCount > 0) {
    level = "DELIVERY_UNKNOWN";
    headline =
      verifiedArtifactCount > 0
        ? "Payment A (0.12) delivery unconfirmed; Payment B (0.10) delivered Artifact #1"
        : "Payment A (0.12) settled on the simulated ledger; delivery unconfirmed";
    detail =
      "Upstream delivery failure leaves 0.12 USDC as Paid · Delivery Unknown; Same-Invoice reconciliation returns #16 with 0.00 extra debit.";
    recommendedAction =
      session.currentStage < 4
        ? "Continue through Stage 4 (zero-debit #16 check) and Stage 5 (Owner revoke_pair)."
        : "Advance to Stage 5 for Owner to pause the stalled Primary pair.";
  }

  return Object.freeze({
    level,
    headline,
    detail,
    recommendedAction,
    fundedStroops: state.funded.toString(),
    spentStroops: state.spent.toString(),
    unlockedStroops: state.unlocked.toString(),
    spendableStroops: spendableStroops.toString(),
    cumulativeEligibleStroops: cumulativeEligibleStroops.toString(),
    maxSinglePaymentEligibleStroops: maxSinglePaymentEligibleStroops.toString(),
    pausedReservedStroops: pausedReservedStroops.toString(),
    projectedReclaimableStroops: projectedReclaimableStroops.toString(),
    refundedStroops: state.refunded.toString(),
    paidUnknownDeliveryStroops: paidUnknownDeliveryStroops.toString(),
    verifiedDeliveredSpendStroops: verifiedDeliveredSpendStroops.toString(),
    verifiedArtifactCount,
    unconfirmedPaymentCount,
    invariantOk: state.invariantOk,
  });
}

/**
 * Runs a non-mutating guardrail probe against the current Rescue session vault state.
 * Preserves contract rule precedence (#9 -> actor -> #4 -> #5 -> #10 -> #11 -> #13 -> #21 -> #6/#14/#15 -> #16).
 * @param {ReturnType<typeof runRescueToStage>} session
 * @param {"duplicate_invoice_a" | "paused_primary_pay" | "unapproved_backup_grant" | "manager_close_attempt"} probeId
 */
export function runRescueGuardrailProbe(session, probeId) {
  const state = session.vault;
  const lastObservedAt = (Array.isArray(session?.ledger) ? session.ledger : []).reduce((max, row) => {
    try {
      const ts = BigInt(row?.observedAt ?? 0);
      return ts > max ? ts : max;
    } catch {
      return max;
    }
  }, 0n);
  const baseNow = typeof state?.now === "bigint" ? state.now : 0n;
  const now = (baseNow > lastObservedAt ? baseNow : lastObservedAt) + 1n;

  let label = "";
  let op = null;
  let preconditionUnmet = null;
  let expectedRuleAtCurrentStage = "";

  if (probeId === "duplicate_invoice_a") {
    label = "Probe Payment A Same Invoice (Precedence-Accurate)";
    const primaryView = session.grants.find((g) => g.grantId === RESCUE_GRANTS.PRIMARY_RESEARCH.grantId);
    if (!state.paidInvoices.includes(RESCUE_INVOICES.PRIMARY_A)) {
      preconditionUnmet = "Stage 1 precondition: settle Invoice A at Stage 2+ before probing duplicate invoice (#16).";
      expectedRuleAtCurrentStage = preconditionUnmet;
    } else if (state.status === 2) {
      expectedRuleAtCurrentStage =
        "Stage 9 Closed Mission rule precedence: Contract #4 MissionNotActive triggers before #10 GrantRevoked and #16 InvoiceAlreadyPaid.";
    } else if (primaryView?.revoked) {
      expectedRuleAtCurrentStage =
        "Stages 6–8 Revoked Grant rule precedence: Contract #10 GrantRevoked triggers before #16 InvoiceAlreadyPaid.";
    } else if (primaryView && !primaryView.pairApproved) {
      expectedRuleAtCurrentStage =
        "Stage 5 Paused Pair rule precedence: Contract #21 PairNotApproved triggers before #16 InvoiceAlreadyPaid.";
    } else {
      expectedRuleAtCurrentStage =
        "Stages 2–4 Active Grant & Pair: Contract #16 InvoiceAlreadyPaid blocks duplicate 32-byte Invoice A with 0.00 debit.";
    }
    op = {
      opId: "probe_dup_invoice_a",
      action: "pay",
      actorAlias: RESCUE_ACTORS.primaryWorker.alias,
      sourceAccount: RESCUE_ACTORS.primaryWorker.address,
      grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
      invoiceId: RESCUE_INVOICES.PRIMARY_A,
      vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
      amountStroops: "1200000",
      timestamp: now,
    };
  } else if (probeId === "paused_primary_pay") {
    label = "Spend from Paused Primary Pair (0.05 USDC)";
    const primaryView = session.grants.find((g) => g.grantId === RESCUE_GRANTS.PRIMARY_RESEARCH.grantId);
    if (state.status === 2) {
      preconditionUnmet = "Mission is already CLOSED at Stage 9; jump to Stage 5 to probe #21 PairNotApproved while paused.";
    } else if (!primaryView || primaryView.revoked || primaryView.pairApproved) {
      preconditionUnmet = "Jump to Stage 5 (Primary pair paused, grant not yet permanently revoked) to probe #21 PairNotApproved.";
    }
    expectedRuleAtCurrentStage = preconditionUnmet ?? "Expected Contract #21 PairNotApproved while primary pair is paused.";
    op = {
      opId: "probe_paused_primary",
      action: "pay",
      actorAlias: RESCUE_ACTORS.primaryWorker.alias,
      sourceAccount: RESCUE_ACTORS.primaryWorker.address,
      grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
      invoiceId: RESCUE_INVOICES.PAUSED_PROBE,
      vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
      amountStroops: "500000",
      timestamp: now,
    };
  } else if (probeId === "unapproved_backup_grant") {
    label = "Manager Grants Unapproved Backup Pair (0.10 USDC)";
    const backupApproved = state.approvedPairs.some(
      (p) =>
        p.agent === RESCUE_GRANTS.BACKUP_RESCUE.agentAddress &&
        p.vendor === RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress,
    );
    if (state.status === 2) {
      preconditionUnmet = "Mission is CLOSED; jump to Stage 6 (post-revoke, pre-backup-approval) to probe #21 PairNotApproved.";
    } else if (backupApproved) {
      preconditionUnmet = "Backup pair is already Owner-approved at Stage 7+; jump to Stage 6 to test #21 PairNotApproved.";
    }
    expectedRuleAtCurrentStage = preconditionUnmet ?? "Expected Contract #21 PairNotApproved before Owner approve_pair().";
    op = {
      opId: "probe_unapproved_backup",
      action: "grant",
      actorAlias: RESCUE_ACTORS.manager.alias,
      sourceAccount: RESCUE_ACTORS.manager.address,
      grantId: RESCUE_GRANTS.BACKUP_RESCUE.grantId,
      agent: RESCUE_GRANTS.BACKUP_RESCUE.agentAddress,
      vendor: RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress,
      capStroops: RESCUE_GRANTS.BACKUP_RESCUE.capStroops.toString(),
      maxPerPaymentStroops: RESCUE_GRANTS.BACKUP_RESCUE.maxPerPaymentStroops.toString(),
      expiry: RESCUE_GRANTS.BACKUP_RESCUE.expiry.toString(),
      timestamp: now,
    };
  } else if (probeId === "manager_close_attempt") {
    label = "Manager Attempts Unauthorized close()";
    if (state.status === 2) {
      preconditionUnmet = "Mission is already CLOSED at Stage 9; jump to Stage 1–8 to probe Manager close() authorization rejection.";
    }
    expectedRuleAtCurrentStage = preconditionUnmet ?? "Expected LOCAL_WRONG_ACTOR (close() requires Owner key).";
    op = {
      opId: "probe_manager_close",
      action: "close",
      actorAlias: RESCUE_ACTORS.manager.alias,
      sourceAccount: RESCUE_ACTORS.manager.address,
      timestamp: now,
    };
  } else {
    throw new Error(`UNKNOWN_RESCUE_PROBE: ${String(probeId)}`);
  }

  if (preconditionUnmet) {
    return Object.freeze({
      probeId,
      label,
      executed: false,
      blocked: true,
      preconditionUnmet,
      expectedRuleAtCurrentStage,
      observedAt: String(now),
      errorKind: null,
      contractErrorCode: null,
      contractErrorName: null,
      localErrorCode: null,
      debitStroops: "0",
      message: preconditionUnmet,
    });
  }

  const res = evaluateOperation(state, op);
  return Object.freeze({
    probeId,
    label,
    executed: true,
    blocked: !res.ok,
    preconditionUnmet: null,
    expectedRuleAtCurrentStage,
    observedAt: String(now),
    errorKind: res.ok ? null : res.errorKind,
    contractErrorCode: res.ok ? null : res.contractError?.code ?? null,
    contractErrorName: res.ok ? null : res.contractError?.name ?? null,
    localErrorCode: res.ok ? null : res.localErrorCode ?? null,
    debitStroops: res.state.spent > state.spent ? (res.state.spent - state.spent).toString() : "0",
    message: res.message,
  });
}

/**
 * Returns honest comparison between MissionVault v2, a strong idempotent app baseline,
 * and a clearly flagged hypothetical naive retry counterfactual.
 */
export function computeRescueBaselineComparison() {
  return Object.freeze({
    comparisonNote:
      "Honest comparison: a properly implemented idempotent baseline already prevents double-charging Invoice A (0.32 USDC spend, 0.00 spend delta vs MissionVault v2). MissionVault v2 differentiates through on-chain containment (revoke_pair pause & revoke unlock), Owner-gated backup failover (#21), and trustless Owner close() custody.",
    missionVaultV2: Object.freeze({
      id: "missionvault_v2",
      label: "Float402 MissionVault v2 (Local Simulation)",
      fundedStroops: "10000000",
      spentStroops: "3200000",
      refundedStroops: "6800000",
      deltaSpendVsMissionVaultStroops: "0",
      verifiedArtifacts: 2,
      unknownDeliveryPayments: 1,
      onChainContainment: "Owner revoke_pair() pause + revoke() unlock + pair allowlist (#21) + Owner close()",
      hypotheticalCounterfactual: false,
    }),
    strongIdempotentBaseline: Object.freeze({
      id: "strong_idempotent_baseline",
      label: "Strong Idempotent App Baseline (Off-Chain Keyed)",
      fundedStroops: "10000000",
      spentStroops: "3200000",
      refundedStroops: "6800000",
      deltaSpendVsMissionVaultStroops: "0",
      verifiedArtifacts: 2,
      unknownDeliveryPayments: 1,
      onChainContainment: "Off-chain server enforcement only; shared wallet keys remain exposed if agent process leaks",
      hypotheticalCounterfactual: false,
    }),
    hypotheticalNaiveRetry: Object.freeze({
      id: "hypothetical_naive_retry",
      label: "Hypothetical Naive Retry Baseline (New Invoice on Timeout)",
      fundedStroops: "10000000",
      spentStroops: "4400000",
      refundedStroops: "5600000",
      deltaSpendVsMissionVaultStroops: "1200000",
      verifiedArtifacts: 2,
      unknownDeliveryPayments: 2,
      onChainContainment: "HYPOTHETICAL COUNTERFACTUAL ONLY — illustrates +0.12 USDC duplicate loss only if a client violates idempotency by minting a fresh invoice on drop",
      hypotheticalCounterfactual: true,
    }),
  });
}

/**
 * Generates validateMissionManifest-compliant phased manifests for planning an isolated Testnet instance
 * without touching the frozen historical v2 contract or the 0.30/0.70 CFO receipt.
 */
export function buildIsolatedTestnetRescuePlan() {
  const t0 = RESCUE_TIMESTAMPS.BASE;
  const contractId = RESCUE_CONTRACTS.PLANNED_ISOLATED_CONTRACT_ID;

  const phase1AllocationManifest = Object.freeze({
    schemaVersion: "1.0",
    networkPassphrase: RESCUE_CONTRACTS.NETWORK_PASSPHRASE,
    contractId,
    assetContractId: RESCUE_CONTRACTS.USDC_ASSET_CONTRACT_ID,
    actors: {
      owner: { alias: RESCUE_ACTORS.owner.alias, address: RESCUE_ACTORS.owner.address },
      manager: { alias: RESCUE_ACTORS.manager.alias, address: RESCUE_ACTORS.manager.address },
      workers: [
        {
          alias: RESCUE_GRANTS.PRIMARY_RESEARCH.agentAlias,
          address: RESCUE_GRANTS.PRIMARY_RESEARCH.agentAddress,
          grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
          vendorAlias: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAlias,
          vendorAddress: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
          capStroops: RESCUE_GRANTS.PRIMARY_RESEARCH.capStroops.toString(),
          maxPerPaymentStroops: RESCUE_GRANTS.PRIMARY_RESEARCH.maxPerPaymentStroops.toString(),
          expiry: RESCUE_GRANTS.PRIMARY_RESEARCH.expiry.toString(),
        },
        {
          alias: RESCUE_GRANTS.SECONDARY_VISION.agentAlias,
          address: RESCUE_GRANTS.SECONDARY_VISION.agentAddress,
          grantId: RESCUE_GRANTS.SECONDARY_VISION.grantId,
          vendorAlias: RESCUE_GRANTS.SECONDARY_VISION.vendorAlias,
          vendorAddress: RESCUE_GRANTS.SECONDARY_VISION.vendorAddress,
          capStroops: RESCUE_GRANTS.SECONDARY_VISION.capStroops.toString(),
          maxPerPaymentStroops: RESCUE_GRANTS.SECONDARY_VISION.maxPerPaymentStroops.toString(),
          expiry: RESCUE_GRANTS.SECONDARY_VISION.expiry.toString(),
        },
      ],
    },
    budgetStroops: "10000000",
    missionExpiry: RESCUE_TIMESTAMPS.MISSION_EXPIRY.toString(),
    initialTimestamp: t0.toString(),
    evaluationTimestamp: (t0 + 320n).toString(),
    operations: [
      {
        opId: "r9_approve_primary",
        action: "approve_pair",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        agent: RESCUE_GRANTS.PRIMARY_RESEARCH.agentAddress,
        vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
        timestamp: (t0 + 10n).toString(),
      },
      {
        opId: "r9_approve_secondary",
        action: "approve_pair",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        agent: RESCUE_GRANTS.SECONDARY_VISION.agentAddress,
        vendor: RESCUE_GRANTS.SECONDARY_VISION.vendorAddress,
        timestamp: (t0 + 20n).toString(),
      },
      {
        opId: "r9_fund_1_00",
        action: "fund",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        amountStroops: "10000000",
        timestamp: (t0 + 30n).toString(),
      },
      {
        opId: "r9_grant_primary",
        action: "grant",
        actorAlias: RESCUE_ACTORS.manager.alias,
        sourceAccount: RESCUE_ACTORS.manager.address,
        grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
        agent: RESCUE_GRANTS.PRIMARY_RESEARCH.agentAddress,
        vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
        capStroops: RESCUE_GRANTS.PRIMARY_RESEARCH.capStroops.toString(),
        maxPerPaymentStroops: RESCUE_GRANTS.PRIMARY_RESEARCH.maxPerPaymentStroops.toString(),
        expiry: RESCUE_GRANTS.PRIMARY_RESEARCH.expiry.toString(),
        timestamp: (t0 + 40n).toString(),
      },
      {
        opId: "r9_grant_secondary",
        action: "grant",
        actorAlias: RESCUE_ACTORS.manager.alias,
        sourceAccount: RESCUE_ACTORS.manager.address,
        grantId: RESCUE_GRANTS.SECONDARY_VISION.grantId,
        agent: RESCUE_GRANTS.SECONDARY_VISION.agentAddress,
        vendor: RESCUE_GRANTS.SECONDARY_VISION.vendorAddress,
        capStroops: RESCUE_GRANTS.SECONDARY_VISION.capStroops.toString(),
        maxPerPaymentStroops: RESCUE_GRANTS.SECONDARY_VISION.maxPerPaymentStroops.toString(),
        expiry: RESCUE_GRANTS.SECONDARY_VISION.expiry.toString(),
        timestamp: (t0 + 50n).toString(),
      },
      {
        opId: "r9_pay_a_primary",
        action: "pay",
        actorAlias: RESCUE_ACTORS.primaryWorker.alias,
        sourceAccount: RESCUE_ACTORS.primaryWorker.address,
        grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
        invoiceId: RESCUE_INVOICES.PRIMARY_A,
        vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
        amountStroops: "1200000",
        timestamp: (t0 + 100n).toString(),
      },
      {
        opId: "r9_pay_b_secondary",
        action: "pay",
        actorAlias: RESCUE_ACTORS.secondaryWorker.alias,
        sourceAccount: RESCUE_ACTORS.secondaryWorker.address,
        grantId: RESCUE_GRANTS.SECONDARY_VISION.grantId,
        invoiceId: RESCUE_INVOICES.SECONDARY_B,
        vendor: RESCUE_GRANTS.SECONDARY_VISION.vendorAddress,
        amountStroops: "1000000",
        timestamp: (t0 + 150n).toString(),
      },
      {
        opId: "r9_pause_primary_pair",
        action: "revoke_pair",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        agent: RESCUE_GRANTS.PRIMARY_RESEARCH.agentAddress,
        vendor: RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
        timestamp: (t0 + 250n).toString(),
      },
      {
        opId: "r9_revoke_primary_grant",
        action: "revoke",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        grantId: RESCUE_GRANTS.PRIMARY_RESEARCH.grantId,
        timestamp: (t0 + 300n).toString(),
      },
    ],
  });

  const phase2FailoverManifest = Object.freeze({
    schemaVersion: "1.0",
    networkPassphrase: RESCUE_CONTRACTS.NETWORK_PASSPHRASE,
    contractId,
    assetContractId: RESCUE_CONTRACTS.USDC_ASSET_CONTRACT_ID,
    actors: {
      owner: { alias: RESCUE_ACTORS.owner.alias, address: RESCUE_ACTORS.owner.address },
      manager: { alias: RESCUE_ACTORS.manager.alias, address: RESCUE_ACTORS.manager.address },
      workers: [
        {
          alias: RESCUE_GRANTS.BACKUP_RESCUE.agentAlias,
          address: RESCUE_GRANTS.BACKUP_RESCUE.agentAddress,
          grantId: RESCUE_GRANTS.BACKUP_RESCUE.grantId,
          vendorAlias: RESCUE_GRANTS.BACKUP_RESCUE.vendorAlias,
          vendorAddress: RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress,
          capStroops: RESCUE_GRANTS.BACKUP_RESCUE.capStroops.toString(),
          maxPerPaymentStroops: RESCUE_GRANTS.BACKUP_RESCUE.maxPerPaymentStroops.toString(),
          expiry: RESCUE_GRANTS.BACKUP_RESCUE.expiry.toString(),
        },
      ],
    },
    budgetStroops: "10000000",
    missionExpiry: RESCUE_TIMESTAMPS.MISSION_EXPIRY.toString(),
    initialTimestamp: (t0 + 320n).toString(),
    evaluationTimestamp: (t0 + 520n).toString(),
    operations: [
      {
        opId: "r9_approve_backup_pair",
        action: "approve_pair",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        agent: RESCUE_GRANTS.BACKUP_RESCUE.agentAddress,
        vendor: RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress,
        timestamp: (t0 + 350n).toString(),
      },
      {
        opId: "r9_grant_backup_rescue",
        action: "grant",
        actorAlias: RESCUE_ACTORS.manager.alias,
        sourceAccount: RESCUE_ACTORS.manager.address,
        grantId: RESCUE_GRANTS.BACKUP_RESCUE.grantId,
        agent: RESCUE_GRANTS.BACKUP_RESCUE.agentAddress,
        vendor: RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress,
        capStroops: RESCUE_GRANTS.BACKUP_RESCUE.capStroops.toString(),
        maxPerPaymentStroops: RESCUE_GRANTS.BACKUP_RESCUE.maxPerPaymentStroops.toString(),
        expiry: RESCUE_GRANTS.BACKUP_RESCUE.expiry.toString(),
        timestamp: (t0 + 360n).toString(),
      },
      {
        opId: "r9_pay_backup_c",
        action: "pay",
        actorAlias: RESCUE_ACTORS.primaryWorker.alias,
        sourceAccount: RESCUE_ACTORS.primaryWorker.address,
        grantId: RESCUE_GRANTS.BACKUP_RESCUE.grantId,
        invoiceId: RESCUE_INVOICES.BACKUP_C,
        vendor: RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress,
        amountStroops: "1000000",
        timestamp: (t0 + 400n).toString(),
      },
      {
        opId: "r9_owner_close",
        action: "close",
        actorAlias: RESCUE_ACTORS.owner.alias,
        sourceAccount: RESCUE_ACTORS.owner.address,
        timestamp: (t0 + 500n).toString(),
      },
    ],
  });

  return Object.freeze({
    planScope: "offline_template_planning_only",
    contractIdIsExampleTemplateOnly: true,
    deployedOnChain: false,
    grantsLiveExecutionAuthority: false,
    phase2StandaloneExpectsOkFalse: true,
    requiresFreshContractDeploy: true,
    contractUpgradeNeeded: false,
    reusesClosedHistoricalV2Contract: false,
    preservesHistorical3070CfoReceipt: true,
    requiresExplicitOwnerApproval: true,
    mainnetAllowed: false,
    historicalV2ContractId: RESCUE_CONTRACTS.HISTORICAL_V2_CONTRACT_ID,
    plannedContractId: contractId,
    frozenWasmSha256: RESCUE_CONTRACTS.FROZEN_WASM_SHA256,
    assetContractId: RESCUE_CONTRACTS.USDC_ASSET_CONTRACT_ID,
    stage6KeystoneRequirements: Object.freeze({
      fundedStroops: "10000000",
      spentStroops: "2200000",
      unlockedStroops: "5800000",
      activeAllocatedStroops: "2000000",
      refundedStroops: "0",
      primaryRevokedAndPairDisabled: true,
      secondaryActiveRemainingStroops: "2000000",
      requiredPaidInvoices: Object.freeze([RESCUE_INVOICES.PRIMARY_A, RESCUE_INVOICES.SECONDARY_B]),
    }),
    executionPrerequisite:
      "Offline template only: running Phase 2 standalone against a fresh/unfunded or funded-only vault returns ok: false. Execute Phase 1 through Stage 6 first, verify the exact Stage 6 keystone (0.22 spent / 0.58 unlocked / 0.20 remaining, primary revoked + pair disabled, Invoices A & B paid), then run Phase 2.",
    phase1AllocationManifest,
    phase2FailoverManifest,
  });
}

export const SANDBOX_STATE_INVOICE_LIMITATION =
  "SandboxState.paidInvoices proves paid 32-byte invoice ID membership only and cannot cryptographically rule out swapped A/B history; any future live Testnet Phase 2 run must verify real A and B transactions (txHash, source, vendor, grant, amount, asset) and current atomic chain state separately via read-only RPC. Generic standalone Phase 2 CLI validates C only. This offline planning helper grants zero signing authority.";

/**
 * Validates that a SandboxState satisfies the exact coherent Stage 6 identity, grants, expiries,
 * pairs, and paid-invoice IDs before running Phase 2 failover. Fail-closed on malformed inputs.
 * @param {import("../sandbox/policy-engine.d.ts").SandboxState} state
 */
export function validateStage6KeystoneForPhase2(state) {
  const reasons = [];
  if (!state || typeof state !== "object") {
    return Object.freeze({
      ok: false,
      errorCode: "RESCUE_STAGE6_KEYSTONE_UNMET",
      reasons: Object.freeze(["Stage 6 SandboxState is missing or malformed."]),
      sandboxStateInvoiceLimitation: SANDBOX_STATE_INVOICE_LIMITATION,
    });
  }

  if (state.networkPassphrase !== RESCUE_CONTRACTS.NETWORK_PASSPHRASE) {
    reasons.push("networkPassphrase mismatch for isolated Stage 6 keystone.");
  }
  if (state.contractId !== RESCUE_CONTRACTS.PLANNED_ISOLATED_CONTRACT_ID) {
    reasons.push("contractId mismatch for isolated Stage 6 keystone.");
  }
  if (state.assetContractId !== RESCUE_CONTRACTS.USDC_ASSET_CONTRACT_ID) {
    reasons.push("assetContractId mismatch for isolated Stage 6 keystone.");
  }
  if (state.owner !== RESCUE_ACTORS.owner.address) {
    reasons.push("owner address mismatch for isolated Stage 6 keystone.");
  }
  if (state.manager !== RESCUE_ACTORS.manager.address) {
    reasons.push("manager address mismatch for isolated Stage 6 keystone.");
  }
  if (state.missionExpiry !== RESCUE_TIMESTAMPS.MISSION_EXPIRY) {
    reasons.push("missionExpiry mismatch for isolated Stage 6 keystone.");
  }
  if (
    typeof state.now !== "bigint" ||
    state.now < RESCUE_TIMESTAMPS.BASE + 300n ||
    state.now >= RESCUE_TIMESTAMPS.GRANT_EXPIRY
  ) {
    reasons.push("Stage 6 clock timestamp out of valid coherent window.");
  }

  if (state.invariantOk !== true) reasons.push("Vault invariantOk must be true.");
  if (state.status !== 1) reasons.push(`Vault status must be Active (1), got ${String(state.status)}.`);
  if (state.funded !== 10_000_000n) reasons.push(`Expected funded=10000000 stroops, got ${String(state.funded)}.`);
  if (state.spent !== 2_200_000n) reasons.push(`Expected spent=2200000 stroops (Stage 6 keystone), got ${String(state.spent)}.`);
  if (state.unlocked !== 5_800_000n) reasons.push(`Expected unlocked=5800000 stroops, got ${String(state.unlocked)}.`);
  if (state.activeAllocated !== 2_000_000n) reasons.push(`Expected activeAllocated=2000000 stroops, got ${String(state.activeAllocated)}.`);
  if (state.refunded !== 0n) reasons.push(`Expected refunded=0 stroops prior to Stage 9 close, got ${String(state.refunded)}.`);

  const grants = Array.isArray(state.grants) ? state.grants : null;
  const approvedPairs = Array.isArray(state.approvedPairs) ? state.approvedPairs : null;
  const paidInvoices = Array.isArray(state.paidInvoices) ? state.paidInvoices : null;

  if (!grants || !approvedPairs || !paidInvoices) {
    reasons.push("Malformed grants, approvedPairs, or paidInvoices array on SandboxState.");
  } else {
    if (state.grantCount !== 2 || grants.length !== 2) {
      reasons.push(`Expected exactly 2 grants (grantCount=2) at Stage 6, got ${String(grants.length)}.`);
    }
    if (approvedPairs.length !== 1) {
      reasons.push(`Expected exactly 1 approved pair (Secondary) at Stage 6, got ${String(approvedPairs.length)}.`);
    }

    const primary = grants.find((g) => g && g.grantId === RESCUE_GRANTS.PRIMARY_RESEARCH.grantId);
    if (
      !primary ||
      primary.agent !== RESCUE_GRANTS.PRIMARY_RESEARCH.agentAddress ||
      primary.vendor !== RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress ||
      primary.cap !== RESCUE_GRANTS.PRIMARY_RESEARCH.capStroops ||
      primary.maxPerPayment !== RESCUE_GRANTS.PRIMARY_RESEARCH.maxPerPaymentStroops ||
      primary.expiry !== RESCUE_GRANTS.PRIMARY_RESEARCH.expiry ||
      primary.revoked !== true ||
      primary.spent !== 1_200_000n
    ) {
      reasons.push("primary_research grant parameters or revoked 0.12 spent state do not match Stage 6.");
    }
    const primaryPairEnabled = approvedPairs.some(
      (p) =>
        p &&
        p.agent === RESCUE_GRANTS.PRIMARY_RESEARCH.agentAddress &&
        p.vendor === RESCUE_GRANTS.PRIMARY_RESEARCH.vendorAddress,
    );
    if (primaryPairEnabled) {
      reasons.push("Primary (research, vendor_research) pair must be disabled (revoke_pair) before Phase 2.");
    }

    const secondary = grants.find((g) => g && g.grantId === RESCUE_GRANTS.SECONDARY_VISION.grantId);
    const secondaryRem = secondary && typeof secondary.cap === "bigint" && typeof secondary.spent === "bigint"
      ? secondary.cap - secondary.spent
      : -1n;
    if (
      !secondary ||
      secondary.agent !== RESCUE_GRANTS.SECONDARY_VISION.agentAddress ||
      secondary.vendor !== RESCUE_GRANTS.SECONDARY_VISION.vendorAddress ||
      secondary.cap !== RESCUE_GRANTS.SECONDARY_VISION.capStroops ||
      secondary.maxPerPayment !== RESCUE_GRANTS.SECONDARY_VISION.maxPerPaymentStroops ||
      secondary.expiry !== RESCUE_GRANTS.SECONDARY_VISION.expiry ||
      secondary.revoked !== false ||
      secondary.spent !== 1_000_000n ||
      secondaryRem !== 2_000_000n
    ) {
      reasons.push("secondary_vision grant parameters or active 0.20 remaining state do not match Stage 6.");
    }
    const secondaryPairEnabled = approvedPairs.some(
      (p) =>
        p &&
        p.agent === RESCUE_GRANTS.SECONDARY_VISION.agentAddress &&
        p.vendor === RESCUE_GRANTS.SECONDARY_VISION.vendorAddress,
    );
    if (!secondaryPairEnabled) {
      reasons.push("Secondary (vision, vendor_vision) pair must remain approved before Phase 2.");
    }

    if (
      paidInvoices.length !== 2 ||
      !paidInvoices.includes(RESCUE_INVOICES.PRIMARY_A) ||
      !paidInvoices.includes(RESCUE_INVOICES.SECONDARY_B)
    ) {
      reasons.push("paidInvoices must contain exact length 2 with Invoice A (0.12) and Invoice B (0.10) only.");
    }
    if (grants.some((g) => g && g.grantId === RESCUE_GRANTS.BACKUP_RESCUE.grantId)) {
      reasons.push("backup_rescue grant already exists on initialState.");
    }
  }

  return Object.freeze({
    ok: reasons.length === 0,
    errorCode: reasons.length === 0 ? null : "RESCUE_STAGE6_KEYSTONE_UNMET",
    reasons: Object.freeze(reasons),
    sandboxStateInvoiceLimitation: SANDBOX_STATE_INVOICE_LIMITATION,
  });
}

function validateCanonicalPhase2ManifestShape(manifest) {
  const mismatches = [];
  if (manifest.contractId !== RESCUE_CONTRACTS.PLANNED_ISOLATED_CONTRACT_ID) {
    mismatches.push("Phase 2 manifest contractId must match canonical planned isolated contract ID.");
  }
  if (manifest.assetContractId !== RESCUE_CONTRACTS.USDC_ASSET_CONTRACT_ID) {
    mismatches.push("Phase 2 manifest assetContractId must match Testnet USDC SAC.");
  }
  if (manifest.actors.owner.address !== RESCUE_ACTORS.owner.address) {
    mismatches.push("Phase 2 manifest owner mismatch.");
  }
  if (manifest.actors.manager.address !== RESCUE_ACTORS.manager.address) {
    mismatches.push("Phase 2 manifest manager mismatch.");
  }
  if (manifest.budgetStroops !== 10_000_000n || manifest.missionExpiry !== RESCUE_TIMESTAMPS.MISSION_EXPIRY) {
    mismatches.push("Phase 2 manifest budgetStroops (1.00 USDC) or missionExpiry mismatch.");
  }

  const ops = manifest.operations;
  if (ops.length !== 4) {
    mismatches.push(`Canonical Phase 2 requires exact 4 operations (approve_pair, grant, pay, close), got ${ops.length}.`);
    return mismatches;
  }

  const [op0, op1, op2, op3] = ops;
  if (
    op0.action !== "approve_pair" ||
    op0.sourceAccount !== RESCUE_ACTORS.owner.address ||
    op0.agent !== RESCUE_GRANTS.BACKUP_RESCUE.agentAddress ||
    op0.vendor !== RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress
  ) {
    mismatches.push("op[0] must be Owner approve_pair(f402-research, f402-vendor-vision).");
  }
  if (
    op1.action !== "grant" ||
    op1.sourceAccount !== RESCUE_ACTORS.manager.address ||
    op1.grantId !== RESCUE_GRANTS.BACKUP_RESCUE.grantId ||
    op1.agent !== RESCUE_GRANTS.BACKUP_RESCUE.agentAddress ||
    op1.vendor !== RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress ||
    op1.capStroops !== RESCUE_GRANTS.BACKUP_RESCUE.capStroops ||
    op1.maxPerPaymentStroops !== RESCUE_GRANTS.BACKUP_RESCUE.maxPerPaymentStroops ||
    op1.expiry !== RESCUE_GRANTS.BACKUP_RESCUE.expiry
  ) {
    mismatches.push("op[1] must be Manager grant(backup_rescue, cap=0.10, maxPerTx=0.10).");
  }
  if (
    op2.action !== "pay" ||
    op2.sourceAccount !== RESCUE_ACTORS.primaryWorker.address ||
    op2.grantId !== RESCUE_GRANTS.BACKUP_RESCUE.grantId ||
    op2.invoiceId !== RESCUE_INVOICES.BACKUP_C ||
    op2.vendor !== RESCUE_GRANTS.BACKUP_RESCUE.vendorAddress ||
    op2.amountStroops !== 1_000_000n
  ) {
    mismatches.push("op[2] must be f402-research pay(backup_rescue, BACKUP_C, f402-vendor-vision, 0.10 USDC).");
  }
  if (op3.action !== "close" || op3.sourceAccount !== RESCUE_ACTORS.owner.address) {
    mismatches.push("op[3] must be Owner close() returning 0.68 USDC.");
  }
  return mismatches;
}

/**
 * Simulates canonical Phase 2 failover offline ONLY when both the manifest matches canonical R9 Phase 2
 * AND the initial state satisfies the exact Stage 6 keystone, enforcing 0.32 spent / 0.68 refunded / C paid.
 * Planning helper only; grants zero signing or live execution authority.
 */
export function simulateIsolatedPhase2Failover(phase2Manifest, initialState) {
  const fail = (errorCode, reasons, sim = null) =>
    Object.freeze({
      ok: false,
      ready: false,
      planHelperOnly: true,
      grantsSigningAuthority: false,
      errorCode,
      reasons: Object.freeze(reasons),
      finalSpentStroops: null,
      finalRefundedStroops: null,
      backupInvoicePaid: false,
      backupGrantRemainingStroops: null,
      sandboxStateInvoiceLimitation: SANDBOX_STATE_INVOICE_LIMITATION,
      simulation: sim,
    });

  const validation = validateMissionManifest(phase2Manifest);
  if (!validation.ok) {
    return fail(validation.localErrorCode, [validation.message]);
  }

  const canonicalMismatches = validateCanonicalPhase2ManifestShape(validation.manifest);
  if (canonicalMismatches.length > 0) {
    return fail("RESCUE_PHASE2_CANONICAL_MISMATCH", canonicalMismatches);
  }

  const keystone = validateStage6KeystoneForPhase2(initialState);
  if (!keystone.ok) {
    return fail(keystone.errorCode ?? "RESCUE_STAGE6_KEYSTONE_UNMET", [...keystone.reasons]);
  }

  const sim = simulateMissionPlan(phase2Manifest, { initialState });
  if (!sim.ok || !sim.finalState) {
    return fail(
      sim.localErrorCode ?? `CONTRACT_${sim.contractError?.code ?? "ERR"}`,
      [sim.message],
      sim,
    );
  }

  const f = sim.finalState;
  const backupGrant = f.grants.find((g) => g.grantId === RESCUE_GRANTS.BACKUP_RESCUE.grantId);
  const backupRemaining = backupGrant ? backupGrant.cap - backupGrant.spent : -1n;
  const backupInvoicePaid = f.paidInvoices.includes(RESCUE_INVOICES.BACKUP_C);

  if (
    !f.invariantOk ||
    f.status !== 2 ||
    f.spent !== 3_200_000n ||
    f.refunded !== 6_800_000n ||
    f.unlocked !== 0n ||
    f.activeAllocated !== 0n ||
    !backupInvoicePaid ||
    !backupGrant ||
    backupGrant.spent !== 1_000_000n ||
    backupRemaining !== 0n
  ) {
    return fail(
      "RESCUE_PHASE2_POSTCONDITION_MISMATCH",
      ["Simulated Phase 2 final state did not match expected 0.32 spent / 0.68 refunded / BACKUP_C settled / 0 remaining."],
      sim,
    );
  }

  return Object.freeze({
    ok: true,
    ready: true,
    planHelperOnly: true,
    grantsSigningAuthority: false,
    errorCode: null,
    reasons: Object.freeze([]),
    finalSpentStroops: f.spent.toString(),
    finalRefundedStroops: f.refunded.toString(),
    backupInvoicePaid: true,
    backupGrantRemainingStroops: backupRemaining.toString(),
    sandboxStateInvoiceLimitation: SANDBOX_STATE_INVOICE_LIMITATION,
    simulation: sim,
  });
}

function bigintReplacer(_key, value) {
  return typeof value === "bigint" ? value.toString() : value;
}

/**
 * Fail-closed JSON serializer for R9 Rescue audit report; strips nothing silently and blocks any secret pattern.
 */
export function serializeRescueReportJson(session) {
  if (!session?.vault?.invariantOk) {
    throw new Error("RESCUE_EXPORT_BLOCKED: Vault invariant check is false or missing.");
  }
  if (typeof session.notes === "string" && (SECRET_RE.test(session.notes) || SYNTHETIC_SECRET_RE.test(session.notes))) {
    throw new Error("SECRET_LEAK_BLOCKED: Refusing to serialize secret-shaped material.");
  }

  const radar = computeRiskRadar(session);
  const baselines = computeRescueBaselineComparison();
  const plan = buildIsolatedTestnetRescuePlan();
  const payC = session.deliverables?.find((d) => d.id === "pay_c") ?? null;

  const payload = {
    scenario: RESCUE_SCENARIO_ID,
    executionMode: RESCUE_EXECUTION_MODE,
    historicalCfoReceiptModified: false,
    mainnetAllowed: false,
    currentStage: session.currentStage,
    totalStages: session.totalStages,
    stageTitle: session.stageMeta.title,
    failoverSemantics: RESCUE_FAILOVER_SEMANTICS,
    paymentStats: session.paymentStats,
    artifactEvidenceDistinction: {
      localGeneratedTemplateSvg: true,
      templateHashAndBytesOnly: true,
      externalVendorDeliveryProof: false,
      onChainReceiptProof: false,
    },
    riskRadar: radar,
    accounting: {
      fundedStroops: session.vault.funded.toString(),
      spentStroops: session.vault.spent.toString(),
      unlockedStroops: session.vault.unlocked.toString(),
      activeAllocatedStroops: session.vault.activeAllocated.toString(),
      pausedReservedStroops: radar.pausedReservedStroops,
      projectedReclaimableStroops: radar.projectedReclaimableStroops,
      spendableActiveStroops: radar.spendableStroops,
      refundedStroops: session.vault.refunded.toString(),
      invariantOk: session.vault.invariantOk,
    },
    stage9CloseSummary:
      session.vault.status === 2
        ? {
            realizedByOwnerClose: true,
            actualSpentStroops: session.vault.spent.toString(),
            actualRefundedStroops: session.vault.refunded.toString(),
            backupArtifactId: payC?.artifact?.artifactId ?? null,
            backupArtifactSha256Hex: payC?.artifact?.sha256Hex ?? null,
            backupArtifactSha256Unchanged: true,
          }
        : null,
    grants: session.grants.map((g) => ({
      grantId: g.grantId,
      agent: g.agent,
      vendor: g.vendor,
      capStroops: g.cap.toString(),
      spentStroops: g.spent.toString(),
      remainingStroops: g.remaining.toString(),
      maxPerPaymentStroops: g.maxPerPayment.toString(),
      computedStatus: g.computedStatus,
      revoked: g.revoked,
      pairApproved: g.pairApproved,
    })),
    deliverables: {
      settledPaymentCount: session.paymentStats.settledPaymentCount,
      attemptedPaymentCount: session.paymentStats.attemptedPaymentCount,
      totalPaymentsInDeliverables: session.deliverables.length,
      verifiedArtifactCount: radar.verifiedArtifactCount,
      unconfirmedPaymentCount: radar.unconfirmedPaymentCount,
      items: session.deliverables.map((d) => ({
        id: d.id,
        stage: d.stage,
        grantId: d.grantId,
        invoiceId: d.invoiceId,
        amountStroops: d.amountStroops,
        deliveryStatus: d.deliveryStatus,
        fundsClassification: d.fundsClassification,
        artifactId: d.artifact?.artifactId ?? null,
        artifactScope: d.artifact?.artifactScope ?? null,
        artifactSha256Hex: d.artifact?.sha256Hex ?? null,
        artifactByteLength: d.artifact?.byteLength ?? null,
      })),
    },
    ledger: session.ledger,
    baselineComparison: baselines,
    isolatedTestnetPlanMeta: {
      planScope: plan.planScope,
      contractIdIsExampleTemplateOnly: plan.contractIdIsExampleTemplateOnly,
      deployedOnChain: plan.deployedOnChain,
      grantsLiveExecutionAuthority: plan.grantsLiveExecutionAuthority,
      phase2StandaloneExpectsOkFalse: plan.phase2StandaloneExpectsOkFalse,
      requiresFreshContractDeploy: plan.requiresFreshContractDeploy,
      reusesClosedHistoricalV2Contract: plan.reusesClosedHistoricalV2Contract,
      preservesHistorical3070CfoReceipt: plan.preservesHistorical3070CfoReceipt,
      requiresExplicitOwnerApproval: plan.requiresExplicitOwnerApproval,
      plannedContractId: plan.plannedContractId,
      frozenWasmSha256: plan.frozenWasmSha256,
    },
  };

  const raw = JSON.stringify(payload, bigintReplacer, 2);
  if (SECRET_RE.test(raw) || SYNTHETIC_SECRET_RE.test(raw)) {
    throw new Error("SECRET_LEAK_BLOCKED: Refusing to serialize secret-shaped material.");
  }
  return raw;
}
