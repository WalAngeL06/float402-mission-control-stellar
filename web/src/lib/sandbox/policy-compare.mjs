// Pure browser-safe Policy A vs Policy B comparison model for Float402 MissionVault v2.
// Reuses policy-engine.mjs exclusively: zero Node built-ins, zero external SDKs, zero float math.
// MODEL / SIMULATION ONLY: never mutates caller inputs, active /sandbox state, or on-chain state.

import {
  computeAccountingInvariant,
  createSandboxState,
  evaluateOperation,
  formatStroopsToDecimal,
  parseDecimalToStroops,
} from "./policy-engine.mjs";

export const POLICY_COMPARE_DISCLAIMER =
  "MODEL / SIMULATION ONLY — Evaluates Policy A vs Policy B independently on fresh immutable local SandboxStates. Never mutates the active /sandbox session, Soroban RPC state, or on-chain balances.";

export const POLICY_COMPARE_PRESETS = Object.freeze([
  Object.freeze({
    id: "strict_vs_permissive_max_tx",
    title: "Strict Max/Tx 0.15 vs Permissive 0.30",
    shortLabel: "Max/Tx 0.15 vs 0.30",
    description:
      "Identical 0.40/0.30 caps; Policy A limits per-payment ceiling to 0.15 USDC while Policy B allows 0.30 USDC per payment.",
  }),
  Object.freeze({
    id: "revoked_vs_active_vision_pair",
    title: "Revoked Vision Pair vs Active Pair",
    shortLabel: "Revoked Pair vs Active",
    description:
      "Policy A pauses the (vision, vendor_vision) allowlist pair after grant allocation (#21 PairNotApproved), while Policy B keeps both pairs active.",
  }),
  Object.freeze({
    id: "tight_vs_expanded_cap",
    title: "Tight Cap 0.20 vs Expanded Cap 0.40",
    shortLabel: "Cap 0.20 vs 0.40",
    description:
      "Same 0.20 per-tx limit; Policy A caps Research at 0.20 USDC (#15 ExceedsGrantRemaining on follow-up pay) while Policy B allocates 0.40 USDC.",
  }),
]);

const STELLAR_SEED_RE = /(?:^|[^A-Z2-7])S[A-Z2-7]{55}(?:$|[^A-Z2-7])/;
const STELLAR_SEED_WORD_RE = /\bS[A-Z2-7]{55}\b/;
const PEM_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i;
const ENV_SECRET_RE =
  /\b(?:PRIVATE_KEY|SECRET_KEY|STELLAR_SECRET|OWNER_SECRET|MANAGER_SECRET|WORKER_SECRET|SEED_PHRASE|MNEMONIC|SYNTHETIC_SEED|TEST_SEED)\s*[:=]/i;
const SYNTHETIC_SEED_MARKER_RE =
  /(?:^|[^A-Za-z0-9])(?:SYNTHETIC[_ -]?SEED|SEED[_ -]?PHRASE|MNEMONIC[_ -]?PHRASE|SECRET[_ -]?SEED|TEST[_ -]?SECRET[_ -]?KEY|STELLAR[_ -]?SECRET[_ -]?KEY|MOCK[_ -]?SECRET|SYNTHETIC[_ -]?SECRET)(?:[^A-Za-z0-9]|$)/i;
const PROVIDER_TOKEN_RE =
  /\b(?:ghp_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|gh[ours]_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z-]{10,})\b/;
const MNEMONIC_RE = /\b(?:mnemonic|seed\s*phrase)\b[^a-z0-9]{0,12}(?:[a-z]{2,}\s+){11,}/i;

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

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkStringForSecret(str) {
  if (typeof str !== "string" || str.length === 0) return false;
  return (
    STELLAR_SEED_RE.test(str) ||
    STELLAR_SEED_WORD_RE.test(str) ||
    PEM_KEY_RE.test(str) ||
    ENV_SECRET_RE.test(str) ||
    SYNTHETIC_SEED_MARKER_RE.test(str) ||
    PROVIDER_TOKEN_RE.test(str) ||
    MNEMONIC_RE.test(str)
  );
}

/**
 * Recursively detects Stellar S... seeds, PEM private keys, env secrets, synthetic seed markers, or token strings.
 * @param {unknown} value
 * @returns {boolean}
 */
export function containsSecretShapedValue(value) {
  const seen = new WeakSet();

  function walk(node) {
    if (typeof node === "string") {
      return checkStringForSecret(node);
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
      if (FORBIDDEN_SECRET_KEY_NAMES.has(key.toLowerCase()) || checkStringForSecret(key) || walk(val)) {
        return true;
      }
    }
    return false;
  }

  return walk(value);
}

function assertNoSecret(value, contextLabel) {
  if (containsSecretShapedValue(value)) {
    throw new Error(
      `SECRET_GUARD_BLOCKED: Secret-shaped string (S... seed, private key, or token) rejected in ${contextLabel}.`,
    );
  }
}

