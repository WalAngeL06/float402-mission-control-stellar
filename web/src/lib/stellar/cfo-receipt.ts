import {
  deriveLivePresentationState,
  resolveMissionPayload,
  getStaticEvidence,
  derivePartitionContextFromLivePayload,
  formatLedgerRangeLabel,
  parseGrants,
  partitionGrantRemainingStroops,
  type BadgeTone,
  type ConfirmedTxRecord,
  type DataState,
  type GrantPartitionContext,
  type LiveMissionPayload,
  type StaticEvidenceBundle,
} from "./evidence.ts";
import {
  checkAccountingInvariant,
  formatAssetAmount,
  isStellarTxHash,
  parseStrictNonNegativeBigInt,
  stroopsToDecimal,
} from "./format.ts";

export type CfoReceiptTxLink = {
  stage: string;
  action: string;
  label: string;
  actorAlias: string;
  actorAddress: string;
  txHash: string;
  ledger: number;
  createdAt: string;
  amountStroops: string;
  formattedAmount: string;
  explorerUrl: string;
};

export type CfoWorkerVendorBreakdownItem = {
  grantId: "research" | "vision";
  workerAlias: string;
  workerAddress: string;
  workerExplorerUrl: string;
  vendorName: string;
  vendorAlias: string;
  vendorAddress: string;
  vendorExplorerUrl: string;
  capStroops: string;
  formattedCap: string;
  maxPerPaymentStroops: string;
  formattedMaxPerPayment: string;
  spentStroops: string;
  formattedSpent: string;
  unusedReclaimedOnCloseStroops: string;
  formattedUnusedReclaimedOnClose: string;
  grantTxHash: string;
  grantExplorerUrl: string;
  paymentTxs: CfoReceiptTxLink[];
};

export type CfoBlockedAttemptEntry = {
  stage: string;
  action: string;
  label: string;
  actor: string;
  rejectionKind: "contract_simulation" | "missing_owner_signature";
  classificationLabel: string;
  status: "Rejected during simulation";
  txHash: null;
  errorCode: string;
  attemptedAmountStroops: string | null;
  formattedAttemptedAmount: string | null;
  countedAsRealizedSpend: false;
  countedAsProvenSavings: false;
};

export type CfoPostCloseProbeEntry = {
  action: string;
  label: string;
  evidenceNature: "dated_simulation_log";
  actor: string;
  capturedAtUtc: string;
  ledger: number;
  status: "Rejected during simulation";
  txHash: null;
  errorCode: string;
  countedAsRealizedSpend: false;
  countedAsProvenSavings: false;
};

export type CfoGrantRemainingPartitionSummary = {
  source: "live-rpc" | "static-snapshot";
  spendableStroops: string;
  formattedSpendable: string;
  pausedReservedStroops: string;
  formattedPausedReserved: string;
  expiredReservedStroops: string;
  closedReclaimedStroops: string;
  unknownTimeReservedStroops: string;
  revokedRemainingStroops: string;
  totalRemainingStroops: string;
  formattedTotalRemaining: string;
  spendableGrantIds: string[];
  pausedGrantIds: string[];
};

