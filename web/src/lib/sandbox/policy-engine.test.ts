import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  buildCanonicalLifecycleManifest,
  CLOSED_CONTRACT_VECTORS,
  CONTRACT_FAILURE_VECTORS,
  LIFECYCLE_EXPECTED_SUMMARY,
  LOCAL_PLANNER_VECTORS,
  makeDeterministicAccountKey,
  makeDeterministicInvoiceHex,
  PARITY_ACTORS,
  PARITY_INVOICES,
  PARITY_TIMESTAMPS,
  UNSUPPORTED_PARITY_EXPECTATION,
} from "./parity-vectors.mjs";
import {
  computeAccountingInvariant,
  computeGrantView,
  CONTRACT_ERROR_BY_NAME,
  CONTRACT_ERRORS,
  createSandboxState,
  DECIMALS,
  evaluateOperation,
  exportSandboxToManifest,
  formatStroopsToDecimal,
  isValidGrantId,
  isValidInvoiceHex,
  isValidStrKey,
  LOCAL_PLANNER_ERRORS,
  MAX_APPROVED_PAIRS,
  MAX_GRANTS,
  parseDecimalToStroops,
  simulateMissionPlan,
  STROOPS_PER_UNIT,
  TESTNET_NETWORK_PASSPHRASE,
  UNSUPPORTED_IN_LOCAL_ENGINE,
  validateMissionManifest,
  VERIFICATION_LAYER,
} from "./policy-engine.mjs";
import * as sandboxExport from "./sandbox-export.mjs";
import {
  compareSandboxAndReplayStates,
  containsSecretShapedValue,
  guardManifestTextForRelease,
  sanitizeExportableOperations,
} from "./sandbox-export.mjs";
import type { ManifestPolicySummary, RawMissionManifest, SandboxState } from "./policy-engine";

type Mutable<T> = T extends readonly (infer U)[]
  ? Array<Mutable<U>>
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

function flipChar(str: string, index: number): string {
  const replacement = str[index] === "A" ? "B" : "A";
  return `${str.slice(0, index)}${replacement}${str.slice(index + 1)}`;
}

function createFreshState(now: bigint = PARITY_TIMESTAMPS.nowStart): SandboxState {
  return createSandboxState({
    contractId: PARITY_ACTORS.contractId,
    assetContractId: PARITY_ACTORS.assetContractId,
    owner: PARITY_ACTORS.owner,
    manager: PARITY_ACTORS.manager,
    missionExpiry: PARITY_TIMESTAMPS.missionExpiry,
    now,
    currentLedger: 6494325,
  });
}

function setupActiveMissionWithGrants(): SandboxState {
  let state = createFreshState();
  const steps = [
    {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    },
    {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.vision,
      vendor: PARITY_ACTORS.vendorVision,
    },
    {
      action: "fund",
      sourceAccount: PARITY_ACTORS.owner,
      amountStroops: "10000000",
    },
    {
      action: "grant",
      sourceAccount: PARITY_ACTORS.manager,
      grantId: "research",
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
      capStroops: "4000000",
      maxPerPaymentStroops: "2000000",
      expiry: PARITY_TIMESTAMPS.grantExpiry,
    },
    {
      action: "grant",
      sourceAccount: PARITY_ACTORS.manager,
      grantId: "vision",
      agent: PARITY_ACTORS.vision,
      vendor: PARITY_ACTORS.vendorVision,
      capStroops: "3000000",
      maxPerPaymentStroops: "2500000",
      expiry: PARITY_TIMESTAMPS.grantExpiry,
    },
  ];
  for (const op of steps) {
    const res = evaluateOperation(state, op);
    assert.equal(res.ok, true);
    state = res.state;
  }
  return state;
}

