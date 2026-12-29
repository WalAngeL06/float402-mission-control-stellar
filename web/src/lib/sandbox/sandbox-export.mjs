// Browser-safe export sanitization, secret redaction, and full replay comparison helpers.

import {
  TESTNET_NETWORK_PASSPHRASE,
  computeGrantView,
  isValidGrantId,
  isValidInvoiceHex,
  isValidStrKey,
  parseDecimalToStroops,
} from "./policy-engine.mjs";

const MAX_I128 = (1n << 127n) - 1n;
const MAX_U64 = 18_446_744_073_709_551_615n;

const STELLAR_SEED_RE = /(?:^|[^A-Z2-7])S[A-Z2-7]{55}(?:$|[^A-Z2-7])/;
const PEM_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i;
const ENV_SECRET_RE =
  /\b(?:PRIVATE_KEY|SECRET_KEY|STELLAR_SECRET|OWNER_SECRET|MANAGER_SECRET|WORKER_SECRET)\s*=/i;
const PROVIDER_TOKEN_RE =
  /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})/;
const MNEMONIC_RE = /\bmnemonic\b[^a-z0-9]{0,12}(?:[a-z]{2,}\s+){11,}/i;

const SUPPORTED_ACTIONS = new Set([
  "approve_pair",
  "revoke_pair",
  "fund",
  "grant",
  "pay",
  "revoke",
  "close",
]);

const SAFE_ACTION_LABELS = Object.freeze({
  fund: "Owner Fund (fund)",
  approve_pair: "Owner Approve Pair (approve_pair)",
  revoke_pair: "Owner Revoke Pair (revoke_pair)",
  grant: "Manager Allocate Grant (grant)",
  pay: "Worker Payment (pay)",
  revoke: "Owner Revoke Grant (revoke)",
  close: "Owner Close Mission (close)",
});

const KNOWN_ACTOR_KEYS = [
  "owner",
  "manager",
  "research",
  "vision",
  "vendor_research",
  "vendor_vision",
];

function fnv1a64Hex(input) {
  let hash = 0xcbf29ce484222325n;
  const mask64 = 0xffffffffffffffffn;
  const prime = 0x100000001b3n;
  const str = String(input);
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    hash ^= BigInt(code & 0xff);
    hash = (hash * prime) & mask64;
    hash ^= BigInt((code >> 8) & 0xff);
    hash = (hash * prime) & mask64;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * Resolves a known actor's configured alias or derives a deterministic unique alias
 * per address so distinct custom actors never collide on one manifest alias.
 * @param {string} addr
 * @param {Record<string, { alias?: string; address?: string }> | null | undefined} [actors]
 * @returns {string}
 */
export function resolveActorAlias(addr, actors) {
  if (actors && typeof actors === "object") {
    for (const key of KNOWN_ACTOR_KEYS) {
      const entry = actors[key];
      if (
        entry &&
        entry.address === addr &&
        typeof entry.alias === "string" &&
        entry.alias.trim().length > 0
      ) {
        return entry.alias;
      }
    }
  }
  if (typeof addr !== "string" || addr.trim().length === 0) {
    return "custom-unknown";
  }
  const trimmed = addr.trim();
  if (containsSecretShapedValue(trimmed)) {
    return "redacted-actor";
  }
  const digest = fnv1a64Hex(trimmed).slice(0, 12);
  if (isValidStrKey(trimmed, "account") || isValidStrKey(trimmed, "contract")) {
    return `custom-${trimmed.slice(0, 4).toLowerCase()}-${trimmed.slice(-4).toLowerCase()}-${digest}`;
  }
  return `custom-id-${digest}`;
}

/**
 * Returns a fixed static action label (never echoes user input strings).
 * @param {string | null | undefined} action
 * @returns {string}
 */
export function safeActionLabel(action) {
  if (typeof action === "string" && Object.hasOwn(SAFE_ACTION_LABELS, action)) {
    return SAFE_ACTION_LABELS[action];
  }
  return "Blocked Operation";
}

/**
 * Builds guaranteed secret-free Decision Log fields whenever secret-shaped input is detected.
 * @param {string | null | undefined} action
 */
export function buildRedactedSecretLogFields(action) {
  return Object.freeze({
    badgeText: "BLOCKED — SECRET INPUT REDACTED",
    actionLabel: safeActionLabel(action),
    actorLabel: "Secret Input Guard",
    sourceAccountLabel: "[REDACTED]",
    message:
      "Secret-shaped input (S... key, private key, or token) was blocked and never stored, logged, or exported.",
    affectedSummary: "Input redacted before evaluation",
  });
}

function checkStringSecret(str) {
  if (typeof str !== "string" || str.length === 0) return false;
  return (
    STELLAR_SEED_RE.test(str) ||
    PEM_KEY_RE.test(str) ||
    ENV_SECRET_RE.test(str) ||
    PROVIDER_TOKEN_RE.test(str) ||
    MNEMONIC_RE.test(str)
  );
}

/**
 * Recursively detects Stellar S... seeds, private keys, or provider token shapes
 * inside strings, arrays, or objects. Safe on G.../C... public keys and 64-hex hashes.
 * @param {unknown} value
 * @returns {boolean}
 */
export function containsSecretShapedValue(value) {
  const seen = new WeakSet();

  function walk(node) {
    if (typeof node === "string") {
      return checkStringSecret(node);
    }
    if (node === null || typeof node !== "object") {
      return false;
    }
    if (seen.has(node)) {
      return false;
    }
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        if (walk(item)) return true;
      }
      return false;
    }

    for (const [key, val] of Object.entries(node)) {
      if (checkStringSecret(key) || walk(val)) {
        return true;
      }
    }
    return false;
  }

  return walk(value);
}