function parseStrictStroopsOrDecimal(rawStroops, rawDecimal, fieldName, { required = true } = {}) {
  const hasStroops = rawStroops !== undefined;
  const hasDecimal = rawDecimal !== undefined;

  if (!hasStroops && !hasDecimal) {
    if (!required) return undefined;
    throw new Error(`LOCAL_INVALID_AMOUNT: Missing ${fieldName}.`);
  }

  let stroopsVal = null;
  if (hasStroops) {
    if (typeof rawStroops === "bigint") {
      stroopsVal = parseDecimalToStroops(rawStroops);
    } else if (typeof rawStroops === "string") {
      if (!/^\d+$/.test(rawStroops)) {
        throw new Error(
          `LOCAL_INVALID_AMOUNT: ${fieldName} stroops string must contain unsigned digits only.`,
        );
      }
      stroopsVal = parseDecimalToStroops(BigInt(rawStroops));
    } else {
      throw new Error(
        `LOCAL_INVALID_AMOUNT: ${fieldName} requires bigint or digit string stroops (JS number floats rejected).`,
      );
    }
  }

  let decimalVal = null;
  if (hasDecimal) {
    if (typeof rawDecimal !== "string") {
      throw new Error(
        `LOCAL_INVALID_AMOUNT: ${fieldName} decimal amount must be a 7-decimal string.`,
      );
    }
    decimalVal = parseDecimalToStroops(rawDecimal);
  }

  if (stroopsVal !== null && decimalVal !== null && stroopsVal !== decimalVal) {
    throw new Error(
      `LOCAL_INVALID_AMOUNT: ${fieldName} stroops (${stroopsVal.toString()}) contradicts decimal (${decimalVal.toString()}).`,
    );
  }

  return stroopsVal ?? decimalVal;
}

function formatDecisionErrorCode(decision) {
  if (decision.ok) return null;
  if (decision.errorKind === "contract_rule" && decision.contractError) {
    return `#${decision.contractError.code} ${decision.contractError.name}`;
  }
  return decision.localErrorCode ?? "LOCAL_ERROR";
}

function pairKey(agent, vendor) {
  return `${agent}=>${vendor}`;
}

function parseStrictBoolean(rawVal, defaultVal, fieldName) {
  if (rawVal === undefined) return defaultVal;
  if (typeof rawVal !== "boolean") {
    throw new Error(`LOCAL_MALFORMED_POLICY: ${fieldName} must be a boolean.`);
  }
  return rawVal;
}

function parseStrictTimestampBigInt(rawVal, fieldName) {
  if (typeof rawVal === "bigint") {
    if (rawVal < 0n) {
      throw new Error(`LOCAL_INVALID_TIMESTAMP: ${fieldName} must be non-negative.`);
    }
    return rawVal;
  }
  if (typeof rawVal === "number") {
    if (!Number.isSafeInteger(rawVal) || rawVal < 0) {
      throw new Error(`LOCAL_INVALID_TIMESTAMP: ${fieldName} must be a non-negative integer.`);
    }
    return BigInt(rawVal);
  }
  if (typeof rawVal === "string" && /^\d+$/.test(rawVal)) {
    return BigInt(rawVal);
  }
  throw new Error(`LOCAL_INVALID_TIMESTAMP: ${fieldName} must be an unsigned integer timestamp.`);
}

