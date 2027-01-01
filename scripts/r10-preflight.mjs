import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  Networks,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import {
  validateMissionManifest,
  simulateMissionPlan,
} from "../web/src/lib/sandbox/policy-engine.mjs";
import {
  buildIsolatedTestnetRescuePlan,
  RESCUE_ACTORS,
  RESCUE_CONTRACTS,
  RESCUE_INVOICES,
  runRescueToStage,
  simulateIsolatedPhase2Failover,
  validateStage6KeystoneForPhase2,
} from "../web/src/lib/rescue/mission-rescue.mjs";
import { inspectContractState } from "../sdk/rpc-planner.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const ACTORS_CONFIG_PATH = path.join(ROOT, "config", "testnet-actors.json");
const OPERATION_MANIFEST_PATH = path.join(ROOT, "scripts", "r10-operation-manifest.json");
const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const EXPECTED_PASSPHRASE = Networks.TESTNET;
const EXPECTED_USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const EXPECTED_USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const FROZEN_WASM_HASH = "d4470ebb32182b5ec6bdd9a40335a2ca906c6ad3fe2788694c625178dec8269f";
const FROZEN_WASM_BYTES = 19235;
const HISTORICAL_CLOSED_CONTRACT_ID = "CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ";

export const CANONICAL_R10_ACTORS = Object.freeze({
  owner: {
    alias: "f402-owner",
    address: "GD6G27ZPTX2PHLSZ5KY7GKYZFNONGQMSRDT5QEDJGN43BCYDNKMHLO5I",
    role: "Owner",
  },
  manager: {
    alias: "f402-manager",
    address: "GDBRVEOL4L3ORKNEBJMUKQE3ZCLG4QVLF672UQX3U26PYESMXSMWVPGO",
    role: "Manager",
  },
  research: {
    alias: "f402-research",
    address: "GBPEYTGBSZRZ5I5KZQZDR3DTU3TOLVOROU6R72L6PI664LMI7R4RTFGW",
    role: "WorkerResearch",
  },
  vision: {
    alias: "f402-vision",
    address: "GCONQXSRTF2IJ5SUIKDVJQWHSKPLRX7FOXUKA25OLYCOPNKKUKGBVSXE",
    role: "WorkerVision",
  },
  vendor_research: {
    alias: "f402-vendor-research",
    address: "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
    role: "VendorResearch",
  },
  vendor_vision: {
    alias: "f402-vendor-vision",
    address: "GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL",
    role: "VendorVision",
  },
});