export type CfoMissionReceipt = {
  schemaVersion: "float402.cfo-receipt.v1";
  project: string;
  version: string;
  hackathon: string;
  network: string;
  networkPassphrase: string;
  contractId: string;
  contractExplorerUrl: string;
  wasmHash: string;
  assetSymbol: string;
  assetContractId: string;
  assetDecimals: number;
  evidenceOrigin: "on_chain_testnet_evidence";
  localCheckoutExcluded: true;
  localCheckoutIsolationNote: string;
  provenance: {
    dataState: DataState;
    rawDataState: DataState;
    statusLabel: string;
    tone: BadgeTone;
    bannerKind: "none" | "warn" | "danger";
    isLiveVerified: boolean;
    isCachedVerified: boolean;
    isVerificationFailed: boolean;
    isSnapshotFallback: boolean;
    wasmBadgeLabel: string;
    wasmBadgeTone: BadgeTone;
    invariantBadgeLabel: string;
    invariantBadgeTone: BadgeTone;
    observedAtUtc: string;
    source: LiveMissionPayload["source"];
    latestLedger: number;
    ledgerRangeLabel: string;
    verificationErrors: string[];
    error: string | null;
  };
  companyTotals: {
    fundedStroops: string;
    formattedFunded: string;
    realizedOperatingSpendStroops: string;
    formattedRealizedOperatingSpend: string;
    returnedToTreasuryStroops: string;
    formattedReturnedToTreasury: string;
    unallocatedReserveStroops: string;
    formattedUnallocatedReserve: string;
    unusedGrantRemainderStroops: string;
    formattedUnusedGrantRemainder: string;
    accountingInvariantOk: true;
    accountingInvariantEquation: string;
  };
  ownerDeposit: CfoReceiptTxLink;
  unallocatedReserve: {
    amountStroops: string;
    formattedAmount: string;
    unusedGrantRemainderStroops: string;
    formattedUnusedGrantRemainder: string;
    totalReturnedOnCloseStroops: string;
    formattedTotalReturnedOnClose: string;
    closeTxHash: string;
    closeLedger: number;
    closeCreatedAt: string;
    closeExplorerUrl: string;
    classification: string;
  };
  workerVendorBreakdown: CfoWorkerVendorBreakdownItem[];
  grantRemainingPartition: CfoGrantRemainingPartitionSummary | null;
  snapshotGrantRemainingPartition: CfoGrantRemainingPartitionSummary;
  nonExpenseMovementVolumeStroops: string;
  nonExpenseMovementClassification: "informational_gross_usdc_transfer_volume_not_operating_expense";
  nonExpenseMovement: {
    volumeStroops: string;
    formattedVolume: string;
    classification: "informational_gross_usdc_transfer_volume_not_operating_expense";
    countedAsOperatingExpense: false;
    fundedInflowStroops: string;
    vendorPaymentsOutflowStroops: string;
    treasuryRefundOutflowStroops: string;
    breakdownFormula: string;
  };
  blockedControlLog: {
    totalAttempts: number;
    contractSimulationRejectionsCount: number;
    cliSignerFailuresCount: number;
    countedAsRealizedSpend: false;
    countedAsProvenSavings: false;
    excludedAttemptedAmountStroops: string;
    formattedExcludedAttemptedAmount: string;
    note: string;
    attempts: CfoBlockedAttemptEntry[];
    postCloseUnsignedProbes: CfoPostCloseProbeEntry[];
  };
};

const STELLAR_SEED_BOUNDED_RE = /(?:^|[^A-Z2-7])S[A-Z2-7]{55}(?:$|[^A-Z2-7])/;
const STELLAR_SEED_WORD_RE = /\bS[A-Z2-7]{55}\b/;
const PEM_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i;
const ENV_SECRET_ASSIGN_RE =
  /\b(?:PRIVATE_KEY|SECRET_KEY|STELLAR_SECRET|OWNER_SECRET|MANAGER_SECRET|WORKER_SECRET|SEED_PHRASE|MNEMONIC|SYNTHETIC_SEED|TEST_SEED)\s*[:=]/i;
const SYNTHETIC_SEED_MARKER_RE =
  /(?:^|[^A-Za-z0-9])(?:SYNTHETIC[_ -]?SEED|SEED[_ -]?PHRASE|MNEMONIC[_ -]?PHRASE|SECRET[_ -]?SEED|TEST[_ -]?SECRET[_ -]?KEY|STELLAR[_ -]?SECRET[_ -]?KEY|MOCK[_ -]?SECRET|SYNTHETIC[_ -]?SECRET)(?:[^A-Za-z0-9]|$)/i;
const MNEMONIC_PHRASE_RE =
  /\b(?:mnemonic|seed\s*phrase)\b[^a-z0-9]{0,12}(?:[a-z]{2,}\s+){11,}/i;
const PROVIDER_TOKEN_RE =
  /\b(?:ghp_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|gh[ours]_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z-]{10,})\b/;

const FORBIDDEN_SECRET_KEY_NAMES = new Set([
  "secret",
  "secretkey",
  "secret_key",
  "secretseed",
  "secret_seed",
  "privatekey",
  "private_key",
  "seedphrase",
  "seed_phrase",
  "mnemonic",
  "signingkey",
  "signing_key",
  "syntheticseed",
  "synthetic_seed",
]);