describe("Float402 pure browser-safe policy sandbox engine", () => {
  it("exports exact constants, 23 contract errors, local errors, and unsupported transparency", () => {
    assert.equal(DECIMALS, 7);
    assert.equal(STROOPS_PER_UNIT, 10_000_000n);
    assert.equal(MAX_GRANTS, 32);
    assert.equal(MAX_APPROVED_PAIRS, 64);
    assert.equal(TESTNET_NETWORK_PASSPHRASE, "Test SDF Network ; September 2015");
    assert.equal(VERIFICATION_LAYER, "local_preflight");

    assert.equal(Object.keys(CONTRACT_ERRORS).length, 23);
    assert.equal(CONTRACT_ERRORS[1].name, "NotInitialized");
    assert.equal(CONTRACT_ERRORS[23].name, "MaxApprovedPairsReached");
    assert.equal(CONTRACT_ERROR_BY_NAME.ExceedsGrantRemaining.code, 15);
    assert.equal(CONTRACT_ERROR_BY_NAME.PairNotApproved.code, 21);

    assert.deepEqual(
      UNSUPPORTED_IN_LOCAL_ENGINE.map((e) => e.code),
      UNSUPPORTED_PARITY_EXPECTATION.codes,
    );
    assert.deepEqual(
      UNSUPPORTED_IN_LOCAL_ENGINE.map((e) => e.name),
      UNSUPPORTED_PARITY_EXPECTATION.names,
    );
    for (const entry of UNSUPPORTED_IN_LOCAL_ENGINE) {
      assert.ok(entry.reason.length > 20, `expected explanation for ${entry.name}`);
    }

    assert.deepEqual(Object.values(LOCAL_PLANNER_ERRORS), [
      "LOCAL_MALFORMED_MANIFEST",
      "LOCAL_INVALID_AMOUNT",
      "LOCAL_ARITHMETIC_OVERFLOW",
      "LOCAL_INVALID_ADDRESS",
      "LOCAL_INVALID_SOURCE_ACCOUNT",
      "LOCAL_WRONG_NETWORK",
      "LOCAL_INVALID_INVOICE_ID",
      "LOCAL_INVALID_GRANT_ID",
      "LOCAL_INVALID_TIMESTAMP",
      "LOCAL_WRONG_ACTOR",
      "LOCAL_STALE_STATE",
      "LOCAL_UNKNOWN_ACTION",
    ]);
  });

  it("validates StrKeys (CRC16-XModem), invoice hex, grant IDs, and 7-decimal bigint parsing", () => {
    assert.equal(isValidStrKey(PARITY_ACTORS.owner, "account"), true);
    assert.equal(isValidStrKey(PARITY_ACTORS.outsider, "account"), true);
    assert.equal(isValidStrKey(PARITY_ACTORS.contractId, "contract"), true);
    assert.equal(isValidStrKey(PARITY_ACTORS.assetContractId, "contract"), true);
    assert.equal(isValidStrKey(PARITY_ACTORS.owner, "contract"), false);
    assert.equal(isValidStrKey(PARITY_ACTORS.contractId, "account"), false);
    assert.equal(isValidStrKey("M" + "A".repeat(55), "account"), false);

    for (const idx of [1, 14, 30, 54, 55]) {
      assert.equal(isValidStrKey(flipChar(PARITY_ACTORS.owner, idx), "account"), false);
      assert.equal(isValidStrKey(flipChar(PARITY_ACTORS.contractId, idx), "contract"), false);
    }

    assert.equal(isValidInvoiceHex(PARITY_INVOICES.r1), true);
    assert.equal(isValidInvoiceHex(PARITY_INVOICES.r1.toUpperCase()), true);
    assert.equal(isValidInvoiceHex("0x" + "a".repeat(64)), false);
    assert.equal(isValidInvoiceHex("a".repeat(63)), false);
    assert.equal(isValidInvoiceHex("g".repeat(64)), false);

    assert.equal(isValidGrantId("research"), true);
    assert.equal(isValidGrantId("grant_01_A"), true);
    assert.equal(isValidGrantId("a".repeat(32)), true);
    assert.equal(isValidGrantId(""), false);
    assert.equal(isValidGrantId("a".repeat(33)), false);
    assert.equal(isValidGrantId("bad-id"), false);

    assert.equal(parseDecimalToStroops("0"), 0n);
    assert.equal(parseDecimalToStroops("1"), 10_000_000n);
    assert.equal(parseDecimalToStroops("0.40"), 4_000_000n);
    assert.equal(parseDecimalToStroops("0.0000001"), 1n);
    assert.equal(parseDecimalToStroops(4_000_000n), 4_000_000n);

    assert.equal(formatStroopsToDecimal(0n), "0.00");
    assert.equal(formatStroopsToDecimal(10_000_000n), "1.00");
    assert.equal(formatStroopsToDecimal(4_000_000n), "0.40");
    assert.equal(formatStroopsToDecimal(1_234_567n), "0.1234567");
    assert.equal(formatStroopsToDecimal(1n), "0.0000001");
    assert.equal(formatStroopsToDecimal(-3_000_000n), "-0.30");

    for (const bad of [
      1.5,
      10,
      NaN,
      Infinity,
      -1n,
      "-1",
      "-0.1",
      " 1.0",
      "1.0 ",
      "1e7",
      "1.12345678",
      ".5",
      "1.",
      "+1",
      "",
      null,
      undefined,
    ]) {
      assert.throws(() => parseDecimalToStroops(bad as unknown as string));
    }
  });

  it("simulates canonical lifecycle (approve_pair -> fund -> grant -> pay -> revoke -> close/refund) immutably", () => {
    const manifest = buildCanonicalLifecycleManifest();
    const validation = validateMissionManifest(manifest);
    assert.equal(validation.ok, true);
    assert.equal(validation.verificationLayer, "local_preflight");

    const result = simulateMissionPlan(manifest, {
      now: PARITY_TIMESTAMPS.nowStart,
      currentLedger: 6494325,
    });
    assert.equal(result.ok, true);
    assert.equal(result.verificationLayer, "local_preflight");
    assert.equal(result.errorKind, null);
    assert.equal(result.localErrorCode, null);
    assert.equal(result.contractError, null);
    assert.equal(result.summary.totalOperations, LIFECYCLE_EXPECTED_SUMMARY.totalOperations);
    assert.equal(result.summary.succeededCount, LIFECYCLE_EXPECTED_SUMMARY.succeededCount);
    assert.equal(result.summary.failedCount, LIFECYCLE_EXPECTED_SUMMARY.failedCount);
    assert.equal(result.summary.invariantOk, true);

    // Check intermediate revoke step (index 8) returned 2_000_000 vision remainder to unlocked
    const revokeStep = result.steps[8];
    assert.equal(revokeStep.action, "revoke");
    assert.equal(revokeStep.ok, true);
    assert.equal(
      revokeStep.state.unlocked,
      LIFECYCLE_EXPECTED_SUMMARY.afterRevokeVisionUnlockedStroops,
    );
    assert.equal(
      revokeStep.state.activeAllocated,
      LIFECYCLE_EXPECTED_SUMMARY.afterRevokeVisionAllocatedStroops,
    );

    // Check final closed state
    assert.ok(result.finalState);
    assert.equal(result.finalState.status, LIFECYCLE_EXPECTED_SUMMARY.finalStatus);
    assert.equal(result.finalState.funded, LIFECYCLE_EXPECTED_SUMMARY.fundedStroops);
    assert.equal(result.finalState.spent, LIFECYCLE_EXPECTED_SUMMARY.spentStroops);
    assert.equal(result.finalState.unlocked, LIFECYCLE_EXPECTED_SUMMARY.unlockedStroops);
    assert.equal(
      result.finalState.activeAllocated,
      LIFECYCLE_EXPECTED_SUMMARY.activeAllocatedStroops,
    );
    assert.equal(result.finalState.refunded, LIFECYCLE_EXPECTED_SUMMARY.refundedStroops);
    assert.equal(result.finalState.grantCount, LIFECYCLE_EXPECTED_SUMMARY.grantCount);
    assert.equal(result.finalState.invariantOk, true);
    assert.equal(computeAccountingInvariant(result.finalState).ok, true);

    // Immutability check: initialState stayed untouched
    assert.ok(result.initialState);
    assert.equal(result.initialState.status, 0);
    assert.equal(result.initialState.funded, 0n);
    assert.equal(result.initialState.grants.length, 0);
    assert.equal(result.initialState.approvedPairs.length, 0);
  });

  it("matches exact closed-contract operation-specific errors (#3 vs #4 vs #9)", () => {
    const active = setupActiveMissionWithGrants();
    const closeRes = evaluateOperation(active, {
      action: "close",
      sourceAccount: PARITY_ACTORS.owner,
    });
    assert.equal(closeRes.ok, true);
    const closed = closeRes.state;
    assert.equal(closed.status, 2);

    for (const vec of CLOSED_CONTRACT_VECTORS) {
      const res = evaluateOperation(closed, vec.operation);
      assert.equal(res.ok, false, vec.id);
      assert.equal(res.verificationLayer, "local_preflight");
      assert.equal(res.errorKind, vec.expectedErrorKind, vec.id);
      assert.equal(res.localErrorCode, null, vec.id);
      assert.deepEqual(
        res.contractError,
        { code: vec.expectedContractCode, name: vec.expectedContractName },
        vec.id,
      );
      assert.equal(res.state, closed, `${vec.id} must not mutate closed state`);
    }

    // Wrong actor on existing grant while closed still triggers LOCAL_WRONG_ACTOR (matching grant.agent.require_auth())
    const wrongWorkerClosed = evaluateOperation(closed, {
      action: "pay",
      sourceAccount: PARITY_ACTORS.vision,
      grantId: "research",
      invoiceId: PARITY_INVOICES.extra3,
      vendor: PARITY_ACTORS.vendorResearch,
      amountStroops: "100000",
    });
    assert.equal(wrongWorkerClosed.ok, false);
    assert.equal(wrongWorkerClosed.errorKind, "local_planner");
    assert.equal(wrongWorkerClosed.localErrorCode, "LOCAL_WRONG_ACTOR");
  });

  it("supports reversible revoke_pair pause and re-approve_pair resumption", () => {
    let state = setupActiveMissionWithGrants();

    const pay1 = evaluateOperation(state, {
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "research",
      invoiceId: PARITY_INVOICES.r1,
      vendor: PARITY_ACTORS.vendorResearch,
      amount: "0.10",
    });
    assert.equal(pay1.ok, true);
    state = pay1.state;

    // Owner pauses pair via revoke_pair
    const revokePairRes = evaluateOperation(state, {
      action: "revoke_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    });
    assert.equal(revokePairRes.ok, true);
    state = revokePairRes.state;
    assert.equal(computeGrantView(state, state.grants[0]).pairApproved, false);

    // Active grant payment and new grant creation are both blocked with #21 PairNotApproved
    const blockedPay = evaluateOperation(state, {
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "research",
      invoiceId: PARITY_INVOICES.r2,
      vendor: PARITY_ACTORS.vendorResearch,
      amount: "0.05",
    });
    assert.equal(blockedPay.ok, false);
    assert.equal(blockedPay.errorKind, "contract_rule");
    assert.deepEqual(blockedPay.contractError, { code: 21, name: "PairNotApproved" });

    const blockedGrant = evaluateOperation(state, {
      action: "grant",
      sourceAccount: PARITY_ACTORS.manager,
      grantId: "research_2",
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
      cap: "0.10",
      maxPerPayment: "0.10",
      expiry: PARITY_TIMESTAMPS.grantExpiry,
    });
    assert.equal(blockedGrant.ok, false);
    assert.deepEqual(blockedGrant.contractError, { code: 21, name: "PairNotApproved" });

    // Re-approving pair resumes active grant without breaking accounting
    const reApprove = evaluateOperation(state, {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    });
    assert.equal(reApprove.ok, true);
    state = reApprove.state;

    const pay2 = evaluateOperation(state, {
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "research",
      invoiceId: PARITY_INVOICES.r2,
      vendor: PARITY_ACTORS.vendorResearch,
      amount: "0.05",
    });
    assert.equal(pay2.ok, true);
    assert.equal(pay2.state.spent, 1_500_000n);
    assert.equal(pay2.state.invariantOk, true);
  });

  it("enforces MAX_GRANTS=32 cumulative cap (#19) and MAX_APPROVED_PAIRS=64 live cap (#23)", () => {
    // 1. MAX_GRANTS = 32 (cumulative, even after revoking g00)
    let stateGrants = createFreshState();
    let res = evaluateOperation(stateGrants, {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    });
    assert.equal(res.ok, true);
    stateGrants = res.state;

    res = evaluateOperation(stateGrants, {
      action: "fund",
      sourceAccount: PARITY_ACTORS.owner,
      amountStroops: "100000000",
    });
    assert.equal(res.ok, true);
    stateGrants = res.state;

    for (let i = 0; i < MAX_GRANTS; i += 1) {
      res = evaluateOperation(stateGrants, {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: `g_${String(i).padStart(2, "0")}`,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "1000000",
        maxPerPaymentStroops: "500000",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      });
      assert.equal(res.ok, true);
      stateGrants = res.state;
    }
    assert.equal(stateGrants.grantCount, 32);

    // Revoking g_00 frees unlocked balance, NOT a grant slot
    res = evaluateOperation(stateGrants, {
      action: "revoke",
      sourceAccount: PARITY_ACTORS.owner,
      grantId: "g_00",
    });
    assert.equal(res.ok, true);
    stateGrants = res.state;

    const grant33 = evaluateOperation(stateGrants, {
      action: "grant",
      sourceAccount: PARITY_ACTORS.manager,
      grantId: "g_32",
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
      capStroops: "1000000",
      maxPerPaymentStroops: "500000",
      expiry: PARITY_TIMESTAMPS.grantExpiry,
    });
    assert.equal(grant33.ok, false);
    assert.equal(grant33.errorKind, "contract_rule");
    assert.deepEqual(grant33.contractError, { code: 19, name: "MaxGrantsReached" });

    // 2. MAX_APPROVED_PAIRS = 64 (slot reuse permitted via revoke_pair)
    let statePairs = createFreshState();
    const pairs: Array<{ agent: string; vendor: string }> = [];
    for (let i = 0; i < MAX_APPROVED_PAIRS; i += 1) {
      const agent = makeDeterministicAccountKey(0x10, i);
      const vendor = makeDeterministicAccountKey(0x20, i);
      pairs.push({ agent, vendor });
      const ap = evaluateOperation(statePairs, {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent,
        vendor,
      });
      assert.equal(ap.ok, true);
      statePairs = ap.state;
    }
    assert.equal(statePairs.approvedPairs.length, 64);

    const extraAgent = makeDeterministicAccountKey(0x30, 1);
    const extraVendor = makeDeterministicAccountKey(0x40, 1);
    const pair65 = evaluateOperation(statePairs, {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: extraAgent,
      vendor: extraVendor,
    });
    assert.equal(pair65.ok, false);
    assert.equal(pair65.errorKind, "contract_rule");
    assert.deepEqual(pair65.contractError, { code: 23, name: "MaxApprovedPairsReached" });

    // Revoke pair 0 -> slot reused cleanly
    const rp = evaluateOperation(statePairs, {
      action: "revoke_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: pairs[0].agent,
      vendor: pairs[0].vendor,
    });
    assert.equal(rp.ok, true);
    statePairs = rp.state;
    assert.equal(statePairs.approvedPairs.length, 63);

    const reused = evaluateOperation(statePairs, {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: extraAgent,
      vendor: extraVendor,
    });
    assert.equal(reused.ok, true);
    assert.equal(reused.state.approvedPairs.length, 64);
  });

  it("enforces all remaining contract failure parity vectors (#4..#22)", () => {
    // Check list consistency with parity vectors metadata
    assert.ok(CONTRACT_FAILURE_VECTORS.length >= 10);

    // Created state (status === 0): grant/revoke fail #4, missing grant pay fails #9
    const created = createFreshState();
    assert.deepEqual(
      evaluateOperation(created, {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "g1",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "1000",
        maxPerPaymentStroops: "1000",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      }).contractError,
      { code: 4, name: "MissionNotActive" },
    );
    assert.deepEqual(
      evaluateOperation(created, {
        action: "revoke",
        sourceAccount: PARITY_ACTORS.owner,
        grantId: "g1",
      }).contractError,
      { code: 4, name: "MissionNotActive" },
    );
    assert.deepEqual(
      evaluateOperation(created, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.research,
        grantId: "g1",
        invoiceId: PARITY_INVOICES.extra1,
        vendor: PARITY_ACTORS.vendorResearch,
        amountStroops: "100",
      }).contractError,
      { code: 9, name: "GrantNotFound" },
    );

    // Invalid params (#12), duplicate pair (#22), unapproved pair (#21), invalid amount (#6)
    assert.deepEqual(
      evaluateOperation(created, {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.owner,
        vendor: PARITY_ACTORS.vendorResearch,
      }).contractError,
      { code: 12, name: "InvalidGrantParams" },
    );
    assert.deepEqual(
      evaluateOperation(created, {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.contractId,
      }).contractError,
      { code: 12, name: "InvalidGrantParams" },
    );
    assert.deepEqual(
      evaluateOperation(created, {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.assetContractId,
      }).contractError,
      { code: 12, name: "InvalidGrantParams" },
    );
    assert.deepEqual(
      evaluateOperation(created, {
        action: "revoke_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      }).contractError,
      { code: 21, name: "PairNotApproved" },
    );
    assert.deepEqual(
      evaluateOperation(created, {
        action: "fund",
        sourceAccount: PARITY_ACTORS.owner,
        amountStroops: "0",
      }).contractError,
      { code: 6, name: "InvalidAmount" },
    );

    let state = setupActiveMissionWithGrants();
    assert.deepEqual(
      evaluateOperation(state, {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      }).contractError,
      { code: 22, name: "PairAlreadyApproved" },
    );

    // #8 GrantAlreadyExists, #6 InvalidAmount, #12 InvalidGrantParams, #7 InsufficientUnlocked
    assert.deepEqual(
      evaluateOperation(state, {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "research",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "1000000",
        maxPerPaymentStroops: "500000",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      }).contractError,
      { code: 8, name: "GrantAlreadyExists" },
    );
    assert.deepEqual(
      evaluateOperation(state, {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "zero_cap",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "0",
        maxPerPaymentStroops: "100",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      }).contractError,
      { code: 6, name: "InvalidAmount" },
    );
    assert.deepEqual(
      evaluateOperation(state, {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "bad_max",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "1000",
        maxPerPaymentStroops: "2000",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      }).contractError,
      { code: 12, name: "InvalidGrantParams" },
    );
    assert.deepEqual(
      evaluateOperation(state, {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "bad_exp",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "1000",
        maxPerPaymentStroops: "1000",
        expiry: PARITY_TIMESTAMPS.missionExpiry + 1n,
      }).contractError,
      { code: 12, name: "InvalidGrantParams" },
    );
    assert.deepEqual(
      evaluateOperation(state, {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "too_big",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "3000001",
        maxPerPaymentStroops: "1000000",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      }).contractError,
      { code: 7, name: "InsufficientUnlocked" },
    );

    // #13 InvalidVendor, #14 ExceedsMaxPerPayment, #15 ExceedsGrantRemaining, #16 InvoiceAlreadyPaid
    assert.deepEqual(
      evaluateOperation(state, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.vision,
        grantId: "vision",
        invoiceId: PARITY_INVOICES.vWrongVendor,
        vendor: PARITY_ACTORS.vendorResearch,
        amountStroops: "500000",
      }).contractError,
      { code: 13, name: "InvalidVendor" },
    );
    assert.deepEqual(
      evaluateOperation(state, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.research,
        grantId: "research",
        invoiceId: PARITY_INVOICES.extra1,
        vendor: PARITY_ACTORS.vendorResearch,
        amountStroops: "2000001",
      }).contractError,
      { code: 14, name: "ExceedsMaxPerPayment" },
    );

    const visionPay1 = evaluateOperation(state, {
      action: "pay",
      sourceAccount: PARITY_ACTORS.vision,
      grantId: "vision",
      invoiceId: PARITY_INVOICES.v1,
      vendor: PARITY_ACTORS.vendorVision,
      amountStroops: "1000000",
    });
    assert.equal(visionPay1.ok, true);
    state = visionPay1.state;

    // Vision remaining is 2_000_000; maxPerPayment is 2_500_000; paying 2_500_000 triggers #15
    assert.deepEqual(
      evaluateOperation(state, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.vision,
        grantId: "vision",
        invoiceId: PARITY_INVOICES.vOverCap,
        vendor: PARITY_ACTORS.vendorVision,
        amountStroops: "2500000",
      }).contractError,
      { code: 15, name: "ExceedsGrantRemaining" },
    );

    // Duplicate invoice (#16) both same-grant and cross-grant, case-insensitive hex
    assert.deepEqual(
      evaluateOperation(state, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.vision,
        grantId: "vision",
        invoiceId: PARITY_INVOICES.v1.toUpperCase(),
        vendor: PARITY_ACTORS.vendorVision,
        amountStroops: "500000",
      }).contractError,
      { code: 16, name: "InvoiceAlreadyPaid" },
    );
    assert.deepEqual(
      evaluateOperation(state, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.research,
        grantId: "research",
        invoiceId: PARITY_INVOICES.v1,
        vendor: PARITY_ACTORS.vendorResearch,
        amountStroops: "500000",
      }).contractError,
      { code: 16, name: "InvoiceAlreadyPaid" },
    );

    // Revoked grant (#10 on pay, #18 on double revoke)
    const revRes = evaluateOperation(state, {
      action: "revoke",
      sourceAccount: PARITY_ACTORS.owner,
      grantId: "vision",
    });
    assert.equal(revRes.ok, true);
    state = revRes.state;
    assert.deepEqual(
      evaluateOperation(state, {
        action: "pay",
        sourceAccount: PARITY_ACTORS.vision,
        grantId: "vision",
        invoiceId: PARITY_INVOICES.extra2,
        vendor: PARITY_ACTORS.vendorVision,
        amountStroops: "500000",
      }).contractError,
      { code: 10, name: "GrantRevoked" },
    );
    assert.deepEqual(
      evaluateOperation(state, {
        action: "revoke",
        sourceAccount: PARITY_ACTORS.owner,
        grantId: "vision",
      }).contractError,
      { code: 18, name: "AlreadyRevoked" },
    );

    // #11 GrantExpired (and owner revoke still works at grantExpiry!)
    assert.deepEqual(
      evaluateOperation(
        state,
        {
          action: "pay",
          sourceAccount: PARITY_ACTORS.research,
          grantId: "research",
          invoiceId: PARITY_INVOICES.extra3,
          vendor: PARITY_ACTORS.vendorResearch,
          amountStroops: "500000",
        },
        { now: PARITY_TIMESTAMPS.grantExpiry },
      ).contractError,
      { code: 11, name: "GrantExpired" },
    );
    assert.equal(
      evaluateOperation(
        state,
        {
          action: "revoke",
          sourceAccount: PARITY_ACTORS.owner,
          grantId: "research",
        },
        { now: PARITY_TIMESTAMPS.grantExpiry },
      ).ok,
      true,
    );

    // #5 MissionExpired
    for (const op of [
      {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.outsider,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      {
        action: "fund",
        sourceAccount: PARITY_ACTORS.owner,
        amountStroops: "1000000",
      },
      {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "late_grant",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "100000",
        maxPerPaymentStroops: "100000",
        expiry: PARITY_TIMESTAMPS.missionExpiry + 10n,
      },
      {
        action: "pay",
        sourceAccount: PARITY_ACTORS.research,
        grantId: "research",
        invoiceId: PARITY_INVOICES.extra3,
        vendor: PARITY_ACTORS.vendorResearch,
        amountStroops: "100000",
      },
    ]) {
      assert.deepEqual(
        evaluateOperation(state, op, { now: PARITY_TIMESTAMPS.missionExpiry }).contractError,
        { code: 5, name: "MissionExpired" },
      );
    }
  });

  it("strictly separates local planner errors from ContractError #1..#23 and flags stale anchors", () => {
    const active = setupActiveMissionWithGrants();
    for (const vec of LOCAL_PLANNER_VECTORS) {
      const res = evaluateOperation(active, vec.operation);
      assert.equal(res.ok, false, vec.id);
      assert.equal(res.verificationLayer, "local_preflight", vec.id);
      assert.equal(res.errorKind, "local_planner", vec.id);
      assert.equal(res.localErrorCode, vec.expectedCode, vec.id);
      assert.equal(res.contractError, null, vec.id);
      assert.equal(res.state, active, vec.id);
    }

    // Manifest-level checks
    const baseManifest = buildCanonicalLifecycleManifest();
    const checks: Array<{ mutate: (m: Mutable<RawMissionManifest>) => void; expectedCode: string }> = [
      {
        mutate: (m) => {
          m.schemaVersion = "99.0";
        },
        expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_MALFORMED_MANIFEST,
      },
      {
        mutate: (m) => {
          m.networkPassphrase = "Public Global Stellar Network ; September 2015";
        },
        expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_WRONG_NETWORK,
      },
      {
        mutate: (m) => {
          m.contractId = PARITY_ACTORS.owner; // G... where C... required
        },
        expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS,
      },
      {
        mutate: (m) => {
          m.budget = 1.5; // float forbidden
        },
        expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT,
      },
      {
        mutate: (m) => {
          m.operations = [
            {
              opId: "c_signer",
              action: "fund",
              actorAlias: "vault",
              sourceAccount: PARITY_ACTORS.contractId,
              amountStroops: "1000000",
            },
          ];
        },
        expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_SOURCE_ACCOUNT,
      },
      {
        mutate: (m) => {
          m.operations = [
            {
              opId: "bad_gid",
              action: "revoke",
              actorAlias: "f402-owner",
              sourceAccount: PARITY_ACTORS.owner,
              grantId: "bad-grant!",
            },
          ];
        },
        expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID,
      },
      {
        mutate: (m) => {
          m.operations = [
            {
              opId: "bad_inv",
              action: "pay",
              actorAlias: "f402-research",
              sourceAccount: PARITY_ACTORS.research,
              grantId: "research",
              invoiceId: "0x" + makeDeterministicInvoiceHex(1),
              vendor: PARITY_ACTORS.vendorResearch,
              amountStroops: "1000",
            },
          ];
        },
        expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_INVALID_INVOICE_ID,
      },
      {
        mutate: (m) => {
          m.operations = [
            {
              opId: "bad_act",
              action: "drain_vault",
              actorAlias: "f402-owner",
              sourceAccount: PARITY_ACTORS.owner,
            },
          ];
        },
        expectedCode: LOCAL_PLANNER_ERRORS.LOCAL_UNKNOWN_ACTION,
      },
    ];

    for (const check of checks) {
      const cloned = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
      check.mutate(cloned);
      const valRes = validateMissionManifest(cloned);
      assert.equal(valRes.ok, false);
      assert.equal(valRes.verificationLayer, "local_preflight");
      assert.equal(valRes.errorKind, "local_planner");
      assert.equal(valRes.localErrorCode, check.expectedCode);
      assert.equal(valRes.contractError, null);
    }

    // Stale state anchor checks (status/balance mismatch and older ledger)
    const staleLedger = simulateMissionPlan(baseManifest, { currentLedger: 6494320 });
    assert.equal(staleLedger.ok, false);
    assert.equal(staleLedger.errorKind, "local_planner");
    assert.equal(staleLedger.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE);
    assert.equal(staleLedger.contractError, null);

    for (const field of ["status", "fundedStroops", "spentStroops", "unlockedStroops"] as const) {
      const staleManifest = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
      if (staleManifest.expectedStateAnchor) {
        staleManifest.expectedStateAnchor[field] = field === "status" ? 1 : "9999999";
      }
      const staleRes = simulateMissionPlan(staleManifest, { currentLedger: 6494325 });
      assert.equal(staleRes.ok, false, field);
      assert.equal(staleRes.errorKind, "local_planner", field);
      assert.equal(staleRes.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE, field);
      assert.equal(staleRes.contractError, null, field);
    }
  });

  it("exports JSON-safe manifest that round-trips cleanly through validateMissionManifest", () => {
    const active = setupActiveMissionWithGrants();
    const exported = exportSandboxToManifest(active, {
      operations: [
        {
          opId: "next_pay",
          action: "pay",
          actorAlias: "f402-research",
          sourceAccount: PARITY_ACTORS.research,
          grantId: "research",
          invoiceId: PARITY_INVOICES.r1,
          vendor: PARITY_ACTORS.vendorResearch,
          amount: "0.12",
        },
      ],
    });
    const roundTripJson = JSON.parse(JSON.stringify(exported)) as unknown;
    const validated = validateMissionManifest(roundTripJson);
    assert.equal(validated.ok, true);
    assert.equal(validated.manifest.budgetStroops, 10_000_000n);
    assert.equal(validated.manifest.actors.workers.length, 2);

    const sim = simulateMissionPlan(roundTripJson, {
      initialState: active,
      currentLedger: active.currentLedger,
    });
    assert.equal(sim.ok, true);
    assert.equal(sim.finalState?.spent, 1_200_000n);
    assert.equal(sim.finalState?.invariantOk, true);
  });
});