export const CANONICAL_R10_OPERATIONS = Object.freeze([
  {
    seq: 1,
    stepId: "01_deploy_isolated_vault",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "deploy_and_init",
    targetContractPolicy: "must_be_new_isolated_not_historical",
    wasmHash: FROZEN_WASM_HASH,
    ownerAddress: CANONICAL_R10_ACTORS.owner.address,
    managerAddress: CANONICAL_R10_ACTORS.manager.address,
    assetContractId: EXPECTED_USDC_SAC,
    signerAlias: "f402-owner",
    expectedSignerAddress: CANONICAL_R10_ACTORS.owner.address,
    expectedRole: "Owner",
    amountStroops: "0",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 2,
    stepId: "02_approve_primary_pair",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "approve_pair",
    agentAddress: CANONICAL_R10_ACTORS.research.address,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_research.address,
    signerAlias: "f402-owner",
    expectedSignerAddress: CANONICAL_R10_ACTORS.owner.address,
    expectedRole: "Owner",
    amountStroops: "0",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 3,
    stepId: "03_approve_secondary_pair",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "approve_pair",
    agentAddress: CANONICAL_R10_ACTORS.vision.address,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_vision.address,
    signerAlias: "f402-owner",
    expectedSignerAddress: CANONICAL_R10_ACTORS.owner.address,
    expectedRole: "Owner",
    amountStroops: "0",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 4,
    stepId: "04_fund_vault_1_00_usdc",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "fund",
    signerAlias: "f402-owner",
    expectedSignerAddress: CANONICAL_R10_ACTORS.owner.address,
    expectedRole: "Owner",
    amountStroops: "10000000",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 5,
    stepId: "05_grant_primary_research",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "grant",
    signerAlias: "f402-manager",
    expectedSignerAddress: CANONICAL_R10_ACTORS.manager.address,
    expectedRole: "Manager",
    grantId: "primary_research",
    agentAddress: CANONICAL_R10_ACTORS.research.address,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_research.address,
    capStroops: "7000000",
    amountStroops: "7000000",
    maxPerPaymentStroops: "2000000",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 6,
    stepId: "06_grant_secondary_vision",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "grant",
    signerAlias: "f402-manager",
    expectedSignerAddress: CANONICAL_R10_ACTORS.manager.address,
    expectedRole: "Manager",
    grantId: "secondary_vision",
    agentAddress: CANONICAL_R10_ACTORS.vision.address,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_vision.address,
    capStroops: "3000000",
    amountStroops: "3000000",
    maxPerPaymentStroops: "2000000",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 7,
    stepId: "07_pay_a_delivery_unknown",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "pay",
    signerAlias: "f402-research",
    expectedSignerAddress: CANONICAL_R10_ACTORS.research.address,
    expectedRole: "WorkerResearch",
    grantId: "primary_research",
    invoiceId: RESCUE_INVOICES.PRIMARY_A,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_research.address,
    amountStroops: "1200000",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 8,
    stepId: "08_pay_b_delivered",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "pay",
    signerAlias: "f402-vision",
    expectedSignerAddress: CANONICAL_R10_ACTORS.vision.address,
    expectedRole: "WorkerVision",
    grantId: "secondary_vision",
    invoiceId: RESCUE_INVOICES.SECONDARY_B,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_vision.address,
    amountStroops: "1000000",
    deliveryEvidenceScope: "local_svg_artifact_only",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 9,
    stepId: "09_probe_duplicate_invoice_a",
    kind: "unsigned_simulation_probe",
    submitsOnChain: false,
    cliFlag: "--send=no",
    txHash: null,
    notARejectedOnChainTransaction: true,
    fn: "pay",
    signerAlias: "f402-research",
    expectedSignerAddress: CANONICAL_R10_ACTORS.research.address,
    expectedRole: "WorkerResearch",
    grantId: "primary_research",
    invoiceId: RESCUE_INVOICES.PRIMARY_A,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_research.address,
    amountStroops: "1200000",
    expectedError: "Error(Contract, #16)",
  },
  {
    seq: 10,
    stepId: "10_probe_wrong_vendor_on_a",
    kind: "unsigned_simulation_probe",
    submitsOnChain: false,
    cliFlag: "--send=no",
    txHash: null,
    notARejectedOnChainTransaction: true,
    fn: "pay",
    signerAlias: "f402-research",
    expectedSignerAddress: CANONICAL_R10_ACTORS.research.address,
    expectedRole: "WorkerResearch",
    grantId: "primary_research",
    invoiceId: RESCUE_INVOICES.PRIMARY_A,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_vision.address,
    amountStroops: "1200000",
    expectedError: "Error(Contract, #13)",
  },
  {
    seq: 11,
    stepId: "11_pause_primary_pair",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "revoke_pair",
    agentAddress: CANONICAL_R10_ACTORS.research.address,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_research.address,
    signerAlias: "f402-owner",
    expectedSignerAddress: CANONICAL_R10_ACTORS.owner.address,
    expectedRole: "Owner",
    amountStroops: "0",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 12,
    stepId: "12_probe_paused_primary_pay",
    kind: "unsigned_simulation_probe",
    submitsOnChain: false,
    cliFlag: "--send=no",
    txHash: null,
    notARejectedOnChainTransaction: true,
    fn: "pay",
    signerAlias: "f402-research",
    expectedSignerAddress: CANONICAL_R10_ACTORS.research.address,
    expectedRole: "WorkerResearch",
    grantId: "primary_research",
    invoiceId: RESCUE_INVOICES.PAUSED_PROBE,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_research.address,
    amountStroops: "500000",
    expectedError: "Error(Contract, #21)",
  },
  {
    seq: 13,
    stepId: "13_revoke_primary_grant",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "revoke",
    signerAlias: "f402-owner",
    expectedSignerAddress: CANONICAL_R10_ACTORS.owner.address,
    expectedRole: "Owner",
    grantId: "primary_research",
    amountStroops: "5800000",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 14,
    stepId: "14_probe_revoked_primary_pay",
    kind: "unsigned_simulation_probe",
    submitsOnChain: false,
    cliFlag: "--send=no",
    txHash: null,
    notARejectedOnChainTransaction: true,
    fn: "pay",
    signerAlias: "f402-research",
    expectedSignerAddress: CANONICAL_R10_ACTORS.research.address,
    expectedRole: "WorkerResearch",
    grantId: "primary_research",
    invoiceId: RESCUE_INVOICES.PAUSED_PROBE,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_research.address,
    amountStroops: "500000",
    expectedError: "Error(Contract, #10)",
  },
  {
    seq: 15,
    stepId: "15_probe_unapproved_backup_grant",
    kind: "unsigned_simulation_probe",
    submitsOnChain: false,
    cliFlag: "--send=no",
    txHash: null,
    notARejectedOnChainTransaction: true,
    fn: "grant",
    signerAlias: "f402-manager",
    expectedSignerAddress: CANONICAL_R10_ACTORS.manager.address,
    expectedRole: "Manager",
    grantId: "backup_rescue",
    agentAddress: CANONICAL_R10_ACTORS.research.address,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_vision.address,
    capStroops: "1000000",
    amountStroops: "1000000",
    maxPerPaymentStroops: "1000000",
    expectedError: "Error(Contract, #21)",
  },
  {
    seq: 16,
    stepId: "16_approve_backup_pair",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "approve_pair",
    agentAddress: CANONICAL_R10_ACTORS.research.address,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_vision.address,
    signerAlias: "f402-owner",
    expectedSignerAddress: CANONICAL_R10_ACTORS.owner.address,
    expectedRole: "Owner",
    amountStroops: "0",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 17,
    stepId: "17_grant_backup_rescue",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "grant",
    signerAlias: "f402-manager",
    expectedSignerAddress: CANONICAL_R10_ACTORS.manager.address,
    expectedRole: "Manager",
    grantId: "backup_rescue",
    agentAddress: CANONICAL_R10_ACTORS.research.address,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_vision.address,
    capStroops: "1000000",
    amountStroops: "1000000",
    maxPerPaymentStroops: "1000000",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 18,
    stepId: "18_pay_c_backup_delivered",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "pay",
    signerAlias: "f402-research",
    expectedSignerAddress: CANONICAL_R10_ACTORS.research.address,
    expectedRole: "WorkerResearch",
    grantId: "backup_rescue",
    invoiceId: RESCUE_INVOICES.BACKUP_C,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_vision.address,
    amountStroops: "1000000",
    deliveryEvidenceScope: "local_svg_artifact_only",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 19,
    stepId: "19_close_mission_refund",
    kind: "signed_write",
    submitsOnChain: true,
    fn: "close",
    signerAlias: "f402-owner",
    expectedSignerAddress: CANONICAL_R10_ACTORS.owner.address,
    expectedRole: "Owner",
    amountStroops: "6800000",
    maxInclusionFeeStroops: "10000",
    maxResourceFeeStroops: "5000000",
  },
  {
    seq: 20,
    stepId: "20_probe_post_close_pay",
    kind: "unsigned_simulation_probe",
    submitsOnChain: false,
    cliFlag: "--send=no",
    txHash: null,
    notARejectedOnChainTransaction: true,
    fn: "pay",
    signerAlias: "f402-vision",
    expectedSignerAddress: CANONICAL_R10_ACTORS.vision.address,
    expectedRole: "WorkerVision",
    grantId: "secondary_vision",
    invoiceId: RESCUE_INVOICES.PAUSED_PROBE,
    vendorAddress: CANONICAL_R10_ACTORS.vendor_vision.address,
    amountStroops: "100000",
    expectedError: "Error(Contract, #4)",
  },
]);