function isEntityStrKey(val) {
  return isValidStrKey(val, "account") || isValidStrKey(val, "contract");
}

function parseStrictNonNegI128Stroops(stroopsVal) {
  if (typeof stroopsVal === "bigint") {
    return stroopsVal >= 0n && stroopsVal <= MAX_I128 ? stroopsVal : null;
  }
  if (typeof stroopsVal === "number") {
    if (!Number.isSafeInteger(stroopsVal) || stroopsVal < 0) return null;
    return BigInt(stroopsVal);
  }
  if (typeof stroopsVal === "string" && /^\d+$/.test(stroopsVal)) {
    const parsed = BigInt(stroopsVal);
    return parsed <= MAX_I128 ? parsed : null;
  }
  return null;
}

function areDefinedAmountFieldsConsistent(pairs) {
  const values = [];
  for (const [val, kind] of pairs) {
    if (val === undefined) continue;
    if (kind === "stroops") {
      const parsed = parseStrictNonNegI128Stroops(val);
      if (parsed === null) return false;
      values.push(parsed);
    } else {
      try {
        values.push(parseDecimalToStroops(val));
      } catch {
        return false;
      }
    }
  }
  if (values.length === 0) return false;
  return values.every((v) => v === values[0]);
}

function isValidDualAmountPair(stroopsVal, decVal) {
  return areDefinedAmountFieldsConsistent([
    [stroopsVal, "stroops"],
    [decVal, "decimal"],
  ]);
}

function isValidU64Field(val) {
  if (typeof val === "bigint") return val >= 0n && val <= MAX_U64;
  if (typeof val === "number") return Number.isSafeInteger(val) && val >= 0;
  if (typeof val === "string" && /^\d+$/.test(val)) {
    const parsed = BigInt(val);
    return parsed >= 0n && parsed <= MAX_U64;
  }
  return false;
}

function isOperationStructurallyClean(op) {
  if (!op || typeof op !== "object" || Array.isArray(op)) return false;
  if (typeof op.opId !== "string" || op.opId.trim().length === 0) return false;
  if (typeof op.action !== "string" || !SUPPORTED_ACTIONS.has(op.action)) return false;
  if (op.actorAlias !== undefined && (typeof op.actorAlias !== "string" || op.actorAlias.trim().length === 0)) {
    return false;
  }
  if (!isValidStrKey(op.sourceAccount, "account")) return false;
  if (op.contractId !== undefined && !isValidStrKey(op.contractId, "contract")) return false;
  if (op.networkPassphrase !== undefined && op.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
    return false;
  }
  if (op.timestamp !== undefined && !isValidU64Field(op.timestamp)) return false;

  if (op.action === "approve_pair" || op.action === "revoke_pair") {
    return isValidStrKey(op.agent ?? op.agentAddress, "account") && isEntityStrKey(op.vendor ?? op.vendorAddress);
  }
  if (op.action === "fund") {
    return isValidDualAmountPair(op.amountStroops, op.amount);
  }
  if (op.action === "grant") {
    const grantId = op.grantId ?? op.grant_id;
    return (
      isValidGrantId(grantId) &&
      isValidStrKey(op.agent ?? op.agentAddress, "account") &&
      isEntityStrKey(op.vendor ?? op.vendorAddress) &&
      isValidDualAmountPair(op.capStroops, op.cap) &&
      areDefinedAmountFieldsConsistent([
        [op.maxPerPaymentStroops, "stroops"],
        [op.max_per_payment_stroops, "stroops"],
        [op.maxPerPayment, "decimal"],
        [op.max_per_payment, "decimal"],
      ]) &&
      isValidU64Field(op.expiry)
    );
  }
  if (op.action === "pay") {
    return (
      isValidGrantId(op.grantId ?? op.grant_id) &&
      isValidInvoiceHex(op.invoiceId ?? op.invoice_id) &&
      isEntityStrKey(op.vendor ?? op.vendorAddress) &&
      isValidDualAmountPair(op.amountStroops, op.amount)
    );
  }
  if (op.action === "revoke") {
    return isValidGrantId(op.grantId ?? op.grant_id);
  }
  return true;
}