function normalizePolicyConfig(rawPolicy, policyName, defaultExpiry) {
  if (!isRecord(rawPolicy)) {
    throw new Error(`LOCAL_MALFORMED_POLICY: ${policyName} must be an object.`);
  }
  if (typeof rawPolicy.label !== "string" || rawPolicy.label.trim().length === 0) {
    throw new Error(`LOCAL_MALFORMED_POLICY: ${policyName}.label must be a non-empty string.`);
  }
  if (!Array.isArray(rawPolicy.grants)) {
    throw new Error(`LOCAL_MALFORMED_POLICY: ${policyName}.grants must be an array.`);
  }

  const grants = rawPolicy.grants.map((rawGrant, idx) => {
    if (!isRecord(rawGrant)) {
      throw new Error(`LOCAL_MALFORMED_POLICY: ${policyName}.grants[${idx}] must be an object.`);
    }
    if (typeof rawGrant.grantId !== "string" || rawGrant.grantId.length === 0) {
      throw new Error(`LOCAL_INVALID_GRANT_ID: ${policyName}.grants[${idx}].grantId is required.`);
    }
    if (typeof rawGrant.agent !== "string" || typeof rawGrant.vendor !== "string") {
      throw new Error(
        `LOCAL_INVALID_ADDRESS: ${policyName}.grants[${idx}] requires agent and vendor addresses.`,
      );
    }
    const capStroops = parseStrictStroopsOrDecimal(
      rawGrant.capStroops,
      rawGrant.cap,
      `${policyName}.grants[${idx}].cap`,
    );
    const maxPerPaymentStroops = parseStrictStroopsOrDecimal(
      rawGrant.maxPerPaymentStroops,
      rawGrant.maxPerPayment,
      `${policyName}.grants[${idx}].maxPerPayment`,
    );
    const pairApproved = parseStrictBoolean(
      rawGrant.pairApproved,
      true,
      `${policyName}.grants[${idx}].pairApproved`,
    );
    const revokePairAfterGrant = parseStrictBoolean(
      rawGrant.revokePairAfterGrant,
      false,
      `${policyName}.grants[${idx}].revokePairAfterGrant`,
    );

    return Object.freeze({
      grantId: rawGrant.grantId,
      agent: rawGrant.agent,
      vendor: rawGrant.vendor,
      capStroops,
      maxPerPaymentStroops,
      expiry: rawGrant.expiry ?? defaultExpiry,
      pairApproved,
      revokePairAfterGrant,
    });
  });

  let approvedPairs = null;
  if (rawPolicy.approvedPairs !== undefined) {
    if (!Array.isArray(rawPolicy.approvedPairs)) {
      throw new Error(`LOCAL_MALFORMED_POLICY: ${policyName}.approvedPairs must be an array.`);
    }
    approvedPairs = rawPolicy.approvedPairs.map((pair, idx) => {
      if (!isRecord(pair) || typeof pair.agent !== "string" || typeof pair.vendor !== "string") {
        throw new Error(
          `LOCAL_INVALID_ADDRESS: ${policyName}.approvedPairs[${idx}] requires agent and vendor.`,
        );
      }
      return Object.freeze({ agent: pair.agent, vendor: pair.vendor });
    });
  }

  let revokedPairs = null;
  if (rawPolicy.revokedPairs !== undefined) {
    if (!Array.isArray(rawPolicy.revokedPairs)) {
      throw new Error(`LOCAL_MALFORMED_POLICY: ${policyName}.revokedPairs must be an array.`);
    }
    revokedPairs = rawPolicy.revokedPairs.map((pair, idx) => {
      if (!isRecord(pair) || typeof pair.agent !== "string" || typeof pair.vendor !== "string") {
        throw new Error(
          `LOCAL_INVALID_ADDRESS: ${policyName}.revokedPairs[${idx}] requires agent and vendor.`,
        );
      }
      return Object.freeze({ agent: pair.agent, vendor: pair.vendor });
    });
  }

  return Object.freeze({
    label: rawPolicy.label.trim(),
    grants: Object.freeze(grants),
    approvedPairs,
    revokedPairs,
  });
}

function normalizeWorkflow(rawWorkflow) {
  if (!Array.isArray(rawWorkflow)) {
    throw new Error("LOCAL_MALFORMED_MANIFEST: workflow must be an array.");
  }

  return Object.freeze(
    rawWorkflow.map((rawStep, idx) => {
      if (!isRecord(rawStep)) {
        throw new Error(`LOCAL_MALFORMED_MANIFEST: workflow[${idx}] must be an object.`);
      }
      if (typeof rawStep.opId !== "string" || rawStep.opId.trim().length === 0) {
        throw new Error(`LOCAL_MALFORMED_MANIFEST: workflow[${idx}].opId must be a non-empty string.`);
      }
      if (typeof rawStep.label !== "string" || rawStep.label.trim().length === 0) {
        throw new Error(`LOCAL_MALFORMED_MANIFEST: workflow[${idx}].label must be a non-empty string.`);
      }
      if (typeof rawStep.action !== "string" || rawStep.action.trim().length === 0) {
        throw new Error(`LOCAL_UNKNOWN_ACTION: workflow[${idx}].action is required.`);
      }
      if (typeof rawStep.sourceAccount !== "string" || rawStep.sourceAccount.trim().length === 0) {
        throw new Error(
          `LOCAL_INVALID_SOURCE_ACCOUNT: workflow[${idx}].sourceAccount is required.`,
        );
      }

      const amountStroops = parseStrictStroopsOrDecimal(
        rawStep.amountStroops,
        rawStep.amount,
        `workflow[${idx}].amount`,
        { required: rawStep.action === "fund" || rawStep.action === "pay" },
      );

      const capStroops = parseStrictStroopsOrDecimal(
        rawStep.capStroops,
        rawStep.cap,
        `workflow[${idx}].cap`,
        { required: rawStep.action === "grant" },
      );

      const maxPerPaymentStroops = parseStrictStroopsOrDecimal(
        rawStep.maxPerPaymentStroops,
        rawStep.maxPerPayment,
        `workflow[${idx}].maxPerPayment`,
        { required: rawStep.action === "grant" },
      );

      const operation = {
        opId: rawStep.opId.trim(),
        action: rawStep.action.trim(),
        sourceAccount: rawStep.sourceAccount.trim(),
        ...(rawStep.grantId !== undefined ? { grantId: rawStep.grantId } : {}),
        ...(rawStep.agent !== undefined ? { agent: rawStep.agent } : {}),
        ...(rawStep.vendor !== undefined ? { vendor: rawStep.vendor } : {}),
        ...(rawStep.invoiceId !== undefined ? { invoiceId: rawStep.invoiceId } : {}),
        ...(amountStroops !== undefined ? { amountStroops } : {}),
        ...(capStroops !== undefined ? { capStroops } : {}),
        ...(maxPerPaymentStroops !== undefined ? { maxPerPaymentStroops } : {}),
        ...(rawStep.expiry !== undefined ? { expiry: rawStep.expiry } : {}),
      };

      let normalizedTs;
      if (rawStep.timestamp !== undefined && rawStep.now !== undefined) {
        const tsA = parseStrictTimestampBigInt(rawStep.timestamp, `workflow[${idx}].timestamp`);
        const tsB = parseStrictTimestampBigInt(rawStep.now, `workflow[${idx}].now`);
        if (tsA !== tsB) {
          throw new Error(
            `LOCAL_INVALID_TIMESTAMP: workflow[${idx}].timestamp (${tsA}) contradicts now (${tsB}).`,
          );
        }
        normalizedTs = tsA;
      } else if (rawStep.timestamp !== undefined) {
        normalizedTs = parseStrictTimestampBigInt(rawStep.timestamp, `workflow[${idx}].timestamp`);
      } else if (rawStep.now !== undefined) {
        normalizedTs = parseStrictTimestampBigInt(rawStep.now, `workflow[${idx}].now`);
      }

      return Object.freeze({
        stepIndex: idx,
        opId: rawStep.opId.trim(),
        label: rawStep.label.trim(),
        timestamp: normalizedTs,
        operation: Object.freeze(operation),
      });
    }),
  );
}