async function fetchJsonStrict(url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function validateR10OperationManifest(manifest) {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("FAIL-CLOSED: R10 operation manifest must be an object.");
  }
  if (manifest.network !== "testnet" || manifest.networkPassphrase !== EXPECTED_PASSPHRASE) {
    throw new Error(`FAIL-CLOSED: Manifest networkPassphrase mismatch: ${String(manifest.networkPassphrase)}`);
  }
  if (manifest.rpcUrl !== RPC_URL || manifest.horizonUrl !== HORIZON_URL) {
    throw new Error("FAIL-CLOSED: Manifest rpcUrl or horizonUrl mismatch.");
  }
  if (
    manifest.assetContractId !== EXPECTED_USDC_SAC ||
    manifest.assetIssuer !== EXPECTED_USDC_ISSUER ||
    manifest.assetCode !== "USDC" ||
    manifest.decimals !== 7
  ) {
    throw new Error("FAIL-CLOSED: Manifest assetContractId, assetIssuer, assetCode, or decimals mismatch.");
  }
  if (manifest.wasmHash !== FROZEN_WASM_HASH || manifest.wasmBytes !== FROZEN_WASM_BYTES) {
    throw new Error("FAIL-CLOSED: Manifest frozen WASM hash/bytes mismatch.");
  }
  if (manifest.forbiddenHistoricalClosedContractId !== HISTORICAL_CLOSED_CONTRACT_ID) {
    throw new Error("FAIL-CLOSED: Manifest must pin forbiddenHistoricalClosedContractId to CCDEJY...TOBQ.");
  }

  for (const [roleKey, expActor] of Object.entries(CANONICAL_R10_ACTORS)) {
    const gotActor = manifest.actors?.[roleKey];
    if (
      !gotActor ||
      gotActor.alias !== expActor.alias ||
      gotActor.address !== expActor.address ||
      gotActor.role !== expActor.role
    ) {
      throw new Error(`FAIL-CLOSED: Manifest actors.${roleKey} deviates from canonical R10 identity.`);
    }
  }

  if (
    !manifest.invoices ||
    manifest.invoices.PRIMARY_A !== RESCUE_INVOICES.PRIMARY_A ||
    manifest.invoices.SECONDARY_B !== RESCUE_INVOICES.SECONDARY_B ||
    manifest.invoices.BACKUP_C !== RESCUE_INVOICES.BACKUP_C ||
    manifest.invoices.PAUSED_PROBE !== RESCUE_INVOICES.PAUSED_PROBE
  ) {
    throw new Error("FAIL-CLOSED: Manifest invoices must match canonical R9.1/R10 RESCUE_INVOICES.");
  }

  const fee = manifest.feePolicy;
  if (
    !fee ||
    !/^\d+$/.test(String(fee.defaultInclusionFeeStroops ?? "")) ||
    !/^\d+$/.test(String(fee.maxInclusionFeeStroops ?? "")) ||
    !/^\d+$/.test(String(fee.maxResourceFeeStroops ?? "")) ||
    !/^\d+$/.test(String(fee.maxTotalFeePerTxStroops ?? "")) ||
    !/^\d+$/.test(String(fee.maxTotalRunFeeStroops ?? "")) ||
    BigInt(fee.defaultInclusionFeeStroops) > BigInt(fee.maxInclusionFeeStroops) ||
    BigInt(fee.maxInclusionFeeStroops) !== 100_000n ||
    BigInt(fee.maxResourceFeeStroops) !== 5_000_000n ||
    BigInt(fee.maxTotalFeePerTxStroops) !== 5_100_000n
  ) {
    throw new Error("FAIL-CLOSED: Manifest feePolicy missing or invalid XLM fee bounds.");
  }

  const acct = manifest.accountingSemantics;
  if (
    !acct ||
    acct.unlockIsRefund !== false ||
    acct.realizedRefundOnlyAfterVerifiedClose !== true ||
    acct.pauseReserveStroops !== "5800000" ||
    acct.unlockAfterRevokeStroops !== "5800000" ||
    acct.expectedCloseRefundStroops !== "6800000" ||
    acct.expectedTotalSpentStroops !== "3200000" ||
    acct.paymentALossClassification !== "PAID_DELIVERY_UNKNOWN_UNRECOVERED_SPEND"
  ) {
    throw new Error("FAIL-CLOSED: Manifest accountingSemantics must keep unlockIsRefund=false and 0.68 realized close refund only.");
  }

  const deliveryPol = manifest.deliveryEvidencePolicy;
  if (
    !deliveryPol ||
    deliveryPol.paymentAClassification !== "PAID_DELIVERY_UNKNOWN_UNRECOVERED_SPEND" ||
    deliveryPol.paymentBDeliveryScope !== "local_svg_artifact_only" ||
    deliveryPol.paymentCDeliveryScope !== "local_svg_artifact_only" ||
    deliveryPol.externalApiDeliveryClaimed !== false ||
    deliveryPol.x402ProtocolClaimed !== false
  ) {
    throw new Error("FAIL-CLOSED: Manifest deliveryEvidencePolicy must label B/C as local_svg_artifact_only with externalApiDeliveryClaimed=false and x402ProtocolClaimed=false.");
  }

  const gate = manifest.phase2BoundaryGate;
  if (
    !gate ||
    gate.afterStepId !== "15_probe_unapproved_backup_grant" ||
    gate.beforeStepId !== "16_approve_backup_pair" ||
    gate.requiresVerifiedPaymentAXdrAndSac !== true ||
    gate.requiresVerifiedPaymentBXdrAndSac !== true ||
    gate.requiresAtomicStage6Readback !== true ||
    gate.expectedStage6Status?.status !== 1 ||
    gate.expectedStage6Status?.funded !== "10000000" ||
    gate.expectedStage6Status?.spent !== "2200000" ||
    gate.expectedStage6Status?.unlocked !== "5800000" ||
    gate.expectedStage6Status?.active_allocated !== "2000000" ||
    gate.expectedStage6Status?.refunded !== "0"
  ) {
    throw new Error("FAIL-CLOSED: Manifest phase2BoundaryGate missing or altered.");
  }

  if (!Array.isArray(manifest.operations) || manifest.operations.length !== CANONICAL_R10_OPERATIONS.length) {
    throw new Error(`FAIL-CLOSED: Manifest must define 20 ordered operations (14 writes + 6 probes).`);
  }

  let writes = 0;
  let probes = 0;
  const canonicalFieldsToMatch = [
    "seq",
    "stepId",
    "kind",
    "submitsOnChain",
    "fn",
    "targetContractPolicy",
    "wasmHash",
    "ownerAddress",
    "managerAddress",
    "assetContractId",
    "signerAlias",
    "expectedSignerAddress",
    "expectedRole",
    "grantId",
    "agentAddress",
    "vendorAddress",
    "invoiceId",
    "capStroops",
    "amountStroops",
    "maxPerPaymentStroops",
    "deliveryEvidenceScope",
    "expectedError",
  ];

  for (let i = 0; i < manifest.operations.length; i += 1) {
    const op = manifest.operations[i];
    const exp = CANONICAL_R10_OPERATIONS[i];
    if (!op || op.seq !== i + 1) {
      throw new Error(`FAIL-CLOSED: Manifest operation sequence mismatch at index ${i}.`);
    }
    const actor = manifest.actors && Object.values(manifest.actors).find((a) => a.alias === op.signerAlias);
    if (!actor || actor.address !== op.expectedSignerAddress || actor.role !== op.expectedRole) {
      throw new Error(`FAIL-CLOSED: Manifest signer binding mismatch on ${String(op.stepId)}.`);
    }
    if (!op.reconcileCheckBeforeRetry || typeof op.reconcileCheckBeforeRetry !== "string") {
      throw new Error(`FAIL-CLOSED: Missing reconcileCheckBeforeRetry on ${String(op.stepId)}.`);
    }

    for (const field of canonicalFieldsToMatch) {
      if (exp[field] !== undefined && op[field] !== exp[field]) {
        throw new Error(
          `FAIL-CLOSED: Canonical operation mismatch on step ${exp.stepId} field '${field}' (expected=${String(exp[field])}, got=${String(op[field])}).`,
        );
      }
      if (exp[field] === undefined && op[field] !== undefined) {
        throw new Error(
          `FAIL-CLOSED: Unexpected extra field '${field}' on canonical step ${exp.stepId}.`,
        );
      }
    }

    if (op.kind === "signed_write") {
      if (op.submitsOnChain !== true) {
        throw new Error(`FAIL-CLOSED: signed_write ${op.stepId} must set submitsOnChain: true.`);
      }
      if (
        !/^\d+$/.test(String(op.maxInclusionFeeStroops ?? "")) ||
        !/^\d+$/.test(String(op.maxResourceFeeStroops ?? "")) ||
        BigInt(op.maxInclusionFeeStroops) <= 0n ||
        BigInt(op.maxResourceFeeStroops) <= 0n ||
        BigInt(op.maxInclusionFeeStroops) > BigInt(fee.maxInclusionFeeStroops) ||
        BigInt(op.maxResourceFeeStroops) > BigInt(fee.maxResourceFeeStroops) ||
        BigInt(op.maxInclusionFeeStroops) !== BigInt(exp.maxInclusionFeeStroops) ||
        BigInt(op.maxResourceFeeStroops) !== BigInt(exp.maxResourceFeeStroops)
      ) {
        throw new Error(`FAIL-CLOSED: Fee limit missing or exceeds policy on ${op.stepId}.`);
      }
      writes += 1;
    } else if (op.kind === "unsigned_simulation_probe") {
      if (
        op.submitsOnChain !== false ||
        op.cliFlag !== "--send=no" ||
        op.txHash !== null ||
        op.notARejectedOnChainTransaction !== true
      ) {
        throw new Error(`FAIL-CLOSED: Unsigned probe ${op.stepId} must set --send=no, submitsOnChain=false, txHash=null, notARejectedOnChainTransaction=true.`);
      }
      probes += 1;
    } else {
      throw new Error(`FAIL-CLOSED: Unknown operation kind '${String(op.kind)}' on ${op.stepId}.`);
    }
  }
  if (writes !== 14 || probes !== 6) {
    throw new Error(`FAIL-CLOSED: Expected 14 signed_write + 6 unsigned_simulation_probe, got ${writes} + ${probes}.`);
  }
  return { totalOrderedSteps: 20, signedWriteCount: writes, unsignedProbeCount: probes };
}