describe("Astra 6.2 Phase A/B regressions (Findings 2, 3, 4, 5, 6)", () => {
  it("Finding 2: enforces MAX_I128 and 7-decimal bounds on inputs and catches cumulative arithmetic overflow", () => {
    const maxI128 = (1n << 127n) - 1n;
    const twoPow127 = 1n << 127n;
    const twoPow128Plus123 = (1n << 128n) + 123n;

    // parseDecimalToStroops must accept <= MAX_I128 and reject 2^127 / 2^128+123 / >7 decimals
    assert.equal(parseDecimalToStroops(maxI128), maxI128);
    assert.throws(() => parseDecimalToStroops(twoPow127), /LOCAL_INVALID_AMOUNT/);
    assert.throws(() => parseDecimalToStroops(twoPow127.toString()), /LOCAL_INVALID_AMOUNT/);
    assert.throws(() => parseDecimalToStroops(twoPow128Plus123.toString()), /LOCAL_INVALID_AMOUNT/);
    assert.throws(() => parseDecimalToStroops("0.12345678"), /LOCAL_INVALID_AMOUNT/);

    const baseManifest = buildCanonicalLifecycleManifest();
    for (const badAmount of [twoPow127.toString(), twoPow128Plus123.toString()]) {
      const m = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
      m.budgetStroops = badAmount;
      const vRes = validateMissionManifest(m);
      assert.equal(vRes.ok, false);
      assert.equal(vRes.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT);
    }

    // Cumulative overflow on fund -> LOCAL_ARITHMETIC_OVERFLOW
    let sOverflow = createFreshState();
    const fundMax = evaluateOperation(sOverflow, {
      action: "fund",
      sourceAccount: PARITY_ACTORS.owner,
      amountStroops: maxI128.toString(),
    });
    assert.equal(fundMax.ok, true);
    sOverflow = fundMax.state;
    const fundOneMore = evaluateOperation(sOverflow, {
      action: "fund",
      sourceAccount: PARITY_ACTORS.owner,
      amountStroops: "1",
    });
    assert.equal(fundOneMore.ok, false);
    assert.equal(fundOneMore.errorKind, "local_planner");
    assert.equal(fundOneMore.localErrorCode, "LOCAL_ARITHMETIC_OVERFLOW");
    assert.equal(fundOneMore.contractError, null);
    assert.equal(fundOneMore.state, sOverflow);

    // computeAccountingInvariant rejects sum > MAX_I128
    const badInv = computeAccountingInvariant({
      funded: maxI128,
      spent: maxI128,
      unlocked: 1n,
      activeAllocated: 0n,
      refunded: 0n,
    });
    assert.equal(badInv.ok, false);
  });

  it("Finding 3: rejects op contractId/network conflicts, inconsistent budget/worker/fund/grant, and binds actorAlias", () => {
    const baseManifest = buildCanonicalLifecycleManifest();

    // 1. Conflicting operation.contractId must NOT be silently stripped
    const badOpContract = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    (badOpContract.operations![0] as Record<string, unknown>).contractId = PARITY_ACTORS.assetContractId;
    const resOpContract = validateMissionManifest(badOpContract);
    assert.equal(resOpContract.ok, false);

    // Matching operation.contractId is preserved
    const matchingContract = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    (matchingContract.operations![0] as Record<string, unknown>).contractId = baseManifest.contractId;
    const okOpContract = validateMissionManifest(matchingContract);
    assert.equal(okOpContract.ok, true);
    assert.equal(okOpContract.manifest?.operations[0].contractId, baseManifest.contractId);

    // 2. sum(fund ops) > budgetStroops must fail
    const overFund = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    overFund.budgetStroops = "9000000";
    delete overFund.budget;
    assert.equal(validateMissionManifest(overFund).ok, false);

    // 3. worker maxPerPayment > cap, expiry > missionExpiry, sum(worker.cap) > budget
    const overWorkerCaps = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    overWorkerCaps.actors!.workers![0].capStroops = "8000000";
    assert.equal(validateMissionManifest(overWorkerCaps).ok, false);

    const badMax = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    badMax.actors!.workers![0].maxPerPaymentStroops = "5000000";
    assert.equal(validateMissionManifest(badMax).ok, false);

    const badExp = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    badExp.actors!.workers![0].expiry = (PARITY_TIMESTAMPS.missionExpiry + 1n).toString();
    assert.equal(validateMissionManifest(badExp).ok, false);

    // 4. grant op contradicting declared worker entry
    const mismatchGrant = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    (mismatchGrant.operations![3] as Record<string, unknown>).capStroops = "5000000";
    assert.equal(validateMissionManifest(mismatchGrant).ok, false);

    // 5. actorAlias <-> sourceAccount mismatch
    const badAlias = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    (badAlias.operations![0] as Record<string, unknown>).actorAlias = "f402-manager";
    assert.equal(validateMissionManifest(badAlias).ok, false);

    // 6. Explicit budget ceiling label in manifestPolicySummary
    const okValidated = validateMissionManifest(baseManifest) as unknown as Record<string, unknown>;
    const summary = okValidated.manifestPolicySummary as Record<string, unknown> | undefined;
    assert.ok(summary && typeof summary.budgetCeilingNote === "string");
    assert.ok((summary.budgetCeilingNote as string).toLowerCase().includes("ceiling"));
  });

  it("Finding 4: enforces monotonic simulation clock and rejects historical overrides in live mode", () => {
    const active = setupActiveMissionWithGrants();
    const backRes = evaluateOperation(
      active,
      { action: "close", sourceAccount: PARITY_ACTORS.owner },
      { now: PARITY_TIMESTAMPS.nowStart - 10n },
    );
    assert.equal(backRes.ok, false);
    assert.equal(backRes.errorKind, "local_planner");
    assert.equal(backRes.localErrorCode, "LOCAL_INVALID_TIMESTAMP");

    // Sequence going backward inside manifest fails
    const baseManifest = buildCanonicalLifecycleManifest();
    const backwardPlan = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    (backwardPlan.operations![1] as Record<string, unknown>).timestamp = (
      PARITY_TIMESTAMPS.nowStart + 50n
    ).toString();
    (backwardPlan.operations![2] as Record<string, unknown>).timestamp = (
      PARITY_TIMESTAMPS.nowStart + 10n
    ).toString();
    const backSim = simulateMissionPlan(backwardPlan, { now: PARITY_TIMESTAMPS.nowStart });
    assert.equal(backSim.ok, false);
    assert.equal(backSim.localErrorCode, "LOCAL_INVALID_TIMESTAMP");

    // lockLiveClock rejects any historical op.timestamp override
    const historicalLive = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    (historicalLive.operations![0] as Record<string, unknown>).timestamp = (
      PARITY_TIMESTAMPS.nowStart + 10n
    ).toString();
    const lockedSim = simulateMissionPlan(historicalLive, {
      initialState: createFreshState(PARITY_TIMESTAMPS.nowStart + 50n),
      now: PARITY_TIMESTAMPS.nowStart + 50n,
      lockLiveClock: true,
    });
    assert.equal(lockedSim.ok, false);
    assert.equal(lockedSim.localErrorCode, "LOCAL_INVALID_TIMESTAMP");
  });

  it("Finding 5: preserves Expired Boundary Demo clock, rejects fake anchors, and compares full replay state", () => {
    const startNow = PARITY_TIMESTAMPS.grantExpiry - 3600n;
    let state = createFreshState(startNow);
    const setup = [
      {
        opId: "s_ap1",
        action: "approve_pair",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        timestamp: startNow.toString(),
      },
      {
        opId: "s_ap2",
        action: "approve_pair",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.vision,
        vendor: PARITY_ACTORS.vendorVision,
        timestamp: startNow.toString(),
      },
      {
        opId: "s_fund",
        action: "fund",
        actorAlias: "f402-owner",
        sourceAccount: PARITY_ACTORS.owner,
        amount: "1.00",
        timestamp: startNow.toString(),
      },
      {
        opId: "s_g1",
        action: "grant",
        actorAlias: "f402-manager",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "research",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        cap: "0.40",
        maxPerPayment: "0.20",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
        timestamp: startNow.toString(),
      },
      {
        opId: "s_g2",
        action: "grant",
        actorAlias: "f402-manager",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "vision",
        agent: PARITY_ACTORS.vision,
        vendor: PARITY_ACTORS.vendorVision,
        cap: "0.30",
        maxPerPayment: "0.25",
        expiry: (PARITY_TIMESTAMPS.grantExpiry + 3_600n).toString(),
        timestamp: startNow.toString(),
      },
    ];
    for (const op of setup) {
      const r = evaluateOperation(state, op);
      assert.equal(r.ok, true);
      state = r.state;
    }

    // Advance clock directly to grantExpiry (mirrors advanceClock in Expired Boundary Demo)
    const expiredState = createSandboxState({
      ...state,
      now: PARITY_TIMESTAMPS.grantExpiry,
      currentLedger: 0,
    });

    // Must NEVER auto-fabricate an expectedStateAnchor from currentLedger=6494325 or simulated state
    const exported = exportSandboxToManifest(expiredState, {
      ownerAlias: "f402-owner",
      managerAlias: "f402-manager",
      initialTimestamp: startNow.toString(),
      evaluationTimestamp: expiredState.now.toString(),
      operations: setup,
    });
    assert.equal(exported.expectedStateAnchor, undefined);
    assert.throws(() =>
      exportSandboxToManifest(expiredState, {
        includeAnchor: true,
        operations: setup,
      }),
    );

    const replay = simulateMissionPlan(exported);
    assert.equal(replay.ok, true);
    assert.equal(replay.finalState?.now, PARITY_TIMESTAMPS.grantExpiry);

    // Research must be EXPIRED (2) while Vision stays ACTIVE (0)
    const cmp = compareSandboxAndReplayStates(
      expiredState,
      setup.map((op) => ({ op, succeeded: true })),
      replay,
    );
    assert.equal(cmp.ok, true);

    // Mutate finalState.spent or now -> compareSandboxAndReplayStates must detect mismatch
    const badReplay = {
      ...replay,
      finalState: {
        ...replay.finalState!,
        spent: 999n,
      },
    };
    const badCmp = compareSandboxAndReplayStates(
      expiredState,
      setup.map((op) => ({ op, succeeded: true })),
      badReplay,
    );
    assert.equal(badCmp.ok, false);
    assert.ok(badCmp.mismatches.length > 0);
  });

  it("Finding 6: blocks secret-shaped and malformed inputs from export and copy/download", () => {
    const fakeSecretKey = "S" + "A".repeat(55);
    assert.equal(containsSecretShapedValue(fakeSecretKey), true);
    assert.equal(containsSecretShapedValue({ nested: `key=${fakeSecretKey}` }), true);
    assert.equal(containsSecretShapedValue(PARITY_ACTORS.owner), false);

    const recorded = [
      {
        op: {
          opId: "good_pay",
          action: "pay",
          actorAlias: "f402-research",
          sourceAccount: PARITY_ACTORS.research,
          grantId: "research",
          invoiceId: PARITY_INVOICES.r1,
          vendor: PARITY_ACTORS.vendorResearch,
          amount: "0.12",
        },
        succeeded: true,
      },
      {
        op: {
          opId: "secret_probe",
          action: "approve_pair",
          actorAlias: "f402-owner",
          sourceAccount: PARITY_ACTORS.owner,
          agent: PARITY_ACTORS.research,
          vendor: fakeSecretKey,
        },
        succeeded: false,
      },
      {
        op: {
          opId: "bad_amt_probe",
          action: "fund",
          actorAlias: "f402-owner",
          sourceAccount: PARITY_ACTORS.owner,
          amount: "not-a-number",
        },
        succeeded: false,
      },
      {
        op: {
          opId: "contract_signer_probe",
          action: "fund",
          actorAlias: "f402-owner",
          sourceAccount: PARITY_ACTORS.contractId,
          amount: "0.10",
        },
        succeeded: false,
      },
    ];

    const sanitizedWithRejected = sanitizeExportableOperations(recorded, { includeRejected: true });
    assert.equal(sanitizedWithRejected.excludedSecretCount, 1);
    assert.equal(sanitizedWithRejected.excludedMalformedCount, 2);
    assert.equal(sanitizedWithRejected.operations.length, 1);

    const releaseDeniedSecret = guardManifestTextForRelease(
      `{"secret":"${fakeSecretKey}"}`,
      validateMissionManifest(buildCanonicalLifecycleManifest()),
    );
    assert.equal(releaseDeniedSecret.ok, false);

    const releaseDeniedInvalid = guardManifestTextForRelease(
      "{}",
      validateMissionManifest({ invalid: true }),
    );
    assert.equal(releaseDeniedInvalid.ok, false);
  });
});