/**
 * Excludes ALL secret-shaped and structurally malformed entries even when
 * `includeRejected` is true.
 * @param {readonly import("./sandbox-export.d.ts").RecordedSandboxOp[]} recordedEntries
 * @param {{ includeRejected?: boolean }} [options]
 */
export function sanitizeExportableOperations(recordedEntries, { includeRejected = false } = {}) {
  const cleanEntries = [];
  let excludedSecretCount = 0;
  let excludedMalformedCount = 0;

  for (const entry of recordedEntries ?? []) {
    if (!entry || !entry.op) {
      if (includeRejected) excludedMalformedCount += 1;
      continue;
    }
    if (containsSecretShapedValue(entry.op)) {
      excludedSecretCount += 1;
      continue;
    }
    if (!entry.succeeded && !includeRejected) {
      continue;
    }
    if (!isOperationStructurallyClean(entry.op)) {
      excludedMalformedCount += 1;
      continue;
    }
    cleanEntries.push(entry);
  }

  return {
    entries: cleanEntries,
    operations: cleanEntries.map((entry) => entry.op),
    excludedSecretCount,
    excludedMalformedCount,
  };
}

/**
 * Compares UI sandbox final state, grants, clock, invariant, and recorded op decisions
 * against CLI/offline `simulateMissionPlan` replay output.
 * @param {import("./policy-engine.d.ts").SandboxState} uiState
 * @param {readonly import("./sandbox-export.d.ts").RecordedSandboxOp[]} sanitizedEntries
 * @param {import("./policy-engine.d.ts").PlanSimulationResult | null} replayResult
 */