function toStepDecision(stepIndex, opId, label, action, decision, evaluatedAtNow) {
  const invCheck = computeAccountingInvariant(decision.state);
  const invariantOk = Boolean(decision.invariantOk && invCheck.ok);

  return Object.freeze({
    stepIndex,
    opId,
    label,
    action,
    ok: decision.ok,
    errorKind: decision.errorKind,
    errorCode: formatDecisionErrorCode(decision),
    localErrorCode: decision.localErrorCode,
    contractError: decision.contractError,
    reason: decision.message,
    invariantOk,
    evaluatedAtNow,
    realizedSpentAfterStroops: decision.state.spent,
    remainingUnlockedAfterStroops: decision.state.unlocked,
    remainingAllocatedAfterStroops: decision.state.activeAllocated,
  });
}

function simulatePolicy(initial, policy, workflow) {
  let state = createSandboxState({
    contractId: initial.contractId,
    assetContractId: initial.assetContractId,
    owner: initial.owner,
    manager: initial.manager,
    missionExpiry: initial.missionExpiry,
    now: initial.initialNow,
    currentLedger: initial.currentLedger,
  });

  const setupSteps = [];
  let setupStepIndex = 0;

  const applySetupOp = (opId, label, operation) => {
    const decision = evaluateOperation(state, operation, { now: state.now });
    const stepDec = toStepDecision(
      setupStepIndex,
      opId,
      label,
      operation.action,
      decision,
      state.now,
    );
    setupStepIndex += 1;
    setupSteps.push(stepDec);
    if (decision.ok) {
      state = decision.state;
    }
    return decision;
  };

  if (initial.fundedStroops > 0n) {
    applySetupOp("setup_fund", `Fund ${formatStroopsToDecimal(initial.fundedStroops)}`, {
      opId: "setup_fund",
      action: "fund",
      sourceAccount: initial.owner,
      amountStroops: initial.fundedStroops,
    });
  }

  // Determine pairs to approve before grants
  const pairsToApprove = [];
  const seenApproveKeys = new Set();
  if (policy.approvedPairs !== null) {
    for (const pair of policy.approvedPairs) {
      const key = pairKey(pair.agent, pair.vendor);
      if (!seenApproveKeys.has(key)) {
        seenApproveKeys.add(key);
        pairsToApprove.push(pair);
      }
    }
  } else {
    for (const g of policy.grants) {
      if (!g.pairApproved) continue;
      const key = pairKey(g.agent, g.vendor);
      if (!seenApproveKeys.has(key)) {
        seenApproveKeys.add(key);
        pairsToApprove.push({ agent: g.agent, vendor: g.vendor });
      }
    }
  }

  for (let i = 0; i < pairsToApprove.length; i += 1) {
    const p = pairsToApprove[i];
    applySetupOp(`setup_approve_${i}`, `Approve pair (${p.agent.slice(0, 6)}…)`, {
      opId: `setup_approve_${i}`,
      action: "approve_pair",
      sourceAccount: initial.owner,
      agent: p.agent,
      vendor: p.vendor,
    });
  }

  // Allocate configured grants
  for (const g of policy.grants) {
    applySetupOp(
      `setup_grant_${g.grantId}`,
      `Grant '${g.grantId}' (${formatStroopsToDecimal(g.capStroops)} cap / ${formatStroopsToDecimal(g.maxPerPaymentStroops)} max)`,
      {
        opId: `setup_grant_${g.grantId}`,
        action: "grant",
        sourceAccount: initial.manager,
        grantId: g.grantId,
        agent: g.agent,
        vendor: g.vendor,
        capStroops: g.capStroops,
        maxPerPaymentStroops: g.maxPerPaymentStroops,
        expiry: g.expiry,
      },
    );
  }

  // Apply post-grant pair revocations (reversible Owner pause)
  const pairsToRevoke = [];
  const seenRevokeKeys = new Set();
  if (policy.revokedPairs !== null) {
    for (const pair of policy.revokedPairs) {
      const key = pairKey(pair.agent, pair.vendor);
      if (!seenRevokeKeys.has(key)) {
        seenRevokeKeys.add(key);
        pairsToRevoke.push(pair);
      }
    }
  }
  for (const g of policy.grants) {
    if (!g.revokePairAfterGrant) continue;
    const key = pairKey(g.agent, g.vendor);
    if (!seenRevokeKeys.has(key)) {
      seenRevokeKeys.add(key);
      pairsToRevoke.push({ agent: g.agent, vendor: g.vendor });
    }
  }

  for (let i = 0; i < pairsToRevoke.length; i += 1) {
    const p = pairsToRevoke[i];
    applySetupOp(`setup_revoke_pair_${i}`, `Revoke pair (${p.agent.slice(0, 6)}…)`, {
      opId: `setup_revoke_pair_${i}`,
      action: "revoke_pair",
      sourceAccount: initial.owner,
      agent: p.agent,
      vendor: p.vendor,
    });
  }

  // Execute identical shared worker workflow with strict monotonic clock across BOTH accepted & rejected steps
  const steps = [];
  let simClock = state.now;
  let acceptedCount = 0;
  let rejectedCount = 0;

  for (const item of workflow) {
    if (item.timestamp !== undefined) {
      if (item.timestamp < simClock) {
        throw new Error(
          `LOCAL_INVALID_TIMESTAMP: workflow[${item.stepIndex}] timestamp (${item.timestamp}) moved backward behind monotonic workflow clock (${simClock}).`,
        );
      }
      simClock = item.timestamp;
    }

    const stepEvalNow = simClock;
    const decision = evaluateOperation(state, item.operation, { now: stepEvalNow });
    const stepDecision = toStepDecision(
      item.stepIndex,
      item.opId,
      item.label,
      item.operation.action,
      decision,
      stepEvalNow,
    );
    steps.push(stepDecision);

    if (decision.ok) {
      state = decision.state;
      acceptedCount += 1;
    } else {
      rejectedCount += 1;
    }
  }

  const finalInv = computeAccountingInvariant(state);
  const setupOk = setupSteps.every((s) => s.ok);
  const allStepsInvariantOk =
    setupSteps.every((s) => s.invariantOk) &&
    steps.every((s) => s.invariantOk) &&
    Boolean(state.invariantOk && finalInv.ok);

  const realizedSpentStroops = state.spent;
  const remainingUnlockedStroops = state.unlocked;
  const remainingAllocatedStroops = state.activeAllocated;
  const remainingTotalStroops = state.unlocked + state.activeAllocated;
  const projectedRefundStroops = state.funded - state.spent;

  return Object.freeze({
    label: policy.label,
    setupOk,
    setupSteps: Object.freeze(setupSteps),
    steps: Object.freeze(steps),
    realizedSpentStroops,
    remainingUnlockedStroops,
    remainingAllocatedStroops,
    remainingTotalStroops,
    projectedRefundStroops,
    refundedStroops: state.refunded,
    acceptedCount,
    rejectedCount,
    finalStatus: state.status,
    finalInvariantOk: allStepsInvariantOk,
    finalState: state,
  });
}