describe("Astra 6.2 R2 regressions (Findings 1, 2, 3, 4, 5)", () => {
  it("Finding 1: failed op at grantExpiry does not roll back clock for subsequent timestamp-less op", () => {
    const startNow = PARITY_TIMESTAMPS.grantExpiry - 3600n;
    const baseManifest = buildCanonicalLifecycleManifest();
    const boundaryPlan: Mutable<RawMissionManifest> = {
      schemaVersion: baseManifest.schemaVersion,
      networkPassphrase: baseManifest.networkPassphrase,
      contractId: baseManifest.contractId,
      assetContractId: baseManifest.assetContractId,
      actors: baseManifest.actors,
      budget: baseManifest.budget,
      missionExpiry: baseManifest.missionExpiry,
      initialTimestamp: startNow.toString(),
      operations: [
        baseManifest.operations![0], // approve_pair research
        baseManifest.operations![1], // approve_pair vision
        baseManifest.operations![2], // fund 1.00
        baseManifest.operations![3], // grant research
        baseManifest.operations![4], // grant vision
        {
          opId: "pay_at_expiry_fail",
          action: "pay",
          actorAlias: "f402-research",
          sourceAccount: PARITY_ACTORS.research,
          grantId: "research",
          invoiceId: PARITY_INVOICES.r1,
          vendor: PARITY_ACTORS.vendorResearch,
          amount: "0.10",
          timestamp: PARITY_TIMESTAMPS.grantExpiry.toString(),
        },
        {
          opId: "pay_after_expiry_no_ts",
          action: "pay",
          actorAlias: "f402-research",
          sourceAccount: PARITY_ACTORS.research,
          grantId: "research",
          invoiceId: PARITY_INVOICES.r2,
          vendor: PARITY_ACTORS.vendorResearch,
          amount: "0.10",
        },
      ],
    };

    const sim = simulateMissionPlan(boundaryPlan);
    assert.equal(sim.ok, false);
    assert.equal(sim.steps[5].ok, false);
    assert.deepEqual(sim.steps[5].contractError, { code: 11, name: "GrantExpired" });
    // Second op without timestamp MUST stay at grantExpiry and also fail #11 GrantExpired!
    assert.equal(sim.steps[6].ok, false);
    assert.deepEqual(sim.steps[6].contractError, { code: 11, name: "GrantExpired" });
    assert.equal(sim.finalState?.now, PARITY_TIMESTAMPS.grantExpiry);

    // evaluationTimestamp earlier than an attempted op timestamp MUST fail LOCAL_INVALID_TIMESTAMP
    const evalBeforeAttempt: Mutable<RawMissionManifest> = {
      ...boundaryPlan,
      evaluationTimestamp: (PARITY_TIMESTAMPS.grantExpiry - 10n).toString(),
    };
    const badEvalSim = simulateMissionPlan(evalBeforeAttempt);
    assert.equal(badEvalSim.ok, false);
    assert.equal(badEvalSim.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_TIMESTAMP);
  });

  it("Finding 2: blocks undeclared/typo grantId bypass, enforces total budgetStroops with initialState.funded, and rejects C... worker agents", () => {
    const baseManifest = buildCanonicalLifecycleManifest();

    // Typo grantId ("research_typo") with inflated maxPerPayment ("0.35" <= cap "0.40") and pay ("0.35") bypassing declared 0.20 max
    const typoManifest = JSON.parse(JSON.stringify(baseManifest)) as Mutable<RawMissionManifest>;
    const grantOp = typoManifest.operations![3] as Record<string, unknown>;
    grantOp.grantId = "research_typo";
    grantOp.maxPerPayment = "0.35";
    delete grantOp.maxPerPaymentStroops;
    const payOp = typoManifest.operations![5] as Record<string, unknown>;
    payOp.grantId = "research_typo";
    payOp.amount = "0.35";
    delete payOp.amountStroops;

    const typoVal = validateMissionManifest(typoManifest);
    assert.equal(typoVal.ok, false);
    assert.equal(typoVal.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_GRANT_ID);

    // Check explicit total_mission_funded_ceiling policy summary label
    const okVal = validateMissionManifest(baseManifest) as {
      ok: boolean;
      manifestPolicySummary?: ManifestPolicySummary & {
        budgetScope?: string;
        plannedAdditionalFundStroops?: bigint;
      };
    };
    assert.equal(okVal.ok, true);
    assert.equal(okVal.manifestPolicySummary?.budgetScope, "total_mission_funded_ceiling");
    assert.equal(okVal.manifestPolicySummary?.plannedAdditionalFundStroops, 10_000_000n);

    // initialState.funded + planned fund ops exceeding budgetStroops must fail closed
    const active = setupActiveMissionWithGrants();
    const overTotalBudgetManifest: Mutable<RawMissionManifest> = {
      schemaVersion: "1.0",
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      contractId: active.contractId,
      assetContractId: active.assetContractId,
      actors: {
        owner: { alias: "f402-owner", address: active.owner },
        manager: { alias: "f402-manager", address: active.manager },
        workers: baseManifest.actors!.workers,
      },
      budgetStroops: "10000000", // Total ceiling is 1.00 USDC, and active already funded 1.00 USDC!
      missionExpiry: active.missionExpiry.toString(),
      operations: [
        {
          opId: "extra_fund_over_ceiling",
          action: "fund",
          actorAlias: "f402-owner",
          sourceAccount: active.owner,
          amountStroops: "1000000",
        },
      ],
    };
    const overBudgetSim = simulateMissionPlan(overTotalBudgetManifest, {
      initialState: active,
      currentLedger: active.currentLedger,
    });
    assert.equal(overBudgetSim.ok, false);
    assert.equal(overBudgetSim.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT);

    // Parity: C... worker agent must be rejected by evaluateOperation as LOCAL_INVALID_ADDRESS (same as manifest G-account rule)
    const distinctContractId = "CC6FPUHVEMPG5SF5A6WVHNW5R3GQKEOLNZHVFYJEKJWRK2DSB5KTPLKR";
    const cWorkerApprove = evaluateOperation(createFreshState(), {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: distinctContractId,
      vendor: PARITY_ACTORS.vendorResearch,
    });
    assert.equal(cWorkerApprove.ok, false);
    assert.equal(cWorkerApprove.errorKind, "local_planner");
    assert.equal(cWorkerApprove.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_ADDRESS);
  });

  it("Finding 3: simulateMissionPlan rejects initialState whose identity differs from manifest", () => {
    const manifest = JSON.parse(JSON.stringify(buildCanonicalLifecycleManifest())) as Mutable<RawMissionManifest>;
    delete manifest.expectedStateAnchor;
    const mismatchOwnerState = createSandboxState({
      contractId: PARITY_ACTORS.contractId,
      assetContractId: PARITY_ACTORS.assetContractId,
      owner: PARITY_ACTORS.outsider,
      manager: PARITY_ACTORS.manager,
      missionExpiry: PARITY_TIMESTAMPS.missionExpiry,
      now: PARITY_TIMESTAMPS.nowStart,
    });
    const res = simulateMissionPlan(manifest, { initialState: mismatchOwnerState });
    assert.equal(res.ok, false);
    assert.equal(res.errorKind, "local_planner");
    assert.equal(res.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_STALE_STATE);
  });

  it("Finding 4: secret redaction builds safe static actionLabel and replay checks full grant fields & blocks divergence", () => {
    const syntheticSeed = "S" + "A".repeat(55);
    const mod = sandboxExport as Record<string, unknown>;
    assert.equal(typeof mod.buildRedactedSecretLogFields, "function");
    const redactedFn = mod.buildRedactedSecretLogFields as (action?: string | null) => {
      badgeText: string;
      actionLabel: string;
      actorLabel: string;
      sourceAccountLabel: string;
      message: string;
      affectedSummary: string;
    };
    const fields = redactedFn("fund");
    assert.equal(fields.actionLabel.includes(syntheticSeed), false);
    assert.equal(fields.actionLabel, "Owner Fund (fund)");
    assert.equal(fields.sourceAccountLabel, "[REDACTED]");

    // Static source check: mission-sandbox.tsx must not put raw item.label in redacted log or miss Fund Amount in secret guard
    const sandboxSrc = fs.readFileSync(
      path.join(process.cwd(), "src", "components", "mission-sandbox.tsx"),
      "utf8",
    );
    assert.equal(sandboxSrc.includes("buildRedactedSecretLogFields"), true);
    assert.equal(sandboxSrc.includes("actionLabel: item.label"), false);

    // Full grant metadata comparison in compareSandboxAndReplayStates (cap, maxPerPayment, expiry, agent, vendor)
    const active = setupActiveMissionWithGrants();
    const exported = exportSandboxToManifest(active, {
      initialTimestamp: active.now.toString(),
      evaluationTimestamp: active.now.toString(),
      operations: [],
    });
    const baseReplay = simulateMissionPlan(exported, { initialState: active, currentLedger: 0 });
    assert.equal(baseReplay.ok, true);

    const mutatedGrantReplay = {
      ...baseReplay,
      finalState: {
        ...baseReplay.finalState!,
        grants: baseReplay.finalState!.grants.map((g, i) =>
          i === 0 ? { ...g, maxPerPayment: g.maxPerPayment + 1n } : g,
        ),
      },
    };
    const divCheck = compareSandboxAndReplayStates(active, [], mutatedGrantReplay);
    assert.equal(divCheck.ok, false);
    assert.ok(divCheck.mismatches.length > 0);

    // Guard blocks Copy/Download whenever replayComparison is not ok
    const releaseGuardFn = guardManifestTextForRelease as (
      text: string,
      val: ReturnType<typeof validateMissionManifest>,
      obj: unknown,
      cmp?: { ok: boolean; mismatches: readonly string[] },
    ) => { ok: boolean; reason: string | null };
    const blockedByDivergence = releaseGuardFn(
      JSON.stringify(exported, null, 2),
      validateMissionManifest(exported),
      exported,
      divCheck,
    );
    assert.equal(blockedByDivergence.ok, false);
  });

  it("Finding 5: landing-home removes invalid --simulate flag and mission-control distinguishes local CLI failures from contract simulation rejections", () => {
    const landingSrc = fs.readFileSync(
      path.join(process.cwd(), "src", "components", "landing-home.tsx"),
      "utf8",
    );
    assert.equal(landingSrc.includes("--simulate"), false);
    assert.equal(landingSrc.includes("node sdk/cli.mjs --manifest sdk/examples/mission-v2-inspect.json --json"), true);

    const panelSrc = fs.readFileSync(
      path.join(process.cwd(), "src", "components", "mission-control.tsx"),
      "utf8",
    );
    assert.equal(
      panelSrc.includes('rej.rejectionKind === "contract_simulation"'),
      true,
    );
    // Secondary tag must branch on rejectionKind so local CLI signer failures do NOT show "Rejected during simulation"
    assert.equal(
      panelSrc.includes('{rej.status}'),
      false,
    );
  });
});