function normalizeExplorerBase(rawExplorerBase: string): string {
  const trimmed = rawExplorerBase.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid explorerBase URL: ${String(rawExplorerBase)}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported explorerBase protocol: ${parsed.protocol}`);
  }
  return trimmed.replace(/\/+$/, "");
}

function buildTxExplorerUrl(explorerBase: string, txHash: string): string {
  if (!isStellarTxHash(txHash)) {
    throw new Error(`Invalid Stellar transaction hash: ${String(txHash)}`);
  }
  return `${explorerBase}/tx/${txHash}`;
}

function toTxLink(
  tx: ConfirmedTxRecord,
  actors: StaticEvidenceBundle["actors"],
  assetSymbol: string,
  explorerBase: string,
): CfoReceiptTxLink {
  const actorInfo = actors[tx.actor as keyof StaticEvidenceBundle["actors"]];
  if (!actorInfo) {
    throw new Error(`Unknown actor '${tx.actor}' on transaction ${tx.txHash}`);
  }
  const amount = parseStrictNonNegativeBigInt(tx.amountStroops, `tx.${tx.txHash}.amountStroops`);
  return {
    stage: tx.stage,
    action: tx.action,
    label: tx.label,
    actorAlias: actorInfo.alias,
    actorAddress: actorInfo.address,
    txHash: tx.txHash,
    ledger: tx.ledger,
    createdAt: tx.createdAt,
    amountStroops: amount.toString(),
    formattedAmount: formatAssetAmount(amount, assetSymbol),
    explorerUrl: buildTxExplorerUrl(explorerBase, tx.txHash),
  };
}

function buildPartitionSummary(
  source: "live-rpc" | "static-snapshot",
  grants: Parameters<typeof partitionGrantRemainingStroops>[0],
  assetSymbol: string,
  context?: GrantPartitionContext,
): CfoGrantRemainingPartitionSummary {
  const part = partitionGrantRemainingStroops(grants, context);
  return {
    source,
    spendableStroops: part.spendable.toString(),
    formattedSpendable: formatAssetAmount(part.spendable, assetSymbol),
    pausedReservedStroops: part.pausedReserved.toString(),
    formattedPausedReserved: formatAssetAmount(part.pausedReserved, assetSymbol),
    expiredReservedStroops: part.expiredReserved.toString(),
    closedReclaimedStroops: part.closedReclaimed.toString(),
    unknownTimeReservedStroops: part.unknownTimeReserved.toString(),
    revokedRemainingStroops: part.revokedRemaining.toString(),
    totalRemainingStroops: part.totalRemaining.toString(),
    formattedTotalRemaining: formatAssetAmount(part.totalRemaining, assetSymbol),
    spendableGrantIds: [...part.spendableGrantIds],
    pausedGrantIds: [...part.pausedGrantIds],
  };
}

function hasSecretPatternInString(text: string): boolean {
  return (
    STELLAR_SEED_BOUNDED_RE.test(text) ||
    STELLAR_SEED_WORD_RE.test(text) ||
    PEM_KEY_RE.test(text) ||
    ENV_SECRET_ASSIGN_RE.test(text) ||
    SYNTHETIC_SEED_MARKER_RE.test(text) ||
    MNEMONIC_PHRASE_RE.test(text) ||
    PROVIDER_TOKEN_RE.test(text)
  );
}

/**
 * Recursively detects Stellar secret keys (`S...`), private key blocks, provider tokens,
 * or synthetic seed markers in any value or key.
 */
export function containsCfoReceiptSecret(value: unknown): boolean {
  const seen = new WeakSet<object>();

  function walk(node: unknown): boolean {
    if (typeof node === "string") {
      return hasSecretPatternInString(node);
    }
    if (node === null || typeof node !== "object") {
      return false;
    }
    if (seen.has(node)) {
      return false;
    }
    seen.add(node);

    if (Array.isArray(node)) {
      return node.some((item) => walk(item));
    }

    for (const [key, val] of Object.entries(node)) {
      if (FORBIDDEN_SECRET_KEY_NAMES.has(key.toLowerCase())) {
        return true;
      }
      if (hasSecretPatternInString(key) || walk(val)) {
        return true;
      }
    }
    return false;
  }

  return walk(value);
}

function assertNoBigIntValues(value: unknown, path = "receipt"): void {
  if (typeof value === "bigint") {
    throw new Error(`Non-JSON bigint found at ${path}; serialize stroops as integer strings`);
  }
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoBigIntValues(item, `${path}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    assertNoBigIntValues(v, `${path}.${k}`);
  }
}

/**
 * Builds the verified Stellar Testnet CFO Mission Receipt from verified static evidence
 * and live RPC provenance, strictly using integer bigint stroop arithmetic.
 */