function detectFirstDivergence(stepsA, stepsB) {
  const len = Math.min(stepsA.length, stepsB.length);
  for (let i = 0; i < len; i += 1) {
    const a = stepsA[i];
    const b = stepsB[i];
    const diverged =
      a.ok !== b.ok || a.errorKind !== b.errorKind || a.errorCode !== b.errorCode;
    if (!diverged) continue;

    const aStatus = a.ok ? "accepted (OK)" : `rejected (${a.errorCode})`;
    const bStatus = b.ok ? "accepted (OK)" : `rejected (${b.errorCode})`;

    return Object.freeze({
      stepIndex: i,
      opId: a.opId,
      label: a.label,
      policyAOk: a.ok,
      policyBOk: b.ok,
      policyACode: a.errorCode,
      policyBCode: b.errorCode,
      policyAReason: a.reason,
      policyBReason: b.reason,
      summary: `Step #${i + 1} (${a.opId} · ${a.label}): Policy A ${aStatus} vs Policy B ${bStatus}.`,
    });
  }
  return null;
}

/**
 * Compares Policy A vs Policy B independently on fresh immutable SandboxStates
 * over one identical shared worker workflow. Never mutates inputs or external state.
 * @param {import("./policy-compare.d.ts").PolicyCompareInput} input
 * @returns {import("./policy-compare.d.ts").PolicyComparisonResult}
 */