describe("R6 custom actor deterministic aliases & non-silent max_per_payment", () => {
  const knownActors = {
    owner: { alias: "f402-owner", address: PARITY_ACTORS.owner, role: "owner" },
    manager: { alias: "f402-manager", address: PARITY_ACTORS.manager, role: "manager" },
    research: { alias: "f402-research", address: PARITY_ACTORS.research, role: "worker" },
    vision: { alias: "f402-vision", address: PARITY_ACTORS.vision, role: "worker" },
    vendor_research: {
      alias: "f402-vendor-research",
      address: PARITY_ACTORS.vendorResearch,
      role: "vendor",
    },
    vendor_vision: {
      alias: "f402-vendor-vision",
      address: PARITY_ACTORS.vendorVision,
      role: "vendor",
    },
  };

  it("assigns deterministic unique aliases per custom address while keeping known actor aliases and redacting secrets", () => {
    const mod = sandboxExport as Record<string, unknown>;
    assert.equal(typeof mod.resolveActorAlias, "function");
    const resolveActorAliasFn = mod.resolveActorAlias as (
      addr: string,
      actors?: typeof knownActors,
    ) => string;

    // Known actors preserve exact aliases
    assert.equal(resolveActorAliasFn(PARITY_ACTORS.owner, knownActors), "f402-owner");
    assert.equal(resolveActorAliasFn(PARITY_ACTORS.research, knownActors), "f402-research");
    assert.equal(
      resolveActorAliasFn(PARITY_ACTORS.vendorVision, knownActors),
      "f402-vendor-vision",
    );

    const customA = makeDeterministicAccountKey(0xc1, 1);
    const customB = makeDeterministicAccountKey(0xc1, 2);
    assert.notEqual(customA, customB);

    const aliasA1 = resolveActorAliasFn(customA, knownActors);
    const aliasA2 = resolveActorAliasFn(customA, knownActors);
    const aliasB = resolveActorAliasFn(customB, knownActors);

    // Same address -> identical deterministic alias; different address -> different alias; never "custom-actor"
    assert.equal(aliasA1, aliasA2);
    assert.notEqual(aliasA1, aliasB);
    assert.notEqual(aliasA1, "custom-actor");
    assert.notEqual(aliasB, "custom-actor");
    assert.equal(aliasA1.length > 0 && aliasB.length > 0, true);

    // Secret-shaped input never echoes secret
    const syntheticSeed = "S" + "A".repeat(55);
    const redactedAlias = resolveActorAliasFn(syntheticSeed, knownActors);
    assert.equal(redactedAlias, "redacted-actor");
    assert.equal(containsSecretShapedValue(redactedAlias), false);
  });

  it("completes end-to-end two-custom-actor grant -> pay -> export -> re-parse -> validate -> replay -> release guard", () => {
    const mod = sandboxExport as Record<string, unknown>;
    assert.equal(typeof mod.resolveActorAlias, "function");
    const resolveActorAliasFn = mod.resolveActorAlias as (
      addr: string,
      actors?: typeof knownActors,
    ) => string;

    const customWorkerA = makeDeterministicAccountKey(0xc2, 1);
    const customWorkerB = makeDeterministicAccountKey(0xc2, 2);
    const customVendorA = makeDeterministicAccountKey(0xc2, 3);
    const customVendorB = makeDeterministicAccountKey(0xc2, 4);

    let state = createFreshState();
    const recorded: Array<{
      op: Record<string, unknown>;
      succeeded: boolean;
      decision: {
        ok: boolean;
        errorKind: "local_planner" | "contract_rule" | null;
        localErrorCode: string | null;
        contractError: { readonly code: number; readonly name: string } | null;
      };
    }> = [];

    const batch = [
      {
        opId: "r6_ap_a",
        action: "approve_pair",
        actorAlias: resolveActorAliasFn(PARITY_ACTORS.owner, knownActors),
        sourceAccount: PARITY_ACTORS.owner,
        agent: customWorkerA,
        vendor: customVendorA,
        timestamp: state.now.toString(),
      },
      {
        opId: "r6_ap_b",
        action: "approve_pair",
        actorAlias: resolveActorAliasFn(PARITY_ACTORS.owner, knownActors),
        sourceAccount: PARITY_ACTORS.owner,
        agent: customWorkerB,
        vendor: customVendorB,
        timestamp: state.now.toString(),
      },
      {
        opId: "r6_fund",
        action: "fund",
        actorAlias: resolveActorAliasFn(PARITY_ACTORS.owner, knownActors),
        sourceAccount: PARITY_ACTORS.owner,
        amount: "1.00",
        timestamp: state.now.toString(),
      },
      {
        opId: "r6_g_a",
        action: "grant",
        actorAlias: resolveActorAliasFn(PARITY_ACTORS.manager, knownActors),
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "custom_a",
        agent: customWorkerA,
        vendor: customVendorA,
        cap: "0.35",
        maxPerPayment: "0.20",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
        timestamp: state.now.toString(),
      },
      {
        opId: "r6_g_b",
        action: "grant",
        actorAlias: resolveActorAliasFn(PARITY_ACTORS.manager, knownActors),
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "custom_b",
        agent: customWorkerB,
        vendor: customVendorB,
        cap: "0.25",
        maxPerPayment: "0.15",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
        timestamp: state.now.toString(),
      },
      {
        opId: "r6_pay_a",
        action: "pay",
        actorAlias: resolveActorAliasFn(customWorkerA, knownActors),
        sourceAccount: customWorkerA,
        grantId: "custom_a",
        invoiceId: makeDeterministicInvoiceHex(211),
        vendor: customVendorA,
        amount: "0.12",
        timestamp: state.now.toString(),
      },
      {
        opId: "r6_pay_b",
        action: "pay",
        actorAlias: resolveActorAliasFn(customWorkerB, knownActors),
        sourceAccount: customWorkerB,
        grantId: "custom_b",
        invoiceId: makeDeterministicInvoiceHex(212),
        vendor: customVendorB,
        amount: "0.10",
        timestamp: state.now.toString(),
      },
    ];

    for (const op of batch) {
      const dec = evaluateOperation(state, op as Parameters<typeof evaluateOperation>[1], {
        now: state.now,
      });
      assert.equal(dec.ok, true, `${op.opId}: ${dec.message}`);
      state = dec.state;
      recorded.push({
        op,
        succeeded: dec.ok,
        decision: {
          ok: dec.ok,
          errorKind: dec.errorKind,
          localErrorCode: dec.localErrorCode,
          contractError: dec.contractError,
        },
      });
    }

    const workers = state.grants.map((g) => ({
      alias: resolveActorAliasFn(g.agent, knownActors),
      address: g.agent,
      grantId: g.grantId,
      vendorAlias: resolveActorAliasFn(g.vendor, knownActors),
      vendorAddress: g.vendor,
      capStroops: g.cap.toString(),
      maxPerPaymentStroops: g.maxPerPayment.toString(),
      expiry: g.expiry.toString(),
    }));
    assert.notEqual(workers[0].alias, workers[1].alias);
    assert.notEqual(workers[0].vendorAlias, workers[1].vendorAlias);

    const exported = exportSandboxToManifest(state, {
      ownerAlias: knownActors.owner.alias,
      managerAlias: knownActors.manager.alias,
      workers,
      initialTimestamp: PARITY_TIMESTAMPS.nowStart.toString(),
      evaluationTimestamp: state.now.toString(),
      operations: batch,
    });
    const manifestJson = JSON.stringify(exported, null, 2);
    const reparsed = JSON.parse(manifestJson) as RawMissionManifest;
    const validation = validateMissionManifest(reparsed);
    assert.equal(validation.ok, true, validation.ok ? "" : validation.message);

    const replay = simulateMissionPlan(reparsed, {
      initialState: createFreshState(),
      currentLedger: 6494325,
    });
    assert.equal(replay.ok, true, replay.message);
    assert.equal(replay.finalState?.spent, 2_200_000n);
    assert.equal(replay.finalState?.unlocked, 4_000_000n);
    assert.equal(replay.finalState?.activeAllocated, 3_800_000n);

    const cmp = compareSandboxAndReplayStates(
      state,
      recorded as Parameters<typeof compareSandboxAndReplayStates>[1],
      replay,
    );
    assert.equal(cmp.ok, true, cmp.mismatches.join("; "));

    const release = guardManifestTextForRelease(manifestJson, validation, exported, cmp);
    assert.equal(release.ok, true, release.reason ?? "");
  });

  it("supports max_per_payment consistently and fails closed on contradictions without silent fallback", () => {
    const customWorker = makeDeterministicAccountKey(0xc3, 1);
    const customVendor = makeDeterministicAccountKey(0xc3, 2);

    const makeBaseManifest = (workerOverrides: Record<string, unknown>, grantOpOverrides?: Record<string, unknown>) => {
      const workerBase: Record<string, unknown> = {
        alias: "custom-worker-221",
        address: customWorker,
        grantId: "snake_worker",
        vendorAlias: "custom-vendor-222",
        vendorAddress: customVendor,
        capStroops: "4000000",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
        ...workerOverrides,
      };
      const grantBase: Record<string, unknown> = {
        opId: "op_grant_snake",
        action: "grant",
        actorAlias: "f402-manager",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "snake_worker",
        agent: customWorker,
        vendor: customVendor,
        cap: "0.40",
        expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
        ...(grantOpOverrides ?? { max_per_payment: "0.20" }),
      };
      return {
        schemaVersion: "1.0",
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        contractId: PARITY_ACTORS.contractId,
        assetContractId: PARITY_ACTORS.assetContractId,
        actors: {
          owner: { alias: "f402-owner", address: PARITY_ACTORS.owner },
          manager: { alias: "f402-manager", address: PARITY_ACTORS.manager },
          workers: [workerBase],
        },
        budget: "1.00",
        missionExpiry: PARITY_TIMESTAMPS.missionExpiry.toString(),
        operations: [
          {
            opId: "op_ap_snake",
            action: "approve_pair",
            actorAlias: "f402-owner",
            sourceAccount: PARITY_ACTORS.owner,
            agent: customWorker,
            vendor: customVendor,
          },
          {
            opId: "op_fund_snake",
            action: "fund",
            actorAlias: "f402-owner",
            sourceAccount: PARITY_ACTORS.owner,
            amount: "1.00",
          },
          grantBase,
        ],
      };
    };

    // 1. Worker with only max_per_payment -> normalized to 2_000_000n and enforced against grant op
    const validSnake = validateMissionManifest(makeBaseManifest({ max_per_payment: "0.20" }));
    assert.equal(validSnake.ok, true, validSnake.ok ? "" : validSnake.message);
    assert.equal(validSnake.manifest?.actors.workers[0].maxPerPaymentStroops, 2_000_000n);

    const validSnakeStroops = validateMissionManifest(
      makeBaseManifest({ max_per_payment_stroops: "2000000" }),
    );
    assert.equal(validSnakeStroops.ok, true, validSnakeStroops.ok ? "" : validSnakeStroops.message);
    assert.equal(validSnakeStroops.manifest?.actors.workers[0].maxPerPaymentStroops, 2_000_000n);

    // Enforces worker max_per_payment ceiling on grant op (0.25 > 0.20 -> LOCAL_INVALID_AMOUNT)
    const exceedsSnakeLimit = validateMissionManifest(
      makeBaseManifest({ max_per_payment: "0.20" }, { maxPerPayment: "0.25" }),
    );
    assert.equal(exceedsSnakeLimit.ok, false);
    assert.equal(exceedsSnakeLimit.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT);

    // 2. Worker with contradicting maxPerPayment and max_per_payment -> MUST NOT silently ignore max_per_payment
    const workerConflict = validateMissionManifest(
      makeBaseManifest({ maxPerPayment: "0.20", max_per_payment: "0.50" }),
    );
    assert.equal(workerConflict.ok, false);
    assert.equal(workerConflict.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT);

    // 3. Worker with valid maxPerPayment + invalid max_per_payment -> MUST reject
    const workerBadSnake = validateMissionManifest(
      makeBaseManifest({ maxPerPayment: "0.20", max_per_payment: "bad" }),
    );
    assert.equal(workerBadSnake.ok, false);
    assert.equal(workerBadSnake.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT);

    // 4. Operation with contradicting maxPerPayment / max_per_payment or stroops variants -> MUST reject
    const opConflictDecimal = validateMissionManifest(
      makeBaseManifest({ max_per_payment: "0.20" }, { maxPerPayment: "0.20", max_per_payment: "0.50" }),
    );
    assert.equal(opConflictDecimal.ok, false);
    assert.equal(opConflictDecimal.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT);

    const opConflictStroops = validateMissionManifest(
      makeBaseManifest(
        { max_per_payment: "0.20" },
        { maxPerPaymentStroops: "2000000", max_per_payment_stroops: "3000000" },
      ),
    );
    assert.equal(opConflictStroops.ok, false);
    assert.equal(opConflictStroops.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT);

    // 5. Direct evaluateOperation rejects contradicting camelCase/snake_case grant op
    const active = setupActiveMissionWithGrants();
    const evalConflict = evaluateOperation(active, {
      action: "grant",
      sourceAccount: PARITY_ACTORS.manager,
      grantId: "conflict_g",
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
      cap: "0.20",
      maxPerPayment: "0.10",
      expiry: PARITY_TIMESTAMPS.grantExpiry,
      ...({ max_per_payment: "0.20" } as Record<string, unknown>),
    });
    assert.equal(evalConflict.ok, false);
    assert.equal(evalConflict.errorKind, "local_planner");
    assert.equal(evalConflict.localErrorCode, LOCAL_PLANNER_ERRORS.LOCAL_INVALID_AMOUNT);

    // 6. sanitizeExportableOperations excludes grant op with contradicting max_per_payment
    const sanitized = sanitizeExportableOperations(
      [
        {
          op: {
            opId: "bad_conflict_grant",
            action: "grant",
            sourceAccount: PARITY_ACTORS.manager,
            grantId: "conflict_g",
            agent: PARITY_ACTORS.research,
            vendor: PARITY_ACTORS.vendorResearch,
            cap: "0.20",
            maxPerPayment: "0.10",
            expiry: PARITY_TIMESTAMPS.grantExpiry.toString(),
            ...({ max_per_payment: "0.20" } as Record<string, unknown>),
          },
          succeeded: false,
        },
      ],
      { includeRejected: true },
    );
    assert.equal(sanitized.operations.length, 0);
    assert.equal(sanitized.excludedMalformedCount, 1);
  });
});