export function buildCfoMissionReceipt(
  staticEvidence: StaticEvidenceBundle,
  livePayload: LiveMissionPayload,
  explorerBase?: string,
): CfoMissionReceipt {
  const cleanExplorerBase = normalizeExplorerBase(explorerBase ?? staticEvidence.explorerBase);
  const sym = staticEvidence.asset.symbol;
  const ea = staticEvidence.expectedAccounting;

  // 1. Validate & derive Company Totals strictly via bigint stroops
  const expectedFunded = parseStrictNonNegativeBigInt(
    ea.fundedStroops,
    "expectedAccounting.fundedStroops",
  );
  const expectedSpent = parseStrictNonNegativeBigInt(
    ea.totalSpentStroops,
    "expectedAccounting.totalSpentStroops",
  );
  const expectedRefunded = parseStrictNonNegativeBigInt(
    ea.refundedStroops,
    "expectedAccounting.refundedStroops",
  );
  const expectedInitialReserve = parseStrictNonNegativeBigInt(
    ea.initialReserveStroops,
    "expectedAccounting.initialReserveStroops",
  );
  const expectedResearchCap = parseStrictNonNegativeBigInt(
    ea.researchCapStroops,
    "expectedAccounting.researchCapStroops",
  );
  const expectedVisionCap = parseStrictNonNegativeBigInt(
    ea.visionCapStroops,
    "expectedAccounting.visionCapStroops",
  );
  const expectedResearchSpent = parseStrictNonNegativeBigInt(
    ea.researchSpentStroops,
    "expectedAccounting.researchSpentStroops",
  );
  const expectedVisionSpent = parseStrictNonNegativeBigInt(
    ea.visionSpentStroops,
    "expectedAccounting.visionSpentStroops",
  );
  const expectedVaultFinal = parseStrictNonNegativeBigInt(
    ea.vaultFinalBalanceStroops,
    "expectedAccounting.vaultFinalBalanceStroops",
  );

  const transferByHash = new Map(
    (staticEvidence.historicalTransfers ?? []).map((tr) => [tr.txHash, tr] as const),
  );
  if (transferByHash.size === 0) {
    throw new Error("Transfer mismatch: historicalTransfers evidence is required");
  }

  const assertTxMatchesTransfer = (
    tx: ConfirmedTxRecord,
    expectedFrom: string,
    expectedTo: string,
  ) => {
    const tr = transferByHash.get(tx.txHash);
    if (!tr) {
      throw new Error(`Transfer mismatch: tx ${tx.txHash} missing from historicalTransfers`);
    }
    if (
      tr.action !== tx.action ||
      tr.assetContractId !== staticEvidence.asset.contractId ||
      tr.amountStroops !== String(tx.amountStroops) ||
      tr.ledger !== tx.ledger ||
      tr.from !== expectedFrom ||
      tr.to !== expectedTo
    ) {
      throw new Error(
        `Transfer mismatch on tx ${tx.txHash}: expected ${tx.action} ${String(tx.amountStroops)} (${expectedFrom}->${expectedTo})`,
      );
    }
  };

  const fundTxs = staticEvidence.confirmedTxs.filter((tx) => tx.action === "fund");
  if (fundTxs.length !== 1) {
    throw new Error(`Expected exactly 1 fund transaction, found ${fundTxs.length}`);
  }
  assertTxMatchesTransfer(fundTxs[0], staticEvidence.actors.owner.address, staticEvidence.contractId);
  const ownerDeposit = toTxLink(fundTxs[0], staticEvidence.actors, sym, cleanExplorerBase);
  const fundedFromTx = BigInt(ownerDeposit.amountStroops);
  if (fundedFromTx !== expectedFunded) {
    throw new Error(`Fund tx amount ${fundedFromTx} !== expected ${expectedFunded}`);
  }

  const closeTxs = staticEvidence.confirmedTxs.filter((tx) => tx.action === "close");
  if (closeTxs.length !== 1) {
    throw new Error(`Expected exactly 1 close transaction, found ${closeTxs.length}`);
  }
  assertTxMatchesTransfer(closeTxs[0], staticEvidence.contractId, staticEvidence.actors.owner.address);
  const closeLink = toTxLink(closeTxs[0], staticEvidence.actors, sym, cleanExplorerBase);
  const refundedFromTx = BigInt(closeLink.amountStroops);
  if (refundedFromTx !== expectedRefunded) {
    throw new Error(`Close tx amount ${refundedFromTx} !== expected ${expectedRefunded}`);
  }

  // 2. Worker / Vendor breakdown from confirmed grant + pay txs
  const snapshotGrants = staticEvidence.initialSnapshot.grants ?? [];
  const workerConfigs: Array<{
    grantId: "research" | "vision";
    vendorKey: "vendor_research" | "vendor_vision";
    vendorName: string;
    expectedCap: bigint;
    expectedSpent: bigint;
  }> = [
    {
      grantId: "research",
      vendorKey: "vendor_research",
      vendorName: "Research Vendor",
      expectedCap: expectedResearchCap,
      expectedSpent: expectedResearchSpent,
    },
    {
      grantId: "vision",
      vendorKey: "vendor_vision",
      vendorName: "Vision Vendor",
      expectedCap: expectedVisionCap,
      expectedSpent: expectedVisionSpent,
    },
  ];

  let totalSpentFromTxs = 0n;
  let totalCapFromTxs = 0n;
  let totalUnusedFromGrants = 0n;

  const workerVendorBreakdown: CfoWorkerVendorBreakdownItem[] = workerConfigs.map((cfg) => {
    const grantTx = staticEvidence.confirmedTxs.find(
      (tx) => tx.action === "grant" && tx.grantId === cfg.grantId,
    );
    if (!grantTx) {
      throw new Error(`Missing confirmed grant tx for ${cfg.grantId}`);
    }
    const pinnedGrant = getStaticEvidence().confirmedTxs.find(
      tx => tx.action === "grant" && tx.grantId === cfg.grantId,
    );
    if (grantTx.txHash !== pinnedGrant?.txHash) throw new Error("Grant transaction mismatch");
    const cap = parseStrictNonNegativeBigInt(grantTx.amountStroops, `grant.${cfg.grantId}.cap`);
    if (cap !== cfg.expectedCap) {
      throw new Error(`Grant ${cfg.grantId} cap ${cap} !== expected ${cfg.expectedCap}`);
    }

    const vendorActor = staticEvidence.actors[cfg.vendorKey];
    const payTxs = staticEvidence.confirmedTxs
      .filter((tx) => tx.action === "pay" && tx.grantId === cfg.grantId)
      .map((tx) => {
        assertTxMatchesTransfer(tx, staticEvidence.contractId, vendorActor.address);
        return toTxLink(tx, staticEvidence.actors, sym, cleanExplorerBase);
      });

    const spent = payTxs.reduce((acc, item) => acc + BigInt(item.amountStroops), 0n);
    if (spent !== cfg.expectedSpent) {
      throw new Error(`Grant ${cfg.grantId} spent ${spent} !== expected ${cfg.expectedSpent}`);
    }
    if (spent > cap) {
      throw new Error(`Grant ${cfg.grantId} spent ${spent} exceeds cap ${cap}`);
    }

    const unusedReclaimed = cap - spent;
    totalSpentFromTxs += spent;
    totalCapFromTxs += cap;
    totalUnusedFromGrants += unusedReclaimed;

    const snapGrant = snapshotGrants.find((g) => g.grant_id === cfg.grantId);
    if (!snapGrant) {
      throw new Error(`Missing snapshot grant metadata for ${cfg.grantId}`);
    }
    const maxPerPayment = parseStrictNonNegativeBigInt(
      snapGrant.max_per_payment,
      `snapshot.grants.${cfg.grantId}.max_per_payment`,
    );

    const workerActor = staticEvidence.actors[cfg.grantId];

    return {
      grantId: cfg.grantId,
      workerAlias: workerActor.alias,
      workerAddress: workerActor.address,
      workerExplorerUrl: `${cleanExplorerBase}/account/${workerActor.address}`,
      vendorName: cfg.vendorName,
      vendorAlias: vendorActor.alias,
      vendorAddress: vendorActor.address,
      vendorExplorerUrl: `${cleanExplorerBase}/account/${vendorActor.address}`,
      capStroops: cap.toString(),
      formattedCap: formatAssetAmount(cap, sym),
      maxPerPaymentStroops: maxPerPayment.toString(),
      formattedMaxPerPayment: formatAssetAmount(maxPerPayment, sym),
      spentStroops: spent.toString(),
      formattedSpent: formatAssetAmount(spent, sym),
      unusedReclaimedOnCloseStroops: unusedReclaimed.toString(),
      formattedUnusedReclaimedOnClose: formatAssetAmount(unusedReclaimed, sym),
      grantTxHash: grantTx.txHash,
      grantExplorerUrl: buildTxExplorerUrl(cleanExplorerBase, grantTx.txHash),
      paymentTxs: payTxs,
    };
  });

  if (totalSpentFromTxs !== expectedSpent) {
    throw new Error(`Realized spend ${totalSpentFromTxs} !== expected ${expectedSpent}`);
  }

  const unallocatedReserve = fundedFromTx - totalCapFromTxs;
  if (unallocatedReserve !== expectedInitialReserve) {
    throw new Error(
      `Unallocated reserve ${unallocatedReserve} !== expected ${expectedInitialReserve}`,
    );
  }
  if (unallocatedReserve + totalUnusedFromGrants !== refundedFromTx) {
    throw new Error(
      `Refund reconciliation mismatch: ${unallocatedReserve} + ${totalUnusedFromGrants} !== ${refundedFromTx}`,
    );
  }

  const inv = checkAccountingInvariant({
    funded: fundedFromTx,
    spent: totalSpentFromTxs,
    unlocked: 0n,
    activeAllocated: 0n,
    refunded: refundedFromTx,
    actualBalance: expectedVaultFinal,
  });
  if (!inv.ok || inv.untrackedSurplus !== 0n) {
    throw new Error(inv.reason ?? "CFO receipt accounting invariant failed");
  }

  // 3. Gross 2.00 USDC movement volume MUST stay isolated from operating expense
  const grossMovement = parseStrictNonNegativeBigInt(
    staticEvidence.historicalTransferTotalStroops,
    "historicalTransferTotalStroops",
  );
  if (grossMovement !== fundedFromTx + totalSpentFromTxs + refundedFromTx) {
    throw new Error(
      `Gross movement ${grossMovement} !== funded + spent + refunded (${fundedFromTx + totalSpentFromTxs + refundedFromTx})`,
    );
  }

  // 4. Preserve 4-state provenance via deriveLivePresentationState (fail-closed on ANY identity mismatch, including fallback)
  const effectiveLivePayload = resolveMissionPayload(livePayload, staticEvidence.initialSnapshot);
  const presentation = deriveLivePresentationState(effectiveLivePayload);
  const effectiveDataState: DataState = presentation.isSnapshotFallback
    ? "snapshot-fallback"
    : presentation.isVerificationFailed
      ? "verification-failed"
      : presentation.isCachedVerified
        ? "cached-verified"
        : "live-verified";

  const snapshotPartitionCtx = derivePartitionContextFromLivePayload(staticEvidence.initialSnapshot);
  const snapshotGrantRemainingPartition = buildPartitionSummary(
    "static-snapshot",
    snapshotGrants,
    sym,
    snapshotPartitionCtx,
  );

  let grantRemainingPartition: CfoGrantRemainingPartitionSummary | null = null;
  if (presentation.isSnapshotFallback) {
    // Fallback always uses verified pinned snapshot grants, never unverified livePayload grants
    grantRemainingPartition = snapshotGrantRemainingPartition;
  } else if (
    !presentation.isVerificationFailed &&
    effectiveLivePayload.grants !== null &&
    parseGrants(effectiveLivePayload.grants).ok
  ) {
    grantRemainingPartition = buildPartitionSummary(
      "live-rpc",
      effectiveLivePayload.grants,
      sym,
      derivePartitionContextFromLivePayload(effectiveLivePayload),
    );
  }

  // 5. Blocked/rejected calls (3 historical contract sim + 2 local CLI signer failures = 5 attempts)
  const blockedAttempts: CfoBlockedAttemptEntry[] = staticEvidence.rejectedSimulations.map((rej) => {
    const attemptedBig =
      rej.attemptedAmountStroops !== null
        ? parseStrictNonNegativeBigInt(
            rej.attemptedAmountStroops,
            `rejectedSimulations.${rej.action}.attemptedAmountStroops`,
          )
        : null;
    return {
      stage: rej.stage,
      action: rej.action,
      label: rej.label,
      actor: rej.actor,
      rejectionKind: rej.rejectionKind,
      classificationLabel:
        rej.rejectionKind === "contract_simulation"
          ? "Contract Simulation Rejection"
          : "Local CLI Signer Failure — Missing Owner Key",
      status: rej.status,
      txHash: null,
      errorCode: rej.errorCode,
      attemptedAmountStroops: attemptedBig !== null ? attemptedBig.toString() : null,
      formattedAttemptedAmount: attemptedBig !== null ? formatAssetAmount(attemptedBig, sym) : null,
      countedAsRealizedSpend: false,
      countedAsProvenSavings: false,
    };
  });

  const contractSimulationRejectionsCount = blockedAttempts.filter(
    (a) => a.rejectionKind === "contract_simulation",
  ).length;
  const cliSignerFailuresCount = blockedAttempts.filter(
    (a) => a.rejectionKind === "missing_owner_signature",
  ).length;
  const excludedAttemptedAmount = blockedAttempts.reduce(
    (acc, a) => acc + (a.attemptedAmountStroops !== null ? BigInt(a.attemptedAmountStroops) : 0n),
    0n,
  );

  const postCloseUnsignedProbes: CfoPostCloseProbeEntry[] =
    staticEvidence.postCloseUnsignedProbes.map((probe) => ({
      action: probe.action,
      label: probe.label,
      evidenceNature: probe.evidenceNature,
      actor: probe.actor,
      capturedAtUtc: probe.capturedAtUtc,
      ledger: probe.ledger,
      status: probe.status,
      txHash: null,
      errorCode: probe.errorCode,
      countedAsRealizedSpend: false,
      countedAsProvenSavings: false,
    }));

  const ledgerRangeLabel = formatLedgerRangeLabel(
    effectiveLivePayload.ledgerRange,
    effectiveLivePayload.atomicLedgerRead,
    effectiveLivePayload.latestLedger,
  );

  return {
    schemaVersion: "float402.cfo-receipt.v1",
    project: staticEvidence.project,
    version: staticEvidence.version,
    hackathon: staticEvidence.hackathon,
    network: staticEvidence.network,
    networkPassphrase: staticEvidence.networkPassphrase,
    contractId: staticEvidence.contractId,
    contractExplorerUrl: `${cleanExplorerBase}/contract/${staticEvidence.contractId}`,
    wasmHash: staticEvidence.wasmHash,
    assetSymbol: sym,
    assetContractId: staticEvidence.asset.contractId,
    assetDecimals: staticEvidence.asset.decimals,
    evidenceOrigin: "on_chain_testnet_evidence",
    localCheckoutExcluded: true,
    localCheckoutIsolationNote:
      "Local checkout session receipts (127.0.0.1 ephemeral simulation ledger) are strictly excluded and never merged into this verified Testnet CFO receipt.",
    provenance: {
      dataState: effectiveDataState,
      rawDataState: effectiveLivePayload.dataState,
      statusLabel: presentation.stateBadgeLabel,
      tone: presentation.stateBadgeTone,
      bannerKind: presentation.bannerKind,
      isLiveVerified: presentation.isLiveVerified,
      isCachedVerified: presentation.isCachedVerified,
      isVerificationFailed: presentation.isVerificationFailed,
      isSnapshotFallback: presentation.isSnapshotFallback,
      wasmBadgeLabel: presentation.wasmBadgeLabel,
      wasmBadgeTone: presentation.wasmBadgeTone,
      invariantBadgeLabel: presentation.invariantBadgeLabel,
      invariantBadgeTone: presentation.invariantBadgeTone,
      observedAtUtc: effectiveLivePayload.observedAtUtc,
      source: effectiveLivePayload.source,
      latestLedger: effectiveLivePayload.latestLedger,
      ledgerRangeLabel,
      verificationErrors: [...effectiveLivePayload.verificationErrors],
      error:
        typeof effectiveLivePayload.error === "string" && effectiveLivePayload.error.length > 0
          ? effectiveLivePayload.error
          : null,
    },
    companyTotals: {
      fundedStroops: fundedFromTx.toString(),
      formattedFunded: formatAssetAmount(fundedFromTx, sym),
      realizedOperatingSpendStroops: totalSpentFromTxs.toString(),
      formattedRealizedOperatingSpend: formatAssetAmount(totalSpentFromTxs, sym),
      returnedToTreasuryStroops: refundedFromTx.toString(),
      formattedReturnedToTreasury: formatAssetAmount(refundedFromTx, sym),
      unallocatedReserveStroops: unallocatedReserve.toString(),
      formattedUnallocatedReserve: formatAssetAmount(unallocatedReserve, sym),
      unusedGrantRemainderStroops: totalUnusedFromGrants.toString(),
      formattedUnusedGrantRemainder: formatAssetAmount(totalUnusedFromGrants, sym),
      accountingInvariantOk: true,
      accountingInvariantEquation: `funded (${stroopsToDecimal(fundedFromTx)}) == spent (${stroopsToDecimal(totalSpentFromTxs)}) + returned (${stroopsToDecimal(refundedFromTx)})`,
    },
    ownerDeposit,
    unallocatedReserve: {
      amountStroops: unallocatedReserve.toString(),
      formattedAmount: formatAssetAmount(unallocatedReserve, sym),
      unusedGrantRemainderStroops: totalUnusedFromGrants.toString(),
      formattedUnusedGrantRemainder: formatAssetAmount(totalUnusedFromGrants, sym),
      totalReturnedOnCloseStroops: refundedFromTx.toString(),
      formattedTotalReturnedOnClose: formatAssetAmount(refundedFromTx, sym),
      closeTxHash: closeLink.txHash,
      closeLedger: closeLink.ledger,
      closeCreatedAt: closeLink.createdAt,
      closeExplorerUrl: closeLink.explorerUrl,
      classification:
        "Unallocated reserve never delegated to workers, returned alongside unused grant balances on close()",
    },
    workerVendorBreakdown,
    grantRemainingPartition,
    snapshotGrantRemainingPartition,
    nonExpenseMovementVolumeStroops: grossMovement.toString(),
    nonExpenseMovementClassification:
      "informational_gross_usdc_transfer_volume_not_operating_expense",
    nonExpenseMovement: {
      volumeStroops: grossMovement.toString(),
      formattedVolume: formatAssetAmount(grossMovement, sym),
      classification: "informational_gross_usdc_transfer_volume_not_operating_expense",
      countedAsOperatingExpense: false,
      fundedInflowStroops: fundedFromTx.toString(),
      vendorPaymentsOutflowStroops: totalSpentFromTxs.toString(),
      treasuryRefundOutflowStroops: refundedFromTx.toString(),
      breakdownFormula: `${formatAssetAmount(fundedFromTx, sym)} in + ${formatAssetAmount(totalSpentFromTxs, sym)} spent + ${formatAssetAmount(refundedFromTx, sym)} refund = ${formatAssetAmount(grossMovement, sym)} gross SAC transfer volume`,
    },
    blockedControlLog: {
      totalAttempts: blockedAttempts.length,
      contractSimulationRejectionsCount,
      cliSignerFailuresCount,
      countedAsRealizedSpend: false,
      countedAsProvenSavings: false,
      excludedAttemptedAmountStroops: excludedAttemptedAmount.toString(),
      formattedExcludedAttemptedAmount: formatAssetAmount(excludedAttemptedAmount, sym),
      note: "Blocked/rejected attempts had zero on-chain settlement (txHash: null) and MUST NOT be counted as realized operating spend or proven savings.",
      attempts: blockedAttempts,
      postCloseUnsignedProbes,
    },
  };
}