export function comparePolicies(input) {
  if (!isRecord(input)) {
    throw new Error("LOCAL_MALFORMED_MANIFEST: comparePolicies requires an input object.");
  }
  assertNoSecret(input, "comparePolicies input");

  const assetContractId = input.assetContractId ?? input.asset;
  const fundedStroops = parseStrictStroopsOrDecimal(
    input.fundedStroops,
    input.funded,
    "fundedStroops",
  );
  const currentLedger = input.currentLedger ?? 0;

  // Validate shared initial conditions via createSandboxState (without modifying caller object)
  const baselineProbe = createSandboxState({
    contractId: input.contractId,
    assetContractId,
    owner: input.owner,
    manager: input.manager,
    missionExpiry: input.missionExpiry,
    now: input.initialNow,
    currentLedger,
  });

  const initial = Object.freeze({
    contractId: baselineProbe.contractId,
    assetContractId: baselineProbe.assetContractId,
    owner: baselineProbe.owner,
    manager: baselineProbe.manager,
    missionExpiry: baselineProbe.missionExpiry,
    initialNow: baselineProbe.now,
    currentLedger: baselineProbe.currentLedger,
    fundedStroops,
  });

  const policyAConfig = normalizePolicyConfig(input.policyA, "policyA", initial.missionExpiry);
  const policyBConfig = normalizePolicyConfig(input.policyB, "policyB", initial.missionExpiry);
  const workflow = normalizeWorkflow(input.workflow);

  const policyA = simulatePolicy(initial, policyAConfig, workflow);
  const policyB = simulatePolicy(initial, policyBConfig, workflow);

  const firstDivergence = detectFirstDivergence(policyA.steps, policyB.steps);

  const deltas = Object.freeze({
    spentDeltaStroops: policyB.realizedSpentStroops - policyA.realizedSpentStroops,
    remainingTotalDeltaStroops: policyB.remainingTotalStroops - policyA.remainingTotalStroops,
    refundDeltaStroops: policyB.projectedRefundStroops - policyA.projectedRefundStroops,
    acceptedStepsDelta: policyB.acceptedCount - policyA.acceptedCount,
    rejectedStepsDelta: policyB.rejectedCount - policyA.rejectedCount,
  });

  const remainingUnlockedDeltaStroops =
    policyB.remainingUnlockedStroops - policyA.remainingUnlockedStroops;
  const remainingAllocatedDeltaStroops =
    policyB.remainingAllocatedStroops - policyA.remainingAllocatedStroops;
  const reservationSummary = Object.freeze({
    remainingUnlockedDeltaStroops,
    remainingAllocatedDeltaStroops,
    reservationDiffers:
      remainingUnlockedDeltaStroops !== 0n || remainingAllocatedDeltaStroops !== 0n,
  });

  return Object.freeze({
    simulationModelOnly: true,
    mutatesOnChainState: false,
    mutatesSandboxSession: false,
    disclaimer: POLICY_COMPARE_DISCLAIMER,
    verificationLayer: baselineProbe.verificationLayer,
    networkPassphrase: baselineProbe.networkPassphrase,
    initialConditions: initial,
    workflowLength: workflow.length,
    policyA,
    policyB,
    firstDivergence,
    deltas,
    reservationSummary,
  });
}

/**
 * Serializes a PolicyComparisonResult to deterministic JSON with BigInt-to-string conversion
 * and a fail-closed secret guard rejecting Stellar S... seeds, PEM keys, or synthetic tokens.
 * @param {import("./policy-compare.d.ts").PolicyComparisonResult} comparison
 * @returns {string}
 */
export function serializePolicyCompareJson(comparison) {
  if (
    !isRecord(comparison) ||
    comparison.simulationModelOnly !== true ||
    comparison.mutatesOnChainState !== false ||
    comparison.mutatesSandboxSession !== false ||
    !isRecord(comparison.policyA) ||
    !isRecord(comparison.policyB) ||
    !isRecord(comparison.deltas)
  ) {
    throw new Error(
      "LOCAL_MALFORMED_MANIFEST: serializePolicyCompareJson requires a valid PolicyComparisonResult.",
    );
  }

  assertNoSecret(comparison, "serializePolicyCompareJson input");

  const jsonText = JSON.stringify(
    comparison,
    (_key, value) => (typeof value === "bigint" ? value.toString(10) : value),
    2,
  );

  if (typeof jsonText !== "string" || jsonText.length === 0) {
    throw new Error("LOCAL_MALFORMED_MANIFEST: Failed to serialize policy comparison.");
  }

  assertNoSecret(jsonText, "serialized JSON output");
  return jsonText;
}