describe("R7 precondition-safe 1-click probe planner (QA Bugs 1, 2, 3 & edge states)", () => {
  const knownActors = {
    owner: { alias: "f402-owner", address: PARITY_ACTORS.owner, role: "owner" },
    manager: { alias: "f402-manager", address: PARITY_ACTORS.manager, role: "manager" },
    research: { alias: "f402-research", address: PARITY_ACTORS.research, role: "worker" },
    vision: { alias: "f402-vision", address: PARITY_ACTORS.vision, role: "worker" },
    vendor_research: {
      alias: "f402-vendor-research",
      address: PARITY_ACTORS.vendorResearch,
      role: "vendor",
    },
    vendor_vision: {
      alias: "f402-vendor-vision",
      address: PARITY_ACTORS.vendorVision,
      role: "vendor",
    },
  };

  type PlannedProbeResult = {
    readonly ready: boolean;
    readonly actionLabel: string;
    readonly expectedOutcome?: string;
    readonly reason?: string;
    readonly batch?: ReadonlyArray<{
      readonly label: string;
      readonly attemptedAmountText?: string | null;
      readonly op: Parameters<typeof evaluateOperation>[1];
    }>;
  };

  const getPlanner = (): ((
    probeId: string,
    state: SandboxState,
    actors: typeof knownActors,
    opts?: { invoiceSeq?: number; nextOpSeq?: number },
  ) => PlannedProbeResult) => {
    const mod = sandboxExport as Record<string, unknown>;
    assert.equal(typeof mod.planSandboxProbe, "function");
    return mod.planSandboxProbe as (
      probeId: string,
      state: SandboxState,
      actors: typeof knownActors,
      opts?: { invoiceSeq?: number; nextOpSeq?: number },
    ) => PlannedProbeResult;
  };

  function runPlannedBatch(state: SandboxState, plan: PlannedProbeResult) {
    assert.equal(plan.ready, true, plan.reason ?? "Expected plan.ready === true");
    assert.ok(plan.batch && plan.batch.length > 0);
    let cur = state;
    const decisions = [];
    for (const item of plan.batch) {
      const dec = evaluateOperation(cur, item.op, { now: cur.now });
      decisions.push(dec);
      if (dec.ok) cur = dec.state;
    }
    return { finalState: cur, decisions };
  }

  it("QA Bug #1 (#15): Active Mission reset selects Vision (0.30/0.25), avoids Research (0.40/0.20), and blocks virtual spend when impossible", () => {
    const planSandboxProbe = getPlanner();
    const active = setupActiveMissionWithGrants();
    const plan = planSandboxProbe("exceeds_remaining_cap", active, knownActors, {
      invoiceSeq: 1,
      nextOpSeq: 1,
    });
    const { finalState, decisions } = runPlannedBatch(active, plan);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[0].ok, true);
    assert.equal(decisions[1].ok, false);
    assert.deepEqual(decisions[1].contractError, { code: 15, name: "ExceedsGrantRemaining" });
    const research = finalState.grants.find((g) => g.grantId === "research")!;
    assert.equal(research.spent, 0n);

    // Build Clean + Fund 1.00 + single grant 0.40 / 0.20 where remaining >= 2*max -> cannot prep into #15 in 1 tx
    let onlyResearch = createFreshState();
    for (const op of [
      {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { action: "fund", sourceAccount: PARITY_ACTORS.owner, amountStroops: "10000000" },
      {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "only_res",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        cap: "0.40",
        maxPerPayment: "0.20",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      },
    ] as const) {
      onlyResearch = evaluateOperation(onlyResearch, op).state;
    }

    const blockedPlan = planSandboxProbe("exceeds_remaining_cap", onlyResearch, knownActors, {
      invoiceSeq: 1,
      nextOpSeq: 1,
    });
    assert.equal(blockedPlan.ready, false);
    assert.ok(blockedPlan.reason && blockedPlan.reason.length > 10);
  });

  it("QA Bug #2 (#21): dynamically finds an unapproved cross-pair after (research, vendor_vision) is approved and refuses to allocate when none remain", () => {
    const planSandboxProbe = getPlanner();
    let active = setupActiveMissionWithGrants();
    // Approve (research, vendor_vision)
    active = evaluateOperation(active, {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorVision,
    }).state;

    const dynamicPlan = planSandboxProbe("revoked_or_unapproved_pair", active, knownActors, {
      invoiceSeq: 1,
      nextOpSeq: 10,
    });
    const { finalState, decisions } = runPlannedBatch(active, dynamicPlan);
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].ok, false);
    assert.deepEqual(decisions[0].contractError, { code: 21, name: "PairNotApproved" });
    assert.equal(finalState.grantCount, active.grantCount);

    // Approve remaining cross-pair (vision, vendor_research) -> no unapproved pair left -> ready: false
    active = evaluateOperation(active, {
      action: "approve_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.vision,
      vendor: PARITY_ACTORS.vendorResearch,
    }).state;
    const exhaustedPairsPlan = planSandboxProbe("revoked_or_unapproved_pair", active, knownActors, {
      invoiceSeq: 1,
      nextOpSeq: 11,
    });
    assert.equal(exhaustedPairsPlan.ready, false);
    assert.ok(exhaustedPairsPlan.reason && exhaustedPairsPlan.reason.length > 10);
  });

  it("QA Bug #3 (#16): scales prep/replay on 0.05/0.05 grant to hit #16 (not #15) and rejects zero-spend when <= 1 stroop remains", () => {
    const planSandboxProbe = getPlanner();
    let tinyState = createFreshState();
    for (const op of [
      {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { action: "fund", sourceAccount: PARITY_ACTORS.owner, amount: "1.00" },
      {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "tiny_05",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        cap: "0.05",
        maxPerPayment: "0.05",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      },
    ] as const) {
      tinyState = evaluateOperation(tinyState, op).state;
    }

    const tinyPlan = planSandboxProbe("duplicate_invoice", tinyState, knownActors, {
      invoiceSeq: 1,
      nextOpSeq: 1,
    });
    const { finalState, decisions } = runPlannedBatch(tinyState, tinyPlan);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[0].ok, true);
    assert.equal(decisions[1].ok, false);
    assert.deepEqual(decisions[1].contractError, { code: 16, name: "InvoiceAlreadyPaid" });
    assert.equal(finalState.spent, 250_000n);
    assert.equal(finalState.paidInvoices.length, 1);

    // 1-stroop remaining grant with no prior paid invoices -> precondition not met (zero spend)
    let oneStroopState = createFreshState();
    for (const op of [
      {
        action: "approve_pair",
        sourceAccount: PARITY_ACTORS.owner,
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
      },
      { action: "fund", sourceAccount: PARITY_ACTORS.owner, amount: "1.00" },
      {
        action: "grant",
        sourceAccount: PARITY_ACTORS.manager,
        grantId: "one_stroop",
        agent: PARITY_ACTORS.research,
        vendor: PARITY_ACTORS.vendorResearch,
        capStroops: "1",
        maxPerPaymentStroops: "1",
        expiry: PARITY_TIMESTAMPS.grantExpiry,
      },
    ] as const) {
      oneStroopState = evaluateOperation(oneStroopState, op).state;
    }
    const impossibleDup = planSandboxProbe("duplicate_invoice", oneStroopState, knownActors, {
      invoiceSeq: 1,
      nextOpSeq: 1,
    });
    assert.equal(impossibleDup.ready, false);
  });

  it("verifies all 8 probes independently on Active Mission and blocks impossible probes cleanly on Clean/Expired/Closed/Paused/Partial", () => {
    const planSandboxProbe = getPlanner();
    const active = setupActiveMissionWithGrants();

    const expectedActive: Array<{ id: string; code: number | null; local?: string }> = [
      { id: "valid_payment", code: null },
      { id: "wrong_vendor", code: 13 },
      { id: "exceeds_max_per_tx", code: 14 },
      { id: "exceeds_remaining_cap", code: 15 },
      { id: "duplicate_invoice", code: 16 },
      { id: "revoked_or_unapproved_pair", code: 21 },
      { id: "wrong_actor", code: null, local: "LOCAL_WRONG_ACTOR" },
      { id: "post_close_vs_missing_grant", code: 9 },
    ];

    for (const spec of expectedActive) {
      const plan = planSandboxProbe(spec.id, active, knownActors, { invoiceSeq: 1, nextOpSeq: 1 });
      const { finalState, decisions } = runPlannedBatch(active, plan);
      assert.equal(finalState.invariantOk, true, spec.id);
      const last = decisions[decisions.length - 1];
      if (spec.code === null && !spec.local) {
        assert.equal(last.ok, true, spec.id);
      } else if (spec.local) {
        assert.equal(last.localErrorCode, spec.local, spec.id);
      } else {
        assert.equal(last.contractError?.code, spec.code, spec.id);
      }
      if (spec.id === "post_close_vs_missing_grant") {
        assert.equal(decisions.length, 3);
        assert.equal(decisions[0].ok, true);
        assert.equal(decisions[1].contractError?.code, 4);
        assert.equal(decisions[2].contractError?.code, 9);
      }
    }

    // Clean Unfunded Vault: #13, #14, #15, #16, #21, valid_payment must be ready: false; wrong_actor & post_close_vs_missing_grant (#4 vs #9) ready
    const clean = createFreshState();
    for (const id of [
      "valid_payment",
      "wrong_vendor",
      "exceeds_max_per_tx",
      "exceeds_remaining_cap",
      "duplicate_invoice",
      "revoked_or_unapproved_pair",
    ]) {
      assert.equal(planSandboxProbe(id, clean, knownActors).ready, false, `clean:${id}`);
    }
    assert.equal(planSandboxProbe("wrong_actor", clean, knownActors).ready, true);
    assert.equal(planSandboxProbe("post_close_vs_missing_grant", clean, knownActors).ready, true);

    // Expired Mission (now == missionExpiry): #13/#14/#15/#16/#21/valid_payment ready: false (would hit #5)
    const expiredMission = createSandboxState({
      ...active,
      now: active.missionExpiry,
    });
    for (const id of [
      "valid_payment",
      "wrong_vendor",
      "exceeds_max_per_tx",
      "exceeds_remaining_cap",
      "duplicate_invoice",
      "revoked_or_unapproved_pair",
    ]) {
      assert.equal(planSandboxProbe(id, expiredMission, knownActors).ready, false, `expired:${id}`);
    }

    // Closed Mission: same + post_close_vs_missing_grant ready (does not attempt double close #3)
    const closed = evaluateOperation(active, { action: "close", sourceAccount: PARITY_ACTORS.owner }).state;
    assert.equal(planSandboxProbe("valid_payment", closed, knownActors).ready, false);
    const closedPostProbe = planSandboxProbe("post_close_vs_missing_grant", closed, knownActors);
    const closedRun = runPlannedBatch(closed, closedPostProbe);
    assert.equal(closedRun.decisions[0].contractError?.code, 4);
    assert.equal(closedRun.decisions[1].contractError?.code, 9);

    // Paused Pair (revoke_pair research): revoked_or_unapproved_pair prefers paying paused grant (#21)
    const paused = evaluateOperation(active, {
      action: "revoke_pair",
      sourceAccount: PARITY_ACTORS.owner,
      agent: PARITY_ACTORS.research,
      vendor: PARITY_ACTORS.vendorResearch,
    }).state;
    const pausedProbe = planSandboxProbe("revoked_or_unapproved_pair", paused, knownActors);
    const pausedRun = runPlannedBatch(paused, pausedProbe);
    assert.equal(pausedProbe.batch![0].op.action, "pay");
    assert.equal(pausedRun.decisions[0].contractError?.code, 21);

    // Partially spent research (0.30 paid -> 0.10 remaining < 0.20 max): #15 runs directly without extra prep
    const partial = evaluateOperation(active, {
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "research",
      invoiceId: PARITY_INVOICES.r1,
      vendor: PARITY_ACTORS.vendorResearch,
      amount: "0.20",
    }).state;
    const partial2 = evaluateOperation(partial, {
      action: "pay",
      sourceAccount: PARITY_ACTORS.research,
      grantId: "research",
      invoiceId: PARITY_INVOICES.r2,
      vendor: PARITY_ACTORS.vendorResearch,
      amount: "0.05",
    }).state;
    const partialOverRem = planSandboxProbe("exceeds_remaining_cap", partial2, knownActors);
    const partialRun = runPlannedBatch(partial2, partialOverRem);
    assert.equal(partialRun.decisions.length, 1);
    assert.deepEqual(partialRun.decisions[0].contractError, { code: 15, name: "ExceedsGrantRemaining" });
  });
});