/**
 * Serializes a CFO Mission Receipt to JSON with fail-closed validation ensuring
 * zero secret-shaped patterns, synthetic seed markers, or policy-isolation violations can be exported.
 */
export function serializeCfoReceiptJson(receipt: CfoMissionReceipt): string {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
    throw new Error("Blocked CFO receipt export: receipt must be an object");
  }
  if (receipt.localCheckoutExcluded !== true) {
    throw new Error("Blocked CFO receipt export: localCheckoutExcluded must be true");
  }
  if (receipt.evidenceOrigin !== "on_chain_testnet_evidence") {
    throw new Error(
      `Blocked CFO receipt export: invalid evidenceOrigin (${String(receipt.evidenceOrigin)})`,
    );
  }
  if (
    receipt.nonExpenseMovementClassification !==
      "informational_gross_usdc_transfer_volume_not_operating_expense" ||
    receipt.nonExpenseMovement?.countedAsOperatingExpense !== false
  ) {
    throw new Error(
      "Blocked CFO receipt export: gross movement volume must remain isolated from operating expense",
    );
  }
  if (
    receipt.blockedControlLog?.countedAsRealizedSpend !== false ||
    receipt.blockedControlLog?.countedAsProvenSavings !== false ||
    receipt.blockedControlLog.attempts.some(
      (a) => a.countedAsRealizedSpend !== false || a.countedAsProvenSavings !== false,
    )
  ) {
    throw new Error(
      "Blocked CFO receipt export: blocked attempts must never count as realized spend or proven savings",
    );
  }

  assertNoBigIntValues(receipt);

  if (containsCfoReceiptSecret(receipt)) {
    throw new Error(
      "Blocked CFO receipt export: secret-shaped key, token, or synthetic seed marker detected",
    );
  }

  const json = JSON.stringify(receipt, null, 2);
  if (hasSecretPatternInString(json)) {
    throw new Error(
      "Blocked CFO receipt export: secret-shaped pattern detected in serialized JSON",
    );
  }
  return json;
}
