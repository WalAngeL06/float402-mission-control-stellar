import {
  MAX_I128,
  formatStroopsToDecimal,
  isValidInvoiceHex,
  isValidStrKey,
  parseDecimalToStroops,
} from "./policy-engine.mjs";
import { containsSecretShapedValue } from "./sandbox-export.mjs";

export type ReconcileItemSummary = {
  ref: string;
  to: string;
  amountStroops: bigint;
  status: string;
  reviewed: boolean;
  classification: "settled_excluded" | "reserved_day0";
  reason: string;
};

export type ReconcileImportSummary = {
  settledCount: number;
  settledStroops: bigint;
  reservedCount: number;
  reservedStroops: bigint;
  unmatchedPaymentCount: number;
  unmatchedPaymentStroops: bigint;
  partial: boolean;
  liveVerified: boolean;
  checkedAt: string | null;
  items: ReconcileItemSummary[];
  warnings: string[];
};

const MAX_REPORT_ITEMS = 300;
const STRICT_USDC_DECIMAL_RE = /^(0|[1-9]\d{0,11})(\.\d{1,7})?$/;

type ValidatedEvidencePayment = {
  id: string;
  hash: string;
  to: string;
  amountStroops: bigint;
};

type ValidatedCheckResult = {
  hash: string;
  status: string;
  payment: ValidatedEvidencePayment | null;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkedAddStroops(a: bigint, b: bigint, label: string): bigint {
  const sum = a + b;
  if (sum < 0n || sum > MAX_I128) {
    throw new Error(`Arithmetic overflow while summing ${label}.`);
  }
  return sum;
}

function parsePositiveUsdcStroops(value: unknown, fieldPath: string): bigint {
  if (typeof value !== "string" || !STRICT_USDC_DECIMAL_RE.test(value)) {
    throw new Error(
      `Invalid ${fieldPath}: expected a positive 7-decimal USDC string with up to 12 whole digits.`,
    );
  }
  const stroops = parseDecimalToStroops(value);
  if (stroops <= 0n) {
    throw new Error(`Invalid ${fieldPath}: amount must be greater than zero.`);
  }
  return stroops;
}

function validateEvidencePayment(raw: unknown, fieldPath: string): ValidatedEvidencePayment {
  if (!isPlainRecord(raw)) {
    throw new Error(`Invalid ${fieldPath}: expected a payment evidence object.`);
  }
  if (!isValidInvoiceHex(raw.id)) {
    throw new Error(`Invalid ${fieldPath}.id: expected a 64-character hex mission invoice ID.`);
  }
  if (!isValidInvoiceHex(raw.hash)) {
    throw new Error(`Invalid ${fieldPath}.hash: expected a 64-character hex Stellar transaction hash.`);
  }
  if (!isValidStrKey(raw.to, "account")) {
    throw new Error(`Invalid ${fieldPath}.to: expected a valid Stellar G... public account.`);
  }
  if (
    raw.ledger !== undefined &&
    (typeof raw.ledger !== "number" || !Number.isSafeInteger(raw.ledger) || raw.ledger <= 0)
  ) {
    throw new Error(`Invalid ${fieldPath}.ledger: expected a positive integer ledger sequence.`);
  }
  const amountStroops = parsePositiveUsdcStroops(raw.amount, `${fieldPath}.amount`);
  return {
    id: raw.id.toLowerCase(),
    hash: raw.hash.toLowerCase(),
    to: raw.to,
    amountStroops,
  };
}

function validateCheckField(rawCheck: unknown): {
  liveVerified: boolean;
  checkedAt: string | null;
  results: ValidatedCheckResult[] | null;
} {
  if (rawCheck === null || rawCheck === undefined) {
    return { liveVerified: false, checkedAt: null, results: null };
  }
  if (!isPlainRecord(rawCheck)) {
    throw new Error("Invalid check field in reconciliation report: expected an object or null.");
  }

  let liveVerified = false;
  let checkedAt: string | null = null;
  if (typeof rawCheck.checkedAt === "string" && rawCheck.checkedAt.trim().length > 0) {
    const parsedTime = Date.parse(rawCheck.checkedAt);
    if (!Number.isFinite(parsedTime)) {
      throw new Error("Invalid check.checkedAt timestamp in reconciliation report.");
    }
    liveVerified = true;
    checkedAt = rawCheck.checkedAt;
  }

  let results: ValidatedCheckResult[] | null = null;
  if (rawCheck.results !== undefined) {
    if (!Array.isArray(rawCheck.results) || rawCheck.results.length > MAX_REPORT_ITEMS) {
      throw new Error("Invalid check.results in reconciliation report: expected an array of up to 300 entries.");
    }
    results = rawCheck.results.map((entry, idx) => {
      const path = `check.results[${idx}]`;
      if (!isPlainRecord(entry)) {
        throw new Error(`Invalid ${path}: expected an object.`);
      }
      if (!isValidInvoiceHex(entry.hash)) {
        throw new Error(`Invalid ${path}.hash: expected a 64-character hex transaction hash.`);
      }
      if (typeof entry.status !== "string" || entry.status.trim().length === 0) {
        throw new Error(`Invalid ${path}.status: expected a non-empty status string.`);
      }
      let payment: ValidatedEvidencePayment | null = null;
      if (entry.payment !== undefined && entry.payment !== null) {
        payment = validateEvidencePayment(entry.payment, `${path}.payment`);
        if (payment.hash !== entry.hash.toLowerCase()) {
          throw new Error(`Invalid ${path}.payment.hash: does not match ${path}.hash.`);
        }
      }
      return {
        hash: entry.hash.toLowerCase(),
        status: entry.status,
        payment,
      };
    });
  }

  return { liveVerified, checkedAt, results };
}

export function importReconcileReport(
  raw: unknown,
  ids: { contractId: string; assetContractId: string },
): ReconcileImportSummary {
  if (!isPlainRecord(raw)) {
    throw new Error("Invalid reconciliation report: expected a JSON object.");
  }
  if (containsSecretShapedValue(raw)) {
    throw new Error(
      "Blocked reconciliation import: secret-shaped key or credential token detected in report.",
    );
  }
  if (
    !isPlainRecord(ids) ||
    typeof ids.contractId !== "string" ||
    ids.contractId.trim().length === 0 ||
    typeof ids.assetContractId !== "string" ||
    ids.assetContractId.trim().length === 0
  ) {
    throw new Error("Expected configured MissionVault contractId and USDC assetContractId.");
  }
  if (raw.sample === true) {
    throw new Error(
      "Demo sample batches (sample: true) cannot be used as financial reconciliation input.",
    );
  }
  if (raw.sample !== undefined && raw.sample !== false) {
    throw new Error("Invalid sample flag in reconciliation report: expected a boolean.");
  }
  if (typeof raw.contract !== "string" || raw.contract !== ids.contractId) {
    throw new Error(
      "Reconciliation report contract does not match the configured MissionVault contractId.",
    );
  }
  if (typeof raw.asset !== "string" || raw.asset !== ids.assetContractId) {
    throw new Error(
      "Reconciliation report asset does not match the configured Stellar USDC SAC assetContractId.",
    );
  }
  if (!isValidStrKey(raw.contract, "contract") || !isValidStrKey(raw.asset, "contract")) {
    throw new Error("Invalid Soroban C... contract address in reconciliation report.");
  }
  if (raw.partial !== undefined && typeof raw.partial !== "boolean") {
    throw new Error("Invalid partial flag in reconciliation report: expected a boolean.");
  }
  const partial = raw.partial === true;

  if (!Array.isArray(raw.rows) || raw.rows.length === 0 || raw.rows.length > MAX_REPORT_ITEMS) {
    throw new Error("Invalid rows in reconciliation report: expected 1 to 300 invoice rows.");
  }
  if (!Array.isArray(raw.unmatchedPayments) || raw.unmatchedPayments.length > MAX_REPORT_ITEMS) {
    throw new Error(
      "Invalid unmatchedPayments in reconciliation report: expected an array of up to 300 payments.",
    );
  }

  const { liveVerified, checkedAt, results: checkResults } = validateCheckField(raw.check);

  let unmatchedPaymentStroops = 0n;
  for (let i = 0; i < raw.unmatchedPayments.length; i += 1) {
    const entry = raw.unmatchedPayments[i];
    const path = `unmatchedPayments[${i}]`;
    if (!isPlainRecord(entry)) {
      throw new Error(`Invalid ${path}: expected a payment object.`);
    }
    if (entry.id !== undefined && !isValidInvoiceHex(entry.id)) {
      throw new Error(`Invalid ${path}.id: expected a 64-character hex mission invoice ID.`);
    }
    if (entry.hash !== undefined && !isValidInvoiceHex(entry.hash)) {
      throw new Error(`Invalid ${path}.hash: expected a 64-character hex transaction hash.`);
    }
    if (entry.to !== undefined && !isValidStrKey(entry.to, "account")) {
      throw new Error(`Invalid ${path}.to: expected a valid Stellar G... public account.`);
    }
    if (
      entry.ledger !== undefined &&
      (typeof entry.ledger !== "number" || !Number.isSafeInteger(entry.ledger) || entry.ledger <= 0)
    ) {
      throw new Error(`Invalid ${path}.ledger: expected a positive integer ledger sequence.`);
    }
    const amt = parsePositiveUsdcStroops(entry.amount, `${path}.amount`);
    unmatchedPaymentStroops = checkedAddStroops(
      unmatchedPaymentStroops,
      amt,
      "unmatchedPayments",
    );
  }
  const unmatchedPaymentCount = raw.unmatchedPayments.length;

  const seenSettledTxs = new Set<string>();
  const items: ReconcileItemSummary[] = [];
  let settledCount = 0;
  let settledStroops = 0n;
  let reservedCount = 0;
  let reservedStroops = 0n;
  let sawDuplicateSettledTx = false;
  let sawUnverifiedMatchedClaim = false;

  for (let i = 0; i < raw.rows.length; i += 1) {
    const row = raw.rows[i];
    const path = `rows[${i}]`;
    if (!isPlainRecord(row)) {
      throw new Error(`Invalid ${path}: expected an invoice row object.`);
    }
    if (typeof row.ref !== "string" || row.ref.trim().length === 0 || row.ref.length > 128) {
      throw new Error(`Invalid ${path}.ref: expected a non-empty invoice reference string.`);
    }
    if (typeof row.to !== "string" || !isValidStrKey(row.to, "account")) {
      throw new Error(`Invalid ${path}.to: expected a valid Stellar G... vendor account.`);
    }
    const amountStroops = parsePositiveUsdcStroops(row.amount, `${path}.amount`);
    if (typeof row.status !== "string" || row.status.trim().length === 0) {
      throw new Error(`Invalid ${path}.status: expected a non-empty review status string.`);
    }
    if (typeof row.reviewed !== "boolean") {
      throw new Error(`Invalid ${path}.reviewed: expected a boolean review flag.`);
    }
    if (row.invoice !== undefined && typeof row.invoice !== "string") {
      throw new Error(`Invalid ${path}.invoice: expected a string.`);
    }
    if (row.tx !== undefined && typeof row.tx !== "string") {
      throw new Error(`Invalid ${path}.tx: expected a string.`);
    }
    if (!Array.isArray(row.evidence) || row.evidence.length > MAX_REPORT_ITEMS) {
      throw new Error(`Invalid ${path}.evidence: expected an array of payment evidence items.`);
    }

    const validatedEvidence = row.evidence.map((ev, evIdx) =>
      validateEvidencePayment(ev, `${path}.evidence[${evIdx}]`),
    );

    const invoiceHex = typeof row.invoice === "string" ? row.invoice.trim() : "";
    const txHex = typeof row.tx === "string" ? row.tx.trim() : "";

    let classification: "settled_excluded" | "reserved_day0" = "reserved_day0";
    let reason = "";

    if (row.status !== "Matched") {
      reason = `Status "${row.status}" is not confirmed settled; ${formatStroopsToDecimal(amountStroops)} USDC reserved immediately at Day 0.`;
    } else if (!row.reviewed) {
      reason = `Matched transfer has not been human-reviewed against the source invoice; ${formatStroopsToDecimal(amountStroops)} USDC reserved immediately at Day 0.`;
    } else if (!isValidInvoiceHex(invoiceHex) || !isValidInvoiceHex(txHex)) {
      sawUnverifiedMatchedClaim = true;
      reason =
        "Matched row is missing a valid 64-hex mission invoice ID or transaction hash; reserved at Day 0.";
    } else if (validatedEvidence.length !== 1) {
      sawUnverifiedMatchedClaim = true;
      reason =
        "Matched row must carry exactly one verified payment evidence entry; reserved at Day 0.";
    } else {
      const ev = validatedEvidence[0];
      const invoiceLower = invoiceHex.toLowerCase();
      const txLower = txHex.toLowerCase();

      if (ev.hash !== txLower || ev.id !== invoiceLower) {
        sawUnverifiedMatchedClaim = true;
        reason =
          "Payment evidence hash or mission invoice ID does not match row identifiers; reserved at Day 0.";
      } else if (ev.to !== row.to) {
        sawUnverifiedMatchedClaim = true;
        reason = "Payment evidence recipient does not match invoice vendor; reserved at Day 0.";
      } else if (ev.amountStroops !== amountStroops) {
        sawUnverifiedMatchedClaim = true;
        reason = "Payment evidence amount does not match invoice amount; reserved at Day 0.";
      } else {
        let rpcCheckRejectedReason: string | null = null;
        if (checkResults !== null) {
          const matchingChecks = checkResults.filter((cr) => cr.hash === txLower);
          if (matchingChecks.length > 1) {
            rpcCheckRejectedReason =
              "Duplicate entries for transaction hash in RPC check results; reserved at Day 0.";
          } else if (matchingChecks.length === 1) {
            const cr = matchingChecks[0];
            if (cr.status !== "verified") {
              rpcCheckRejectedReason = `RPC check reported "${cr.status}" for transaction hash; reserved at Day 0.`;
            } else if (
              cr.payment !== null &&
              (cr.payment.hash !== txLower ||
                cr.payment.id !== invoiceLower ||
                cr.payment.to !== row.to ||
                cr.payment.amountStroops !== amountStroops)
            ) {
              rpcCheckRejectedReason =
                "RPC verified payment details disagree with row evidence; reserved at Day 0.";
            }
          }
        }

        if (rpcCheckRejectedReason !== null) {
          sawUnverifiedMatchedClaim = true;
          reason = rpcCheckRejectedReason;
        } else if (seenSettledTxs.has(txLower)) {
          sawDuplicateSettledTx = true;
          reason =
            "Duplicate transaction hash already settled an earlier reviewed row; second claim reserved at Day 0.";
        } else {
          classification = "settled_excluded";
          seenSettledTxs.add(txLower);
          reason = `On-chain settlement verified and human-reviewed (${formatStroopsToDecimal(amountStroops)} USDC); excluded from future cash outflows.`;
        }
      }
    }

    if (classification === "settled_excluded") {
      settledCount += 1;
      settledStroops = checkedAddStroops(settledStroops, amountStroops, "settledStroops");
    } else {
      reservedCount += 1;
      reservedStroops = checkedAddStroops(reservedStroops, amountStroops, "reservedStroops");
    }

    items.push({
      ref: row.ref,
      to: row.to,
      amountStroops,
      status: row.status,
      reviewed: row.reviewed,
      classification,
      reason,
    });
  }

  const warnings: string[] = [];
  if (!liveVerified) {
    warnings.push(
      "Historical snapshot proof was used rather than a live Stellar Testnet RPC check.",
    );
  }
  if (partial) {
    warnings.push(
      "Partial RPC check: live verification did not cover every transaction hash in this batch or vault history.",
    );
  }
  if (unmatchedPaymentCount > 0) {
    warnings.push(
      "Unmatched on-chain MissionVault payments exist without a matched invoice; review open transfers before scheduling duplicate vendor payouts.",
    );
  }
  if (sawDuplicateSettledTx) {
    warnings.push(
      "Duplicate transaction hash claimed across multiple reviewed rows; repeat claims were moved to the Day 0 reserve.",
    );
  }
  if (sawUnverifiedMatchedClaim) {
    warnings.push(
      "One or more rows marked Matched failed settlement proof verification and were moved to the Day 0 reserve.",
    );
  }

  return {
    settledCount,
    settledStroops,
    reservedCount,
    reservedStroops,
    unmatchedPaymentCount,
    unmatchedPaymentStroops,
    partial,
    liveVerified,
    checkedAt,
    items,
    warnings,
  };
}