export async function runR10Preflight() {
  const actorsCfg = JSON.parse(fs.readFileSync(ACTORS_CONFIG_PATH, "utf8"));
  const opManifest = JSON.parse(fs.readFileSync(OPERATION_MANIFEST_PATH, "utf8"));
  const manifestSummary = validateR10OperationManifest(opManifest);

  // 1. Fail-closed Horizon & Soroban RPC network identity check
  const horizonRoot = await fetchJsonStrict(`${HORIZON_URL}/`);
  if (horizonRoot.network_passphrase !== EXPECTED_PASSPHRASE) {
    throw new Error(`FAIL-CLOSED: Horizon network_passphrase mismatch: ${String(horizonRoot.network_passphrase)}`);
  }

  const rpcServer = new rpc.Server(RPC_URL);
  const rpcNetwork = await rpcServer.getNetwork();
  if (!rpcNetwork || rpcNetwork.passphrase !== EXPECTED_PASSPHRASE) {
    throw new Error(`FAIL-CLOSED: Soroban RPC passphrase mismatch: ${String(rpcNetwork?.passphrase)}`);
  }

  // 2. Verify Official Testnet USDC asset metadata (issuer + SAC contract ID + 7 decimals)
  const assetResp = await fetchJsonStrict(
    `${HORIZON_URL}/assets?asset_code=USDC&asset_issuer=${EXPECTED_USDC_ISSUER}`,
  );
  const assetRecord = assetResp?._embedded?.records?.[0];
  if (!assetRecord || assetRecord.contract_id !== EXPECTED_USDC_SAC) {
    throw new Error(
      `FAIL-CLOSED: Horizon USDC asset record mismatch (expected SAC ${EXPECTED_USDC_SAC}, got ${String(assetRecord?.contract_id)})`,
    );
  }

  // 3. Verify latest ledger & ledger closeTime on Soroban RPC
  const latest = await rpcServer.getLatestLedger();
  if (!latest || !Number.isFinite(Number(latest.sequence)) || Number(latest.sequence) <= 0) {
    throw new Error("FAIL-CLOSED: Unable to verify Soroban latest ledger.");
  }
  const latestSeq = Number(latest.sequence);
  let ledgerCloseTime = null;
  if (typeof rpcServer.getLedgers === "function") {
    const ledgersRes = await rpcServer.getLedgers({ startLedger: latestSeq, pagination: { limit: 1 } });
    const firstLedger = ledgersRes?.ledgers?.[0];
    if (firstLedger?.ledgerCloseTime !== undefined) {
      ledgerCloseTime = String(firstLedger.ledgerCloseTime);
    }
  }
  if (!ledgerCloseTime) {
    throw new Error("FAIL-CLOSED: Ledger closeTime unavailable from Soroban RPC.");
  }

  // 4. Verify frozen MissionVault v2 WASM is live and unarchived on Testnet RPC
  const wasmHashBuf = Buffer.from(FROZEN_WASM_HASH, "hex");
  const liveWasmBytesBuf = await rpcServer.getContractWasmByHash(wasmHashBuf);
  const liveWasmBytes = liveWasmBytesBuf.byteLength;
  const liveWasmSha256 = crypto.createHash("sha256").update(liveWasmBytesBuf).digest("hex");
  if (liveWasmBytes !== FROZEN_WASM_BYTES || liveWasmSha256 !== FROZEN_WASM_HASH) {
    throw new Error(
      `FAIL-CLOSED: Live WASM mismatch (${liveWasmBytes} B / ${liveWasmSha256} !== ${FROZEN_WASM_BYTES} B / ${FROZEN_WASM_HASH}).`,
    );
  }
  const wasmKey = xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: wasmHashBuf }),
  );
  const codeResp = await rpcServer.getLedgerEntries(wasmKey);
  const codeEntry = codeResp?.entries?.[0];
  const wasmLiveUntilLedger = Number(codeEntry?.liveUntilLedgerSeq ?? 0);
  if (wasmLiveUntilLedger <= latestSeq) {
    throw new Error(`FAIL-CLOSED: Frozen WASM TTL ${wasmLiveUntilLedger} <= latestLedger ${latestSeq}.`);
  }

  // 5. Confirm historical v2 contract remains CLOSED and separate (never reused)
  const historicalInspect = await inspectContractState({
    rpcUrl: RPC_URL,
    contractId: HISTORICAL_CLOSED_CONTRACT_ID,
    assetContractId: EXPECTED_USDC_SAC,
    expectedOwner: actorsCfg.actors.owner.address,
    expectedManager: actorsCfg.actors.manager.address,
    expectedMissionExpiry: "1799100079",
  });
  if (!historicalInspect.ok || Number(historicalInspect.status?.status) !== 2) {
    throw new Error(
      `FAIL-CLOSED: Historical closed v2 contract check failed (ok=${String(historicalInspect.ok)}, status=${String(historicalInspect.status?.status)}, msg=${String(historicalInspect.message)}).`,
    );
  }

  // 6. Verify all 6 Testnet actors, XLM gas, Owner >= 1.00 USDC, and Vendor USDC trustlines
  const actorReadiness = {};
  for (const [roleKey, actor] of Object.entries(actorsCfg.actors)) {
    const acc = await fetchJsonStrict(`${HORIZON_URL}/accounts/${actor.address}`);
    const xlmBal = acc.balances.find((b) => b.asset_type === "native")?.balance ?? "0";
    const usdcBalObj = acc.balances.find(
      (b) => b.asset_type !== "native" && b.asset_code === "USDC" && b.asset_issuer === EXPECTED_USDC_ISSUER,
    );
    const hasUsdcTrustline = Boolean(usdcBalObj);
    const usdcBal = usdcBalObj?.balance ?? "0";

    if (Number(xlmBal) < 10) {
      throw new Error(`FAIL-CLOSED: Actor ${actor.alias} XLM balance too low (${xlmBal} XLM).`);
    }
    if (roleKey === "owner") {
      if (!hasUsdcTrustline || Number(usdcBal) < 1.0) {
        throw new Error(`FAIL-CLOSED: Owner USDC balance ${usdcBal} < 1.00 USDC required.`);
      }
    }
    if ((roleKey === "vendor_research" || roleKey === "vendor_vision") && !hasUsdcTrustline) {
      throw new Error(`FAIL-CLOSED: Vendor ${actor.alias} lacks Official Testnet USDC trustline.`);
    }

    actorReadiness[roleKey] = {
      alias: actor.alias,
      address: actor.address,
      sequence: acc.sequence,
      xlmBalance: xlmBal,
      usdcBalance: usdcBal,
      hasUsdcTrustline,
    };
  }

  // 7. Run SDK / Policy-Engine pre-chain simulation (Phase 1 -> Stage 6 keystone -> Phase 2)
  const plan = buildIsolatedTestnetRescuePlan();
  const v1 = validateMissionManifest(plan.phase1AllocationManifest);
  const v2 = validateMissionManifest(plan.phase2FailoverManifest);
  if (!v1.ok || !v2.ok) {
    throw new Error("FAIL-CLOSED: R9/R10 isolated manifests failed strict validation.");
  }

  const sim1 = simulateMissionPlan(plan.phase1AllocationManifest);
  if (!sim1.ok || !sim1.finalState) {
    throw new Error(`FAIL-CLOSED: Phase 1 simulation failed: ${sim1.message}`);
  }
  const s6Keystone = validateStage6KeystoneForPhase2(sim1.finalState);
  if (!s6Keystone.ok) {
    throw new Error(`FAIL-CLOSED: Stage 6 keystone check failed: ${s6Keystone.reasons.join("; ")}`);
  }
  const sim2 = simulateIsolatedPhase2Failover(plan.phase2FailoverManifest, sim1.finalState);
  if (!sim2.ok || !sim2.ready || sim2.finalSpentStroops !== "3200000" || sim2.finalRefundedStroops !== "6800000") {
    throw new Error(`FAIL-CLOSED: Phase 2 failover simulation failed: ${sim2.reasons.join("; ")}`);
  }

  const s9Ref = runRescueToStage(9);
  if (s9Ref.vault.funded !== 10_000_000n || s9Ref.vault.spent !== 3_200_000n || s9Ref.vault.refunded !== 6_800_000n) {
    throw new Error("FAIL-CLOSED: Reference 9-stage R9 simulation equation mismatch.");
  }

  return {
    ok: true,
    preflightMode: "read_only_no_signatures",
    executionAuthorized: false,
    mainnetAllowed: false,
    network: {
      rpcUrl: RPC_URL,
      horizonUrl: HORIZON_URL,
      passphrase: EXPECTED_PASSPHRASE,
      latestLedger: latestSeq,
      ledgerCloseTime,
    },
    asset: {
      symbol: "USDC",
      issuer: EXPECTED_USDC_ISSUER,
      assetContractId: EXPECTED_USDC_SAC,
      decimals: 7,
    },
    wasm: {
      hash: FROZEN_WASM_HASH,
      byteLength: liveWasmBytes,
      liveUntilLedgerSeq: wasmLiveUntilLedger,
      ledgersRemaining: wasmLiveUntilLedger - latestSeq,
      reuploadNeeded: false,
    },
    historicalClosedContract: {
      contractId: HISTORICAL_CLOSED_CONTRACT_ID,
      status: historicalInspect.status?.status,
      vaultSacBalanceStroops: historicalInspect.vaultSacBalanceStroops,
      reusedForR10: false,
    },
    actorReadiness,
    sdkSimulation: {
      phase1Ok: sim1.ok,
      stage6KeystoneOk: s6Keystone.ok,
      phase2Ready: sim2.ready,
      fundedStroops: "10000000",
      expectedSpentStroops: sim2.finalSpentStroops,
      expectedRefundedStroops: sim2.finalRefundedStroops,
      settledPayments: 3,
      attemptedPayments: 4,
      expectedDeltas: {
        ownerNetStroops: "-3200000",
        vendorResearchNetStroops: "+1200000",
        vendorVisionNetStroops: "+2000000",
        vaultFinalBalanceStroops: "0",
      },
      plannedInvoices: RESCUE_INVOICES,
      actorsUsed: RESCUE_ACTORS,
      orderedManifestSummary: manifestSummary,
    },
    liveApprovalSummary: {
      orderedSteps: opManifest.operations.map((op) => ({
        seq: op.seq,
        stepId: op.stepId,
        kind: op.kind,
        fn: op.fn,
        signerAlias: op.signerAlias,
        amountStroops: op.amountStroops,
      })),
      requiresOwnerApprovalFor: [
        "Fresh isolated MissionVault v2 contract deployment on Testnet using frozen WASM d4470ebb...269f",
        "1.00 Testnet USDC corporate treasury funding from f402-owner (0.68 USDC returns on close; net 0.32 USDC + ~XLM Testnet fees)",
        "Execution of 14 signed Testnet transactions + 6 non-submitting (--send=no) guardrail probes via scripts/run-r10-rescue.sh",
      ],
      contractsDirModified: false,
    },
  };
}

const isEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  runR10Preflight()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
      process.exit(1);
    });
}
