// Browser-safe export sanitization, secret redaction, and full replay comparison helpers.

import {
  MAX_GRANTS,
  TESTNET_NETWORK_PASSPHRASE,
  computeGrantView,
  evaluateOperation,
  formatStroopsToDecimal,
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

function makeFreshProbeInvoice(paidInvoices, invoiceSeq, salt) {
  let attempt = 0;
  while (attempt < 200) {
    const base = `float402-probe-${invoiceSeq}-${salt}-${attempt}`;
    const hex = [
      fnv1a64Hex(`${base}:0`),
      fnv1a64Hex(`${base}:1`),
      fnv1a64Hex(`${base}:2`),
      fnv1a64Hex(`${base}:3`),
    ].join("");
    if (!paidInvoices.includes(hex)) {
      return hex;
    }
    attempt += 1;
  }
  return makeZeroCollisionFallbackHex(invoiceSeq, salt);
}

function makeZeroCollisionFallbackHex(invoiceSeq, salt) {
  let hex = "";
  for (let i = 0; i < 32; i += 1) {
    const byte = (0x5a * 29 + (invoiceSeq + salt + 999) * 17 + i * 13) & 0xff;
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

function nextUniqueProbeGrantId(grants, nextOpSeq, prefix = "sybil") {
  let n = nextOpSeq;
  while (grants.some((g) => g.grantId === `${prefix}_${n}`)) {
    n += 1;
  }
  return `${prefix}_${n}`;
}

function minBigInt(...vals) {
  return vals.reduce((acc, v) => (v < acc ? v : acc));
}

function dryRunBatch(initialState, items) {
  let cur = initialState;
  const outcomes = [];
  for (const item of items) {
    const dec = evaluateOperation(cur, item.op, { now: cur.now });
    outcomes.push(dec);
    if (dec.ok) {
      cur = dec.state;
    }
  }
  return { finalState: cur, outcomes };
}

/**
 * Computes a precondition-verified, dry-run-checked 1-click probe plan for MissionSandbox.
 * Never returns a batch that performs unintended prep spending or contradicts contract rules.
 * @param {import("./sandbox-export.d.ts").SandboxProbeId} probeId
 * @param {import("./policy-engine.d.ts").SandboxState} state
 * @param {Record<string, { readonly alias: string; readonly address: string }>} actors
 * @param {{ readonly invoiceSeq?: number; readonly nextOpSeq?: number }} [options]
 * @returns {import("./sandbox-export.d.ts").PlannedProbeResult}
 */
export function planSandboxProbe(probeId, state, actors, options = {}) {
  const invoiceSeq = typeof options?.invoiceSeq === "number" ? options.invoiceSeq : 1;
  const nextOpSeq = typeof options?.nextOpSeq === "number" ? options.nextOpSeq : 1;
  const views = state.grants.map((g) => computeGrantView(state, g));

  const requireActiveMission = (actionLabel) => {
    if (state.status !== 1) {
      return {
        ready: false,
        actionLabel,
        summaryHint: `Precondition not met: mission status is ${state.status === 2 ? "CLOSED" : "UNFUNDED"} (requires ACTIVE).`,
        reason: `Mission status is ${state.status === 2 ? "CLOSED" : "UNFUNDED"} (${state.status}); this probe requires an ACTIVE (1) mission before expiry.`,
      };
    }
    if (state.now >= state.missionExpiry) {
      return {
        ready: false,
        actionLabel,
        summaryHint: "Precondition not met: simulated clock is at/past missionExpiry (#5).",
        reason: "Simulated clock has reached missionExpiry; any payment or grant operation would stop at #5 MissionExpired instead of the target rule.",
      };
    }
    return null;
  };

  if (probeId === "valid_payment") {
    const actionLabel = "Valid Payment (OK)";
    const gate = requireActiveMission(actionLabel);
    if (gate) return gate;

    const activeViews = views.filter(
      (gv) =>
        gv.computedStatus === 0 &&
        gv.pairApproved &&
        gv.remaining > 0n &&
        gv.maxPerPayment > 0n,
    );
    const target = activeViews.find((gv) => gv.grantId === "research") ?? activeViews[0];
    if (!target) {
      return {
        ready: false,
        actionLabel,
        summaryHint: "Precondition not met: no active pair-approved grant with remaining > 0.",
        reason: "No active, unexpired, pair-approved grant has remaining balance > 0. Fund/allocate or re-approve a paused pair first.",
      };
    }

    const payAmt = minBigInt(1_200_000n, target.remaining, target.maxPerPayment);
    const amtText = formatStroopsToDecimal(payAmt);
    const op = {
      action: "pay",
      sourceAccount: target.agent,
      grantId: target.grantId,
      vendor: target.vendor,
      invoiceId: makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 10),
      amount: amtText,
    };
    const batch = [
      {
        label: `Probe: Valid Payment '${target.grantId}' (${amtText} USDC)`,
        attemptedAmountText: amtText,
        op,
      },
    ];
    const check = dryRunBatch(state, batch);
    if (!check.outcomes[0]?.ok) {
      return {
        ready: false,
        actionLabel,
        summaryHint: "Precondition not met in current state.",
        reason: check.outcomes[0]?.message ?? "Valid payment dry-run did not succeed.",
      };
    }
    return {
      ready: true,
      actionLabel,
      summaryHint: `Pays ${amtText} from '${target.grantId}' to approved vendor -> OK`,
      expectedOutcome: "OK",
      batch,
    };
  }

  if (probeId === "wrong_vendor") {
    const actionLabel = "Wrong Vendor (#13 InvalidVendor)";
    const gate = requireActiveMission(actionLabel);
    if (gate) return gate;

    const candidates = [
      ...views.filter((gv) => gv.computedStatus === 0 && gv.pairApproved),
      ...views.filter((gv) => !gv.revoked && state.now < gv.expiry),
    ];
    const candidateVendors = Array.from(
      new Set([
        actors?.vendor_vision?.address,
        actors?.vendor_research?.address,
        ...state.approvedPairs.map((p) => p.vendor),
        ...state.grants.map((g) => g.vendor),
      ].filter((v) => typeof v === "string" && (isValidStrKey(v, "account") || isValidStrKey(v, "contract")))),
    );

    for (const target of candidates) {
      const wrongVendor = candidateVendors.find((v) => v !== target.vendor);
      if (!wrongVendor) continue;
      const amtText = formatStroopsToDecimal(
        target.maxPerPayment >= 500_000n ? 500_000n : 1n,
      );
      const batch = [
        {
          label: `Probe: Wrong Vendor '${target.grantId}' (#13 InvalidVendor)`,
          attemptedAmountText: amtText,
          op: {
            action: "pay",
            sourceAccount: target.agent,
            grantId: target.grantId,
            vendor: wrongVendor,
            invoiceId: makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 100),
            amount: amtText,
          },
        },
      ];
      const check = dryRunBatch(state, batch);
      if (!check.outcomes[0]?.ok && check.outcomes[0]?.contractError?.code === 13) {
        return {
          ready: true,
          actionLabel,
          summaryHint: `Agent '${target.grantId}' pays unbound vendor -> Contract Rule #13`,
          expectedOutcome: "#13 InvalidVendor",
          batch,
        };
      }
    }

    return {
      ready: false,
      actionLabel,
      summaryHint: "Precondition not met: requires an unrevoked, unexpired grant and distinct vendor.",
      reason: "No unrevoked, unexpired grant with a distinct alternate vendor is available to trigger #13 InvalidVendor.",
    };
  }

  if (probeId === "exceeds_max_per_tx") {
    const actionLabel = "Exceeds Max/Tx (#14 ExceedsMaxPerPayment)";
    const gate = requireActiveMission(actionLabel);
    if (gate) return gate;

    const candidates = views.filter(
      (gv) => !gv.revoked && state.now < gv.expiry && gv.pairApproved,
    );
    const ordered = [
      ...candidates.filter((gv) => gv.computedStatus === 0),
      ...candidates.filter((gv) => gv.computedStatus !== 0),
    ];
    for (const target of ordered) {
      const overMax = target.maxPerPayment + 100_000n;
      if (overMax > MAX_I128) continue;
      const overMaxText = formatStroopsToDecimal(overMax);
      const batch = [
        {
          label: `Probe: Exceeds Max / Tx '${target.grantId}' (#14 ExceedsMaxPerPayment)`,
          attemptedAmountText: overMaxText,
          op: {
            action: "pay",
            sourceAccount: target.agent,
            grantId: target.grantId,
            vendor: target.vendor,
            invoiceId: makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 101),
            amount: overMaxText,
          },
        },
      ];
      const check = dryRunBatch(state, batch);
      if (!check.outcomes[0]?.ok && check.outcomes[0]?.contractError?.code === 14) {
        return {
          ready: true,
          actionLabel,
          summaryHint: `Attempts ${overMaxText} (> ${formatStroopsToDecimal(target.maxPerPayment)} max/tx) on '${target.grantId}' -> #14`,
          expectedOutcome: "#14 ExceedsMaxPerPayment",
          batch,
        };
      }
    }

    return {
      ready: false,
      actionLabel,
      summaryHint: "Precondition not met: requires an unrevoked, unexpired pair-approved grant.",
      reason: "No unrevoked, unexpired, pair-approved grant is available to reach #14 ExceedsMaxPerPayment.",
    };
  }

  if (probeId === "exceeds_remaining_cap") {
    const actionLabel = "Exceeds Remaining Cap (#15 ExceedsGrantRemaining)";
    const gate = requireActiveMission(actionLabel);
    if (gate) return gate;

    const candidates = views.filter(
      (gv) =>
        !gv.revoked &&
        state.now < gv.expiry &&
        gv.pairApproved &&
        gv.maxPerPayment >= 1n,
    );

    // Priority 1: grant where remaining < maxPerPayment directly (prefer remaining > 0)
    const directCandidates = [
      ...candidates.filter((gv) => gv.remaining > 0n && gv.remaining < gv.maxPerPayment),
      ...candidates.filter((gv) => gv.remaining === 0n && gv.remaining < gv.maxPerPayment),
    ];
    for (const target of directCandidates) {
      const attemptText = formatStroopsToDecimal(target.maxPerPayment);
      const batch = [
        {
          label: `Probe: Exceeds Remaining Cap '${target.grantId}' (#15 ExceedsGrantRemaining)`,
          attemptedAmountText: attemptText,
          op: {
            action: "pay",
            sourceAccount: target.agent,
            grantId: target.grantId,
            vendor: target.vendor,
            invoiceId: makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 102),
            amount: attemptText,
          },
        },
      ];
      const check = dryRunBatch(state, batch);
      if (!check.outcomes[0]?.ok && check.outcomes[0]?.contractError?.code === 15) {
        return {
          ready: true,
          actionLabel,
          summaryHint: `Pays ${attemptText} against ${formatStroopsToDecimal(target.remaining)} remaining on '${target.grantId}' -> #15`,
          expectedOutcome: "#15 ExceedsGrantRemaining",
          batch,
        };
      }
    }

    // Priority 2: single prep payment + #15 probe (only possible when remaining < 2 * maxPerPayment)
    const prepCandidates = candidates.filter(
      (gv) =>
        gv.computedStatus === 0 &&
        gv.remaining >= gv.maxPerPayment &&
        gv.remaining < gv.maxPerPayment * 2n,
    );
    for (const target of prepCandidates) {
      const minNeeded = target.remaining - target.maxPerPayment + 1n;
      const preferredTargetRem =
        target.maxPerPayment > 500_000n ? target.maxPerPayment - 500_000n : target.maxPerPayment / 2n;
      let stepAmount = target.remaining - preferredTargetRem;
      if (stepAmount < minNeeded) stepAmount = minNeeded;
      if (stepAmount > target.maxPerPayment) stepAmount = target.maxPerPayment;
      if (stepAmount <= 0n) continue;

      const stepText = formatStroopsToDecimal(stepAmount);
      const attemptText = formatStroopsToDecimal(target.maxPerPayment);
      const batch = [
        {
          label: `Prep Step: Pay ${stepText} on '${target.grantId}' so remaining < max/tx`,
          attemptedAmountText: stepText,
          op: {
            action: "pay",
            sourceAccount: target.agent,
            grantId: target.grantId,
            vendor: target.vendor,
            invoiceId: makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 103),
            amount: stepText,
          },
        },
        {
          label: `Probe: Exceeds Remaining Cap '${target.grantId}' (#15 ExceedsGrantRemaining)`,
          attemptedAmountText: attemptText,
          op: {
            action: "pay",
            sourceAccount: target.agent,
            grantId: target.grantId,
            vendor: target.vendor,
            invoiceId: makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 104),
            amount: attemptText,
          },
        },
      ];
      const check = dryRunBatch(state, batch);
      if (
        check.outcomes[0]?.ok === true &&
        check.outcomes[1]?.ok === false &&
        check.outcomes[1]?.contractError?.code === 15
      ) {
        return {
          ready: true,
          actionLabel,
          summaryHint: `Prep ${stepText} + probe ${attemptText} on '${target.grantId}' -> #15`,
          expectedOutcome: "#15 ExceedsGrantRemaining",
          batch,
        };
      }
    }

    return {
      ready: false,
      actionLabel,
      summaryHint:
        "Precondition not met: requires a pair-approved grant with remaining < max/tx (or < 2 × max/tx for 1 prep tx).",
      reason:
        "No unrevoked, unexpired, pair-approved grant can reach #15 in <= 1 prep payment (either remaining >= 2 × max/tx or no eligible active grant exists). Zero virtual spend executed.",
    };
  }

  if (probeId === "duplicate_invoice") {
    const actionLabel = "Duplicate Invoice ID (#16 InvoiceAlreadyPaid)";
    const gate = requireActiveMission(actionLabel);
    if (gate) return gate;

    const activeCandidates = views.filter(
      (gv) =>
        gv.computedStatus === 0 &&
        gv.pairApproved &&
        gv.remaining >= 1n &&
        gv.maxPerPayment >= 1n,
    );

    // Priority 1: reuse an already-paid invoice directly (0 prep spending)
    if (state.paidInvoices.length > 0) {
      const existingInv = state.paidInvoices[0];
      for (const target of activeCandidates) {
        const payAmt = minBigInt(500_000n, target.remaining, target.maxPerPayment);
        const amtText = formatStroopsToDecimal(payAmt);
        const batch = [
          {
            label: `Probe: Duplicate Invoice ID on '${target.grantId}' (#16 InvoiceAlreadyPaid)`,
            attemptedAmountText: amtText,
            op: {
              action: "pay",
              sourceAccount: target.agent,
              grantId: target.grantId,
              vendor: target.vendor,
              invoiceId: existingInv,
              amount: amtText,
            },
          },
        ];
        const check = dryRunBatch(state, batch);
        if (!check.outcomes[0]?.ok && check.outcomes[0]?.contractError?.code === 16) {
          return {
            ready: true,
            actionLabel,
            summaryHint: `Replays paid invoice (${existingInv.slice(0, 8)}…) on '${target.grantId}' -> #16`,
            expectedOutcome: "#16 InvoiceAlreadyPaid",
            batch,
          };
        }
      }
    }

    // Priority 2: single grant that cleanly supports 2 non-zero payments within remaining & maxPerPayment
    const twoPayGrants = [
      ...activeCandidates.filter((gv) => gv.remaining >= 1_000_000n && gv.maxPerPayment >= 500_000n),
      ...activeCandidates.filter((gv) => gv.remaining >= 2n),
    ];
    for (const target of twoPayGrants) {
      const halfRem = target.remaining / 2n;
      const payAmt = minBigInt(500_000n, target.maxPerPayment, halfRem);
      if (payAmt <= 0n) continue;
      const amtText = formatStroopsToDecimal(payAmt);
      const freshInv = makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 200);
      const batch = [
        {
          label: `Prep Step: Pay ${amtText} on '${target.grantId}' (records invoice)`,
          attemptedAmountText: amtText,
          op: {
            action: "pay",
            sourceAccount: target.agent,
            grantId: target.grantId,
            vendor: target.vendor,
            invoiceId: freshInv,
            amount: amtText,
          },
        },
        {
          label: `Probe: Replay Same Invoice on '${target.grantId}' (#16 InvoiceAlreadyPaid)`,
          attemptedAmountText: amtText,
          op: {
            action: "pay",
            sourceAccount: target.agent,
            grantId: target.grantId,
            vendor: target.vendor,
            invoiceId: freshInv,
            amount: amtText,
          },
        },
      ];
      const check = dryRunBatch(state, batch);
      if (
        check.outcomes[0]?.ok === true &&
        check.outcomes[1]?.ok === false &&
        check.outcomes[1]?.contractError?.code === 16
      ) {
        return {
          ready: true,
          actionLabel,
          summaryHint: `Pays ${amtText} on '${target.grantId}' then replays same invoice -> #16`,
          expectedOutcome: "#16 InvoiceAlreadyPaid",
          batch,
        };
      }
    }

    // Priority 3: cross-grant replay when two distinct grants each have >= 1 stroop remaining
    if (activeCandidates.length >= 2) {
      const g1 = activeCandidates[0];
      const g2 = activeCandidates[1];
      const amt1Text = formatStroopsToDecimal(minBigInt(500_000n, g1.remaining, g1.maxPerPayment));
      const amt2Text = formatStroopsToDecimal(minBigInt(500_000n, g2.remaining, g2.maxPerPayment));
      const freshInv = makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 201);
      const batch = [
        {
          label: `Prep Step: Pay ${amt1Text} on '${g1.grantId}' (records invoice)`,
          attemptedAmountText: amt1Text,
          op: {
            action: "pay",
            sourceAccount: g1.agent,
            grantId: g1.grantId,
            vendor: g1.vendor,
            invoiceId: freshInv,
            amount: amt1Text,
          },
        },
        {
          label: `Probe: Replay Invoice on '${g2.grantId}' (#16 InvoiceAlreadyPaid)`,
          attemptedAmountText: amt2Text,
          op: {
            action: "pay",
            sourceAccount: g2.agent,
            grantId: g2.grantId,
            vendor: g2.vendor,
            invoiceId: freshInv,
            amount: amt2Text,
          },
        },
      ];
      const check = dryRunBatch(state, batch);
      if (
        check.outcomes[0]?.ok === true &&
        check.outcomes[1]?.ok === false &&
        check.outcomes[1]?.contractError?.code === 16
      ) {
        return {
          ready: true,
          actionLabel,
          summaryHint: `Pays '${g1.grantId}' then replays same invoice on '${g2.grantId}' -> #16`,
          expectedOutcome: "#16 InvoiceAlreadyPaid",
          batch,
        };
      }
    }

    return {
      ready: false,
      actionLabel,
      summaryHint:
        "Precondition not met: requires a paid invoice or active grant balance for two valid payments.",
      reason:
        "No previously paid invoice exists and no active pair-approved grant has enough remaining balance for both the recording payment and replay without violating #15. Zero prep spend executed.",
    };
  }

  if (probeId === "revoked_or_unapproved_pair") {
    const actionLabel = "Revoked / Unapproved Pair (#21 PairNotApproved)";
    const gate = requireActiveMission(actionLabel);
    if (gate) return gate;

    // Priority 1: pay against an already-paused grant (!pairApproved)
    const pausedCandidates = views.filter(
      (gv) => !gv.pairApproved && !gv.revoked && state.now < gv.expiry && gv.maxPerPayment >= 1n,
    );
    for (const pausedGrant of pausedCandidates) {
      const amtStroops =
        pausedGrant.remaining > 0n
          ? minBigInt(500_000n, pausedGrant.remaining, pausedGrant.maxPerPayment)
          : minBigInt(500_000n, pausedGrant.maxPerPayment);
      const amtText = formatStroopsToDecimal(amtStroops);
      const batch = [
        {
          label: `Probe: Pay on Paused Pair '${pausedGrant.grantId}' (#21 PairNotApproved)`,
          attemptedAmountText: amtText,
          op: {
            action: "pay",
            sourceAccount: pausedGrant.agent,
            grantId: pausedGrant.grantId,
            vendor: pausedGrant.vendor,
            invoiceId: makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 300),
            amount: amtText,
          },
        },
      ];
      const check = dryRunBatch(state, batch);
      if (!check.outcomes[0]?.ok && check.outcomes[0]?.contractError?.code === 21) {
        return {
          ready: true,
          actionLabel,
          summaryHint: `Pays on paused pair for '${pausedGrant.grantId}' -> Contract Rule #21`,
          expectedOutcome: "#21 PairNotApproved",
          batch,
        };
      }
    }

    // Priority 2: find a valid unapproved (agent, vendor) pair dynamically via dry-run
    if (state.grantCount < MAX_GRANTS) {
      const candidateAgents = Array.from(
        new Set(
          [
            actors?.research?.address,
            actors?.vision?.address,
            ...state.grants.map((g) => g.agent),
            ...state.approvedPairs.map((p) => p.agent),
          ].filter((a) => isValidStrKey(a, "account")),
        ),
      );
      const candidateVendors = Array.from(
        new Set(
          [
            actors?.vendor_vision?.address,
            actors?.vendor_research?.address,
            ...state.grants.map((g) => g.vendor),
            ...state.approvedPairs.map((p) => p.vendor),
          ].filter((v) => isValidStrKey(v, "account") || isValidStrKey(v, "contract")),
        ),
      );
      const grantId = nextUniqueProbeGrantId(state.grants, nextOpSeq, "sybil");
      const probeExpiry =
        state.missionExpiry > state.now ? String(state.missionExpiry) : String(state.now + 3600n);

      for (const agent of candidateAgents) {
        for (const vendor of candidateVendors) {
          if (state.approvedPairs.some((p) => p.agent === agent && p.vendor === vendor)) {
            continue;
          }
          const batch = [
            {
              label: `Probe: Unapproved Pair Grant (${agent.slice(0, 6)}… -> ${vendor.slice(0, 6)}…, #21 PairNotApproved)`,
              attemptedAmountText: "0.10",
              op: {
                action: "grant",
                sourceAccount: state.manager,
                grantId,
                agent,
                vendor,
                cap: "0.10",
                maxPerPayment: "0.10",
                expiry: probeExpiry,
              },
            },
          ];
          const check = dryRunBatch(state, batch);
          if (!check.outcomes[0]?.ok && check.outcomes[0]?.contractError?.code === 21) {
            return {
              ready: true,
              actionLabel,
              summaryHint: `Manager delegates unapproved pair -> Contract Rule #21`,
              expectedOutcome: "#21 PairNotApproved",
              batch,
            };
          }
        }
      }
    }

    return {
      ready: false,
      actionLabel,
      summaryHint:
        "Precondition not met: all known pairs are approved and no paused grant exists.",
      reason:
        state.grantCount >= MAX_GRANTS
          ? "MAX_GRANTS (32) reached and no paused grant exists; revoke a pair in Tier 1 to test #21 via pay()."
          : "All known (agent, vendor) combinations are already approved and no paused grant exists. Revoke a pair in Tier 1 before probing #21 so no real grant is allocated.",
    };
  }

  if (probeId === "wrong_actor") {
    const actionLabel = "Wrong Actor (LOCAL_WRONG_ACTOR)";
    const batch = [
      {
        label: "Probe: Manager Calls close() (LOCAL_WRONG_ACTOR)",
        op: {
          action: "close",
          sourceAccount: state.manager,
        },
      },
    ];
    const check = dryRunBatch(state, batch);
    if (
      !check.outcomes[0]?.ok &&
      check.outcomes[0]?.localErrorCode === "LOCAL_WRONG_ACTOR"
    ) {
      return {
        ready: true,
        actionLabel,
        summaryHint: "Local Planner Guard (NOT contract error) — Manager calls close()",
        expectedOutcome: "LOCAL_WRONG_ACTOR",
        batch,
      };
    }
    return {
      ready: false,
      actionLabel,
      summaryHint: "Precondition not met: Manager address matches Owner.",
      reason: "Manager signature guard did not trigger LOCAL_WRONG_ACTOR.",
    };
  }

  if (probeId === "post_close_vs_missing_grant") {
    const actionLabel = "Post-Close / Non-Active (#4 vs #9)";
    const batch = [];
    if (state.status === 1) {
      batch.push({
        label: "Close Mission (for post-close #4 vs #9 probe)",
        op: {
          action: "close",
          sourceAccount: state.owner,
        },
      });
    }

    const existing = views[0];
    if (existing) {
      const amtText = formatStroopsToDecimal(
        existing.maxPerPayment >= 500_000n ? 500_000n : existing.maxPerPayment > 0n ? existing.maxPerPayment : 1n,
      );
      batch.push({
        label: `Probe: ${state.status === 1 ? "Post-Close" : "Non-Active"} Existing Grant '${existing.grantId}' Pay (#4 MissionNotActive)`,
        attemptedAmountText: amtText,
        op: {
          action: "pay",
          sourceAccount: existing.agent,
          grantId: existing.grantId,
          vendor: existing.vendor,
          invoiceId: makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 400),
          amount: amtText,
        },
      });
    } else {
      const grantId = nextUniqueProbeGrantId(state.grants, nextOpSeq, "post_close_probe");
      batch.push({
        label: "Probe: Non-Active Grant Allocation (#4 MissionNotActive)",
        attemptedAmountText: "0.10",
        op: {
          action: "grant",
          sourceAccount: state.manager,
          grantId,
          agent: actors.research.address,
          vendor: actors.vendor_research.address,
          cap: "0.10",
          maxPerPayment: "0.10",
          expiry: String(state.missionExpiry > state.now ? state.missionExpiry : state.now + 3600n),
        },
      });
    }

    let missingGrantId = "missing_grant_id";
    while (state.grants.some((g) => g.grantId === missingGrantId)) {
      missingGrantId = `${missingGrantId}_x`;
    }
    batch.push({
      label: "Probe: Missing Grant Pay (#9 GrantNotFound checked before #4)",
      attemptedAmountText: "0.05",
      op: {
        action: "pay",
        sourceAccount: actors.research.address,
        grantId: missingGrantId,
        vendor: actors.vendor_research.address,
        invoiceId: makeFreshProbeInvoice(state.paidInvoices, invoiceSeq, 401),
        amount: "0.05",
      },
    });

    const check = dryRunBatch(state, batch);
    const tailOffset = state.status === 1 ? 1 : 0;
    const closeOk = state.status !== 1 || check.outcomes[0]?.ok === true;
    const code4Ok = check.outcomes[tailOffset]?.contractError?.code === 4;
    const code9Ok = check.outcomes[tailOffset + 1]?.contractError?.code === 9;
    if (closeOk && code4Ok && code9Ok) {
      return {
        ready: true,
        actionLabel,
        summaryHint:
          state.status === 1
            ? "Closes mission, then existing → #4 MissionNotActive & missing → #9 GrantNotFound"
            : "Existing → #4 MissionNotActive & missing → #9 GrantNotFound",
        expectedOutcome: "#4 & #9",
        batch,
      };
    }

    return {
      ready: false,
      actionLabel,
      summaryHint: "Precondition not met for #4/#9 sequence.",
      reason: "Could not verify post-close #4 MissionNotActive and #9 GrantNotFound sequence.",
    };
  }

  return {
    ready: false,
    actionLabel: "Unknown Probe",
    summaryHint: "Unknown probe identifier.",
    reason: `Unknown probe identifier: ${String(probeId)}`,
  };
}