function makeCompareInvoiceHex(seedByte, stepNum) {
  let hex = "";
  for (let i = 0; i < 32; i += 1) {
    const byte = (0x4f * 23 + seedByte * 19 + stepNum * 13 + i * 7) & 0xff;
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Builds deterministic preset inputs for PolicyComparePanel and tests using caller-supplied
 * Stellar StrKeys and timestamps.
 * @param {import("./policy-compare.d.ts").PolicyComparePresetId} presetId
 * @param {import("./policy-compare.d.ts").PolicyComparePresetContext} ctx
 * @returns {import("./policy-compare.d.ts").PolicyCompareInput}
 */
export function buildPolicyComparePresetInput(presetId, ctx) {
  assertNoSecret(ctx, "buildPolicyComparePresetInput context");
  const grantExpiryBig = BigInt(ctx.grantExpiry);
  const missionExpiryBig = BigInt(ctx.missionExpiry);
  const initialNow =
    ctx.initialNow !== undefined ? BigInt(ctx.initialNow) : grantExpiryBig - 3600n;

  const base = {
    contractId: ctx.contractId,
    assetContractId: ctx.assetContractId,
    owner: ctx.owner,
    manager: ctx.manager,
    missionExpiry: missionExpiryBig,
    initialNow,
    fundedStroops: 10_000_000n,
  };

  if (presetId === "strict_vs_permissive_max_tx") {
    return Object.freeze({
      ...base,
      policyA: Object.freeze({
        label: "Policy A · Strict Max/Tx 0.15",
        grants: Object.freeze([
          Object.freeze({
            grantId: "research",
            agent: ctx.research,
            vendor: ctx.vendorResearch,
            capStroops: 4_000_000n,
            maxPerPaymentStroops: 1_500_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
          Object.freeze({
            grantId: "vision",
            agent: ctx.vision,
            vendor: ctx.vendorVision,
            capStroops: 3_000_000n,
            maxPerPaymentStroops: 1_500_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
        ]),
      }),
      policyB: Object.freeze({
        label: "Policy B · Permissive Max/Tx 0.30",
        grants: Object.freeze([
          Object.freeze({
            grantId: "research",
            agent: ctx.research,
            vendor: ctx.vendorResearch,
            capStroops: 4_000_000n,
            maxPerPaymentStroops: 3_000_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
          Object.freeze({
            grantId: "vision",
            agent: ctx.vision,
            vendor: ctx.vendorVision,
            capStroops: 3_000_000n,
            maxPerPaymentStroops: 3_000_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
        ]),
      }),
      workflow: Object.freeze([
        Object.freeze({
          opId: "wf_max_r1",
          label: "Research pays 0.12",
          action: "pay",
          sourceAccount: ctx.research,
          grantId: "research",
          vendor: ctx.vendorResearch,
          invoiceId: makeCompareInvoiceHex(1, 1),
          amountStroops: 1_200_000n,
        }),
        Object.freeze({
          opId: "wf_max_v1",
          label: "Vision pays 0.25",
          action: "pay",
          sourceAccount: ctx.vision,
          grantId: "vision",
          vendor: ctx.vendorVision,
          invoiceId: makeCompareInvoiceHex(1, 2),
          amountStroops: 2_500_000n,
        }),
        Object.freeze({
          opId: "wf_max_r2",
          label: "Research pays 0.18",
          action: "pay",
          sourceAccount: ctx.research,
          grantId: "research",
          vendor: ctx.vendorResearch,
          invoiceId: makeCompareInvoiceHex(1, 3),
          amountStroops: 1_800_000n,
        }),
        Object.freeze({
          opId: "wf_max_v2",
          label: "Vision pays 0.05",
          action: "pay",
          sourceAccount: ctx.vision,
          grantId: "vision",
          vendor: ctx.vendorVision,
          invoiceId: makeCompareInvoiceHex(1, 4),
          amountStroops: 500_000n,
        }),
      ]),
    });
  }

  if (presetId === "revoked_vs_active_vision_pair") {
    return Object.freeze({
      ...base,
      policyA: Object.freeze({
        label: "Policy A · Vision Pair Revoked",
        grants: Object.freeze([
          Object.freeze({
            grantId: "research",
            agent: ctx.research,
            vendor: ctx.vendorResearch,
            capStroops: 4_000_000n,
            maxPerPaymentStroops: 2_000_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
          Object.freeze({
            grantId: "vision",
            agent: ctx.vision,
            vendor: ctx.vendorVision,
            capStroops: 3_000_000n,
            maxPerPaymentStroops: 2_500_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
            revokePairAfterGrant: true,
          }),
        ]),
      }),
      policyB: Object.freeze({
        label: "Policy B · Active Pairs",
        grants: Object.freeze([
          Object.freeze({
            grantId: "research",
            agent: ctx.research,
            vendor: ctx.vendorResearch,
            capStroops: 4_000_000n,
            maxPerPaymentStroops: 2_000_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
          Object.freeze({
            grantId: "vision",
            agent: ctx.vision,
            vendor: ctx.vendorVision,
            capStroops: 3_000_000n,
            maxPerPaymentStroops: 2_500_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
        ]),
      }),
      workflow: Object.freeze([
        Object.freeze({
          opId: "wf_pair_r1",
          label: "Research pays 0.12",
          action: "pay",
          sourceAccount: ctx.research,
          grantId: "research",
          vendor: ctx.vendorResearch,
          invoiceId: makeCompareInvoiceHex(2, 1),
          amountStroops: 1_200_000n,
        }),
        Object.freeze({
          opId: "wf_pair_v1",
          label: "Vision pays 0.20",
          action: "pay",
          sourceAccount: ctx.vision,
          grantId: "vision",
          vendor: ctx.vendorVision,
          invoiceId: makeCompareInvoiceHex(2, 2),
          amountStroops: 2_000_000n,
        }),
        Object.freeze({
          opId: "wf_pair_r2",
          label: "Research pays 0.08",
          action: "pay",
          sourceAccount: ctx.research,
          grantId: "research",
          vendor: ctx.vendorResearch,
          invoiceId: makeCompareInvoiceHex(2, 3),
          amountStroops: 800_000n,
        }),
        Object.freeze({
          opId: "wf_pair_v2",
          label: "Vision pays 0.10",
          action: "pay",
          sourceAccount: ctx.vision,
          grantId: "vision",
          vendor: ctx.vendorVision,
          invoiceId: makeCompareInvoiceHex(2, 4),
          amountStroops: 1_000_000n,
        }),
      ]),
    });
  }

  if (presetId === "tight_vs_expanded_cap") {
    return Object.freeze({
      ...base,
      policyA: Object.freeze({
        label: "Policy A · Tight Cap 0.20",
        grants: Object.freeze([
          Object.freeze({
            grantId: "research",
            agent: ctx.research,
            vendor: ctx.vendorResearch,
            capStroops: 2_000_000n,
            maxPerPaymentStroops: 2_000_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
          Object.freeze({
            grantId: "vision",
            agent: ctx.vision,
            vendor: ctx.vendorVision,
            capStroops: 3_000_000n,
            maxPerPaymentStroops: 2_500_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
        ]),
      }),
      policyB: Object.freeze({
        label: "Policy B · Expanded Cap 0.40",
        grants: Object.freeze([
          Object.freeze({
            grantId: "research",
            agent: ctx.research,
            vendor: ctx.vendorResearch,
            capStroops: 4_000_000n,
            maxPerPaymentStroops: 2_000_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
          Object.freeze({
            grantId: "vision",
            agent: ctx.vision,
            vendor: ctx.vendorVision,
            capStroops: 3_000_000n,
            maxPerPaymentStroops: 2_500_000n,
            expiry: grantExpiryBig,
            pairApproved: true,
          }),
        ]),
      }),
      workflow: Object.freeze([
        Object.freeze({
          opId: "wf_cap_r1",
          label: "Research pays 0.15",
          action: "pay",
          sourceAccount: ctx.research,
          grantId: "research",
          vendor: ctx.vendorResearch,
          invoiceId: makeCompareInvoiceHex(3, 1),
          amountStroops: 1_500_000n,
        }),
        Object.freeze({
          opId: "wf_cap_r2",
          label: "Research pays 0.15 (follow-up)",
          action: "pay",
          sourceAccount: ctx.research,
          grantId: "research",
          vendor: ctx.vendorResearch,
          invoiceId: makeCompareInvoiceHex(3, 2),
          amountStroops: 1_500_000n,
        }),
        Object.freeze({
          opId: "wf_cap_v1",
          label: "Vision pays 0.10",
          action: "pay",
          sourceAccount: ctx.vision,
          grantId: "vision",
          vendor: ctx.vendorVision,
          invoiceId: makeCompareInvoiceHex(3, 3),
          amountStroops: 1_000_000n,
        }),
        Object.freeze({
          opId: "wf_cap_r3",
          label: "Research pays 0.10",
          action: "pay",
          sourceAccount: ctx.research,
          grantId: "research",
          vendor: ctx.vendorResearch,
          invoiceId: makeCompareInvoiceHex(3, 4),
          amountStroops: 1_000_000n,
        }),
      ]),
    });
  }

  throw new Error(`LOCAL_MALFORMED_MANIFEST: Unknown policy compare preset '${String(presetId)}'.`);
}