export function compareSandboxAndReplayStates(uiState, sanitizedEntries, replayResult) {
  const mismatches = [];

  if (!replayResult || !replayResult.finalState) {
    mismatches.push(
      replayResult?.message
        ? `Replay failed before producing finalState: ${replayResult.message}`
        : "Replay produced no finalState.",
    );
    return { ok: false, mismatches };
  }

  const allEntriesSucceeded = (sanitizedEntries ?? []).every((entry) => entry.succeeded);
  if (allEntriesSucceeded && !replayResult.ok) {
    mismatches.push(`Replay returned ok=false: ${replayResult.message}`);
  }

  const fs = replayResult.finalState;
  const scalarChecks = [
    ["contractId", uiState.contractId, fs.contractId],
    ["assetContractId", uiState.assetContractId, fs.assetContractId],
    ["owner", uiState.owner, fs.owner],
    ["manager", uiState.manager, fs.manager],
    ["missionExpiry", uiState.missionExpiry, fs.missionExpiry],
    ["status", uiState.status, fs.status],
    ["funded", uiState.funded, fs.funded],
    ["spent", uiState.spent, fs.spent],
    ["unlocked", uiState.unlocked, fs.unlocked],
    ["activeAllocated", uiState.activeAllocated, fs.activeAllocated],
    ["refunded", uiState.refunded, fs.refunded],
    ["grantCount", uiState.grantCount, fs.grantCount],
    ["now", uiState.now, fs.now],
    ["invariantOk", uiState.invariantOk, fs.invariantOk],
  ];
  for (const [label, expected, actual] of scalarChecks) {
    if (expected !== actual) {
      mismatches.push(`${label} mismatch (UI=${String(expected)}, replay=${String(actual)})`);
    }
  }

  const pairKey = (p) => `${p.agent}=>${p.vendor}`;
  const uiPairs = [...uiState.approvedPairs].map(pairKey).sort();
  const fsPairs = [...fs.approvedPairs].map(pairKey).sort();
  if (JSON.stringify(uiPairs) !== JSON.stringify(fsPairs)) {
    mismatches.push(`approvedPairs mismatch (UI=${uiPairs.length}, replay=${fsPairs.length})`);
  }

  const uiInvoices = [...uiState.paidInvoices].sort();
  const fsInvoices = [...fs.paidInvoices].sort();
  if (JSON.stringify(uiInvoices) !== JSON.stringify(fsInvoices)) {
    mismatches.push(
      `paidInvoices mismatch (UI=${uiInvoices.length}, replay=${fsInvoices.length})`,
    );
  }

  if (uiState.grants.length !== fs.grants.length) {
    mismatches.push(
      `grants count mismatch (UI=${uiState.grants.length}, replay=${fs.grants.length})`,
    );
  } else {
    for (const uiGrant of uiState.grants) {
      const fsGrant = fs.grants.find((g) => g.grantId === uiGrant.grantId);
      if (!fsGrant) {
        mismatches.push(`missing grant '${uiGrant.grantId}' in replay finalState`);
        continue;
      }
      const uiView = computeGrantView(uiState, uiGrant);
      const fsView = computeGrantView(fs, fsGrant);
      if (
        uiGrant.agent !== fsGrant.agent ||
        uiGrant.vendor !== fsGrant.vendor ||
        uiGrant.cap !== fsGrant.cap ||
        uiGrant.spent !== fsGrant.spent ||
        uiGrant.maxPerPayment !== fsGrant.maxPerPayment ||
        uiGrant.expiry !== fsGrant.expiry ||
        uiGrant.revoked !== fsGrant.revoked ||
        uiView.computedStatus !== fsView.computedStatus ||
        uiView.pairApproved !== fsView.pairApproved
      ) {
        mismatches.push(
          `grant '${uiGrant.grantId}' diverged (UI status=${uiView.computedStatus}/cap=${uiGrant.cap}/max=${uiGrant.maxPerPayment}/spent=${uiGrant.spent}, replay status=${fsView.computedStatus}/cap=${fsGrant.cap}/max=${fsGrant.maxPerPayment}/spent=${fsGrant.spent})`,
        );
      }
    }
  }

  const expectedSteps = sanitizedEntries ?? [];
  if (replayResult.steps.length !== expectedSteps.length) {
    mismatches.push(
      `step count mismatch (expected=${expectedSteps.length}, replay=${replayResult.steps.length})`,
    );
  } else {
    for (let i = 0; i < expectedSteps.length; i += 1) {
      const recorded = expectedSteps[i];
      const step = replayResult.steps[i];
      if (recorded.succeeded !== step.ok) {
        mismatches.push(
          `step[${i}] outcome mismatch (UI succeeded=${recorded.succeeded}, replay ok=${step.ok})`,
        );
      }
      if (recorded.decision && !recorded.succeeded && !step.ok) {
        if (recorded.decision.errorKind !== step.errorKind) {
          mismatches.push(
            `step[${i}] errorKind mismatch (${recorded.decision.errorKind} vs ${step.errorKind})`,
          );
        }
        if (recorded.decision.localErrorCode !== step.localErrorCode) {
          mismatches.push(
            `step[${i}] localErrorCode mismatch (${recorded.decision.localErrorCode} vs ${step.localErrorCode})`,
          );
        }
        if (recorded.decision.contractError?.code !== step.contractError?.code) {
          mismatches.push(
            `step[${i}] contractError mismatch (#${recorded.decision.contractError?.code} vs #${step.contractError?.code})`,
          );
        }
      }
    }
  }

  return { ok: mismatches.length === 0, mismatches };
}

/**
 * Blocks Copy / Download release if manifest schema is invalid, any secret-shaped text
 * appears, or offline replay diverged from sandbox UI state.
 * @param {string} manifestText
 * @param {import("./policy-engine.d.ts").ManifestValidationResult | null} validation
 * @param {import("./policy-engine.d.ts").ExportedMissionManifest} [manifestObject]
 * @param {import("./sandbox-export.d.ts").ReplayComparisonResult} [replayComparison]
 */
export function guardManifestTextForRelease(
  manifestText,
  validation,
  manifestObject,
  replayComparison,
) {
  if (!validation || !validation.ok) {
    return {
      ok: false,
      reason: validation?.ok === false ? validation.message : "Manifest schema is invalid.",
    };
  }
  if (typeof manifestText !== "string" || manifestText.trim().length === 0) {
    return { ok: false, reason: "Manifest JSON text is empty." };
  }
  if (containsSecretShapedValue(manifestText) || (manifestObject && containsSecretShapedValue(manifestObject))) {
    return {
      ok: false,
      reason: "Blocked copy/download: secret-shaped content detected in manifest.",
    };
  }
  if (replayComparison && !replayComparison.ok) {
    return {
      ok: false,
      reason: `Blocked export: offline replay diverged from UI sandbox state (${replayComparison.mismatches[0] ?? "state mismatch"}).`,
    };
  }
  return { ok: true, reason: null };
}
