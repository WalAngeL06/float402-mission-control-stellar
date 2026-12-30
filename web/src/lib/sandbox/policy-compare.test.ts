import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  computeAccountingInvariant,
  createSandboxState,
  evaluateOperation,
  formatStroopsToDecimal,
} from "./policy-engine.mjs";
import {
  makeDeterministicInvoiceHex,
  PARITY_ACTORS,
  PARITY_TIMESTAMPS,
} from "./parity-vectors.mjs";
import {
  buildPolicyComparePresetInput,
  comparePolicies,
  containsSecretShapedValue,
  POLICY_COMPARE_PRESETS,
  serializePolicyCompareJson,
} from "./policy-compare.mjs";
import type { PolicyCompareInput, PolicyComparisonResult } from "./policy-compare";

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.freeze(value);
    for (const val of Object.values(value as Record<string, unknown>)) {
      deepFreeze(val);
    }
  }
  return value;
}

function stableBigIntJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? `${v.toString(10)}n` : v));
}

function getPresetContext() {
  return {
    contractId: PARITY_ACTORS.contractId,
    assetContractId: PARITY_ACTORS.assetContractId,
    owner: PARITY_ACTORS.owner,
    manager: PARITY_ACTORS.manager,
    research: PARITY_ACTORS.research,
    vision: PARITY_ACTORS.vision,
    vendorResearch: PARITY_ACTORS.vendorResearch,
    vendorVision: PARITY_ACTORS.vendorVision,
    missionExpiry: PARITY_TIMESTAMPS.missionExpiry,
    grantExpiry: PARITY_TIMESTAMPS.grantExpiry,
    initialNow: PARITY_TIMESTAMPS.nowStart,
  };
}

describe("Policy Compare pure simulation engine (FAZ C)", () => {
  it("enforces pure browser-safe policy-engine.mjs reuse and mounts clean section in mission-sandbox", () => {
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const webSrcDir = path.resolve(thisDir, "..", "..");
    const compareSrc = fs.readFileSync(
      path.join(thisDir, "policy-compare.mjs"),
      "utf8",
    );
    assert.equal(compareSrc.includes('from "./policy-engine.mjs"'), true);
    assert.equal(compareSrc.includes("node:"), false);
    assert.equal(compareSrc.includes("@stellar/stellar-sdk"), false);
    assert.equal(compareSrc.includes("sandbox-export"), false);

    const panelSrc = fs.readFileSync(
      path.join(webSrcDir, "components", "policy-compare-panel.tsx"),
      "utf8",
    );
    assert.equal(
      panelSrc.includes("MODEL / SIMULATION ONLY · Independent from Active Sandbox & On-Chain State"),
      true,
    );
    assert.equal(panelSrc.includes('id="policy-compare"'), true);

    const sandboxSrc = fs.readFileSync(
      path.join(webSrcDir, "components", "mission-sandbox.tsx"),
      "utf8",
    );
    assert.equal(sandboxSrc.includes("<PolicyComparePanel"), true);
  });

  it("never mutates caller inputs or external SandboxState and marks simulationModelOnly boundaries", () => {
    const ctx = getPresetContext();
    const externalSandboxState = createSandboxState({
      contractId: ctx.contractId,
      assetContractId: ctx.assetContractId,
      owner: ctx.owner,
      manager: ctx.manager,
      missionExpiry: ctx.missionExpiry,
      now: ctx.initialNow,
    });
    const externalSnapshotBefore = stableBigIntJson(externalSandboxState);

    const input = deepFreeze(
      buildPolicyComparePresetInput("strict_vs_permissive_max_tx", ctx),
    );
    const inputSnapshotBefore = stableBigIntJson(input);

    const result = comparePolicies(input);

    assert.equal(stableBigIntJson(input), inputSnapshotBefore);
    assert.equal(stableBigIntJson(externalSandboxState), externalSnapshotBefore);
    assert.notEqual(result.policyA.finalState, result.policyB.finalState);
    assert.equal(result.simulationModelOnly, true);
    assert.equal(result.mutatesOnChainState, false);
    assert.equal(result.mutatesSandboxSession, false);
    assert.equal(result.disclaimer.includes("MODEL / SIMULATION ONLY"), true);
    assert.equal(result.verificationLayer, "local_preflight");
  });

  it("computes exact firstDivergence, bigint deltas, and invariantOk across all 3 built-in presets", () => {
    assert.equal(POLICY_COMPARE_PRESETS.length, 3);
    const ctx = getPresetContext();

    // Preset 1: Strict Max/Tx 0.15 vs Permissive 0.30
    const strictVsPermissive = comparePolicies(
      buildPolicyComparePresetInput("strict_vs_permissive_max_tx", ctx),
    );
    assert.equal(strictVsPermissive.policyA.setupOk, true);
    assert.equal(strictVsPermissive.policyB.setupOk, true);
    assert.equal(strictVsPermissive.policyA.realizedSpentStroops, 1_700_000n);
    assert.equal(strictVsPermissive.policyB.realizedSpentStroops, 6_000_000n);
    assert.equal(strictVsPermissive.policyA.remainingUnlockedStroops, 3_000_000n);
    assert.equal(strictVsPermissive.policyA.remainingAllocatedStroops, 5_300_000n);
    assert.equal(strictVsPermissive.policyA.remainingTotalStroops, 8_300_000n);
    assert.equal(strictVsPermissive.policyA.projectedRefundStroops, 8_300_000n);
    assert.equal(strictVsPermissive.policyB.remainingUnlockedStroops, 3_000_000n);
    assert.equal(strictVsPermissive.policyB.remainingAllocatedStroops, 1_000_000n);
    assert.equal(strictVsPermissive.policyB.remainingTotalStroops, 4_000_000n);
    assert.equal(strictVsPermissive.policyB.projectedRefundStroops, 4_000_000n);
    assert.equal(strictVsPermissive.policyA.acceptedCount, 2);
    assert.equal(strictVsPermissive.policyA.rejectedCount, 2);
    assert.equal(strictVsPermissive.policyB.acceptedCount, 4);
    assert.equal(strictVsPermissive.policyB.rejectedCount, 0);
    assert.deepEqual(strictVsPermissive.deltas, {
      spentDeltaStroops: 4_300_000n,
      remainingTotalDeltaStroops: -4_300_000n,
      refundDeltaStroops: -4_300_000n,
      acceptedStepsDelta: 2,
      rejectedStepsDelta: -2,
    });
    assert.ok(strictVsPermissive.firstDivergence);
    assert.equal(strictVsPermissive.firstDivergence.stepIndex, 1);
    assert.equal(strictVsPermissive.firstDivergence.opId, "wf_max_v1");
    assert.equal(strictVsPermissive.firstDivergence.policyAOk, false);
    assert.equal(strictVsPermissive.firstDivergence.policyBOk, true);
    assert.equal(strictVsPermissive.firstDivergence.policyACode, "#14 ExceedsMaxPerPayment");
    assert.equal(strictVsPermissive.firstDivergence.policyBCode, null);

    // Preset 2: Revoked Vision Pair vs Active Pair (#21 PairNotApproved)
    const revokedVsActive = comparePolicies(
      buildPolicyComparePresetInput("revoked_vs_active_vision_pair", ctx),
    );
    assert.equal(revokedVsActive.policyA.setupOk, true);
    assert.equal(revokedVsActive.policyB.setupOk, true);
    assert.equal(revokedVsActive.policyA.realizedSpentStroops, 2_000_000n);
    assert.equal(revokedVsActive.policyB.realizedSpentStroops, 5_000_000n);
    assert.equal(revokedVsActive.policyA.projectedRefundStroops, 8_000_000n);
    assert.equal(revokedVsActive.policyB.projectedRefundStroops, 5_000_000n);
    assert.deepEqual(revokedVsActive.deltas, {
      spentDeltaStroops: 3_000_000n,
      remainingTotalDeltaStroops: -3_000_000n,
      refundDeltaStroops: -3_000_000n,
      acceptedStepsDelta: 2,
      rejectedStepsDelta: -2,
    });
    assert.ok(revokedVsActive.firstDivergence);
    assert.equal(revokedVsActive.firstDivergence.stepIndex, 1);
    assert.equal(revokedVsActive.firstDivergence.opId, "wf_pair_v1");
    assert.equal(revokedVsActive.firstDivergence.policyACode, "#21 PairNotApproved");
    assert.equal(revokedVsActive.firstDivergence.policyBCode, null);

    // Preset 3: Tight Cap 0.20 vs Expanded Cap 0.40 (#15 ExceedsGrantRemaining)
    const tightVsExpanded = comparePolicies(
      buildPolicyComparePresetInput("tight_vs_expanded_cap", ctx),
    );
    assert.equal(tightVsExpanded.policyA.realizedSpentStroops, 2_500_000n);
    assert.equal(tightVsExpanded.policyB.realizedSpentStroops, 5_000_000n);
    assert.equal(tightVsExpanded.policyA.remainingUnlockedStroops, 5_000_000n);
    assert.equal(tightVsExpanded.policyB.remainingUnlockedStroops, 3_000_000n);
    assert.equal(tightVsExpanded.policyA.projectedRefundStroops, 7_500_000n);
    assert.equal(tightVsExpanded.policyB.projectedRefundStroops, 5_000_000n);
    assert.deepEqual(tightVsExpanded.deltas, {
      spentDeltaStroops: 2_500_000n,
      remainingTotalDeltaStroops: -2_500_000n,
      refundDeltaStroops: -2_500_000n,
      acceptedStepsDelta: 2,
      rejectedStepsDelta: -2,
    });
    assert.ok(tightVsExpanded.firstDivergence);
    assert.equal(tightVsExpanded.firstDivergence.stepIndex, 1);
    assert.equal(tightVsExpanded.firstDivergence.opId, "wf_cap_r2");
    assert.equal(tightVsExpanded.firstDivergence.policyACode, "#15 ExceedsGrantRemaining");
    assert.equal(tightVsExpanded.firstDivergence.policyBCode, null);

    // Check invariantOk on every single step & final state for all presets
    for (const cmp of [strictVsPermissive, revokedVsActive, tightVsExpanded]) {
      assert.equal(cmp.policyA.finalInvariantOk, true);
      assert.equal(cmp.policyB.finalInvariantOk, true);
      assert.equal(computeAccountingInvariant(cmp.policyA.finalState).ok, true);
      assert.equal(computeAccountingInvariant(cmp.policyB.finalState).ok, true);
      for (const st of [...cmp.policyA.setupSteps, ...cmp.policyA.steps]) {
        assert.equal(st.invariantOk, true);
      }
      for (const st of [...cmp.policyB.setupSteps, ...cmp.policyB.steps]) {
        assert.equal(st.invariantOk, true);
      }
    }
  });

  it("handles omitted pairs (#21 on grant / #9 on pay) and cross-policy distinct failure codes", () => {
    const ctx = getPresetContext();
    const base = buildPolicyComparePresetInput("revoked_vs_active_vision_pair", ctx);

    // Policy A omits Vision pair completely -> grant setup hits #21 PairNotApproved, workflow Vision pay hits #9 GrantNotFound
    const omittedInput: PolicyCompareInput = {
      ...base,
      policyA: {
        label: "Policy A · Omitted Vision Pair",
        grants: [
          {
            grantId: "research",
            agent: ctx.research,
            vendor: ctx.vendorResearch,
            capStroops: 4_000_000n,
            maxPerPaymentStroops: 2_000_000n,
            expiry: ctx.grantExpiry,
            pairApproved: true,
          },
          {
            grantId: "vision",
            agent: ctx.vision,
            vendor: ctx.vendorVision,
            capStroops: 3_000_000n,
            maxPerPaymentStroops: 2_500_000n,
            expiry: ctx.grantExpiry,
            pairApproved: false,
          },
        ],
      },
      // Policy B approves Vision pair with strict max/tx 0.10 -> workflow step 2 (0.20) hits #14
      policyB: {
        label: "Policy B · Strict Vision Max/Tx 0.10",
        grants: [
          {
            grantId: "research",
            agent: ctx.research,
            vendor: ctx.vendorResearch,
            capStroops: 4_000_000n,
            maxPerPaymentStroops: 2_000_000n,
            expiry: ctx.grantExpiry,
            pairApproved: true,
          },
          {
            grantId: "vision",
            agent: ctx.vision,
            vendor: ctx.vendorVision,
            capStroops: 3_000_000n,
            maxPerPaymentStroops: 1_000_000n,
            expiry: ctx.grantExpiry,
            pairApproved: true,
          },
        ],
      },
    };

    const cmp = comparePolicies(omittedInput);
    assert.equal(cmp.policyA.setupOk, false);
    const failedGrantSetup = cmp.policyA.setupSteps.find((s) => !s.ok);
    assert.equal(failedGrantSetup?.errorCode, "#21 PairNotApproved");

    // Both A & B reject wf_pair_v1, but for DIFFERENT reasons (#9 vs #14) -> divergence detected!
    assert.ok(cmp.firstDivergence);
    assert.equal(cmp.firstDivergence.stepIndex, 1);
    assert.equal(cmp.firstDivergence.policyAOk, false);
    assert.equal(cmp.firstDivergence.policyBOk, false);
    assert.equal(cmp.firstDivergence.policyACode, "#9 GrantNotFound");
    assert.equal(cmp.firstDivergence.policyBCode, "#14 ExceedsMaxPerPayment");
    assert.equal(cmp.policyA.finalInvariantOk, true);
    assert.equal(cmp.policyB.finalInvariantOk, true);
  });

  it("returns null firstDivergence and zero bigint deltas when policies are identical", () => {
    const ctx = getPresetContext();
    const base = buildPolicyComparePresetInput("strict_vs_permissive_max_tx", ctx);
    const identical = comparePolicies({
      ...base,
      policyB: {
        ...base.policyA,
        label: "Policy B · Identical Copy",
      },
    });

    assert.equal(identical.firstDivergence, null);
    assert.equal(identical.deltas.spentDeltaStroops, 0n);
    assert.equal(identical.deltas.remainingTotalDeltaStroops, 0n);
    assert.equal(identical.deltas.refundDeltaStroops, 0n);
    assert.equal(identical.deltas.acceptedStepsDelta, 0);
    assert.equal(identical.deltas.rejectedStepsDelta, 0);
    assert.equal(identical.policyA.acceptedCount, 2);
    assert.equal(identical.policyA.rejectedCount, 2);
    assert.equal(identical.policyB.acceptedCount, 2);
    assert.equal(identical.policyB.rejectedCount, 2);
    assert.equal(identical.policyA.finalInvariantOk, true);
    assert.equal(identical.policyB.finalInvariantOk, true);

    // Also verify close step in shared workflow maintains projectedRefundStroops == funded - spent and invariantOk
    const withClose = comparePolicies({
      ...base,
      policyB: { ...base.policyA, label: "Policy B · Identical With Close" },
      workflow: [
        ...base.workflow,
        {
          opId: "wf_close",
          label: "Owner closes mission",
          action: "close",
          sourceAccount: ctx.owner,
        },
      ],
    });
    assert.equal(withClose.firstDivergence, null);
    assert.equal(withClose.policyA.finalStatus, 2);
    assert.equal(withClose.policyA.remainingUnlockedStroops, 0n);
    assert.equal(withClose.policyA.remainingAllocatedStroops, 0n);
    assert.equal(withClose.policyA.remainingTotalStroops, 0n);
    assert.equal(withClose.policyA.refundedStroops, 8_300_000n);
    assert.equal(withClose.policyA.projectedRefundStroops, 8_300_000n);
    assert.equal(withClose.policyA.finalInvariantOk, true);
    assert.equal(formatStroopsToDecimal(withClose.policyA.projectedRefundStroops), "0.83");
  });

  it("fails closed on invalid amounts (floats, negatives, >7 decimals, non-numeric, contradictions)", () => {
    const ctx = getPresetContext();
    const base = buildPolicyComparePresetInput("strict_vs_permissive_max_tx", ctx);

    const invalidInputs: Array<{ name: string; makeInput: () => unknown }> = [
      {
        name: "float fundedStroops",
        makeInput: () => ({ ...base, fundedStroops: 1.5 }),
      },
      {
        name: "negative bigint fundedStroops",
        makeInput: () => ({ ...base, fundedStroops: -100n }),
      },
      {
        name: "excess precision decimal funded",
        makeInput: () => ({
          ...base,
          fundedStroops: undefined,
          funded: "1.12345678",
        }),
      },
      {
        name: "float maxPerPaymentStroops in policyA",
        makeInput: () => ({
          ...base,
          policyA: {
            ...base.policyA,
            grants: [
              { ...base.policyA.grants[0], maxPerPaymentStroops: 0.15 },
              base.policyA.grants[1],
            ],
          },
        }),
      },
      {
        name: "non-numeric capStroops string",
        makeInput: () => ({
          ...base,
          policyB: {
            ...base.policyB,
            grants: [
              { ...base.policyB.grants[0], capStroops: "abc" },
              base.policyB.grants[1],
            ],
          },
        }),
      },
      {
        name: "float workflow amount",
        makeInput: () => ({
          ...base,
          workflow: [
            {
              opId: "bad_float_pay",
              label: "Bad float pay",
              action: "pay",
              sourceAccount: ctx.research,
              grantId: "research",
              vendor: ctx.vendorResearch,
              invoiceId: makeDeterministicInvoiceHex(9, 1),
              amount: 0.12,
            },
          ],
        }),
      },
      {
        name: "contradicting stroops and decimal cap",
        makeInput: () => ({
          ...base,
          policyA: {
            ...base.policyA,
            grants: [
              { ...base.policyA.grants[0], capStroops: 4_000_000n, cap: "0.50" },
              base.policyA.grants[1],
            ],
          },
        }),
      },
      {
        name: "exceeds MAX_I128",
        makeInput: () => ({
          ...base,
          fundedStroops: (1n << 127n),
        }),
      },
    ];

    for (const testCase of invalidInputs) {
      assert.throws(
        () => comparePolicies(testCase.makeInput() as PolicyCompareInput),
        /LOCAL_INVALID_AMOUNT/,
        `Expected fail-closed LOCAL_INVALID_AMOUNT for ${testCase.name}`,
      );
    }

    // Sanity: evaluateOperation baseline stays aligned on zero amount (#6)
    const zeroState = createSandboxState({
      contractId: ctx.contractId,
      assetContractId: ctx.assetContractId,
      owner: ctx.owner,
      manager: ctx.manager,
      missionExpiry: ctx.missionExpiry,
      now: ctx.initialNow,
    });
    const zeroDec = evaluateOperation(zeroState, {
      action: "fund",
      sourceAccount: ctx.owner,
      amountStroops: 0n,
    });
    assert.equal(zeroDec.ok, false);
    assert.equal(zeroDec.contractError?.code, 6);
  });

  it("serializes valid comparisons with bigint strings and enforces fail-closed secret guard", () => {
    const ctx = getPresetContext();
    const cmp = comparePolicies(
      buildPolicyComparePresetInput("strict_vs_permissive_max_tx", ctx),
    );
    const json = serializePolicyCompareJson(cmp);
    const parsed = JSON.parse(json) as Record<string, unknown>;

    assert.equal(parsed.simulationModelOnly, true);
    assert.equal(parsed.mutatesOnChainState, false);
    assert.equal(parsed.mutatesSandboxSession, false);
    assert.deepEqual(parsed.deltas, {
      spentDeltaStroops: "4300000",
      remainingTotalDeltaStroops: "-4300000",
      refundDeltaStroops: "-4300000",
      acceptedStepsDelta: 2,
      rejectedStepsDelta: -2,
    });
    assert.equal(containsSecretShapedValue(json), false);
    assert.equal(containsSecretShapedValue(PARITY_ACTORS.owner), false);
    assert.equal(containsSecretShapedValue(makeDeterministicInvoiceHex(1, 1)), false);

    // Construct synthetic secrets dynamically so static source never holds raw S-keys
    const syntheticSeed = "S" + "A".repeat(55);
    const syntheticPem = "-----BEGIN PRIVATE " + "KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\n-----END PRIVATE " + "KEY-----";
    const syntheticEnv = "STELLAR_SECRET=" + "synthetic_value_123";
    const syntheticMarkerUnderscore = "SYNTHETIC_SEED_TEST_DO_NOT_EXPORT";
    const syntheticMarkerHyphen = "synthetic-seed-leak";
    const syntheticToken = "ghp_" + "aBcDeFgHiJkLmNoPqRsTuVwX";
    const syntheticMnemonic =
      "mnemonic: " +
      "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";

    for (const secretStr of [
      syntheticSeed,
      syntheticPem,
      syntheticEnv,
      syntheticMarkerUnderscore,
      syntheticMarkerHyphen,
      syntheticToken,
      syntheticMnemonic,
    ]) {
      assert.equal(containsSecretShapedValue(secretStr), true);

      // Fail closed at serializePolicyCompareJson boundary
      const contaminated = {
        ...cmp,
        policyA: { ...cmp.policyA, label: `leaked ${secretStr}` },
      } as PolicyComparisonResult;
      assert.throws(
        () => serializePolicyCompareJson(contaminated),
        /SECRET_GUARD_BLOCKED/,
      );

      // Fail closed at comparePolicies input boundary
      const presetInput = buildPolicyComparePresetInput("strict_vs_permissive_max_tx", ctx);
      assert.throws(
        () =>
          comparePolicies({
            ...presetInput,
            policyA: { ...presetInput.policyA, label: secretStr },
          }),
        /SECRET_GUARD_BLOCKED/,
      );
    }

    // Reject forbidden secret property keys even if value looks benign
    assert.throws(
      () =>
        serializePolicyCompareJson({
          ...cmp,
          secretSeed: "not-for-export",
        } as unknown as PolicyComparisonResult),
      /SECRET_GUARD_BLOCKED/,
    );
  });

  it("B3 & C: advances monotonic workflow clock across rejected expiry steps, rejects non-boolean flags, and reports reservationDiffers", () => {
    const ctx = getPresetContext();
    const base = buildPolicyComparePresetInput("strict_vs_permissive_max_tx", ctx);
    const grantExp = BigInt(ctx.grantExpiry);

    // Rejected expiry step at grantExpiry + 1 must lock clock at grantExpiry + 1 so follow-up timestamp-less step also rejects #11
    const expiryWorkflowCmp = comparePolicies({
      ...base,
      workflow: [
        {
          opId: "wf_exp_reject",
          label: "Pay at expiry + 1 (rejected)",
          action: "pay",
          sourceAccount: ctx.research,
          grantId: "research",
          vendor: ctx.vendorResearch,
          invoiceId: makeDeterministicInvoiceHex(12, 1),
          amountStroops: 1_200_000n,
          timestamp: grantExp + 1n,
        },
        {
          opId: "wf_after_no_ts",
          label: "Timestamp-less follow-up pay",
          action: "pay",
          sourceAccount: ctx.research,
          grantId: "research",
          vendor: ctx.vendorResearch,
          invoiceId: makeDeterministicInvoiceHex(12, 2),
          amountStroops: 1_200_000n,
        },
      ],
    });

    assert.equal(expiryWorkflowCmp.policyA.steps[0].ok, false);
    assert.equal(expiryWorkflowCmp.policyA.steps[0].errorCode, "#11 GrantExpired");
    assert.equal(expiryWorkflowCmp.policyA.steps[1].ok, false);
    assert.equal(expiryWorkflowCmp.policyA.steps[1].errorCode, "#11 GrantExpired");
    assert.equal(expiryWorkflowCmp.policyB.steps[0].errorCode, "#11 GrantExpired");
    assert.equal(expiryWorkflowCmp.policyB.steps[1].errorCode, "#11 GrantExpired");
    assert.equal(expiryWorkflowCmp.policyA.realizedSpentStroops, 0n);
    assert.equal(expiryWorkflowCmp.policyB.realizedSpentStroops, 0n);

    // Backward timestamp must fail closed
    assert.throws(
      () =>
        comparePolicies({
          ...base,
          workflow: [
            {
              ...base.workflow[0],
              timestamp: BigInt(ctx.initialNow!) - 1n,
            },
          ],
        }),
      /LOCAL_INVALID_TIMESTAMP/,
    );

    // Non-boolean string "false" must throw fail-closed instead of truthy coercion
    assert.throws(
      () =>
        comparePolicies({
          ...base,
          policyA: {
            ...base.policyA,
            grants: [
              {
                ...base.policyA.grants[0],
                pairApproved: "false" as unknown as boolean,
              },
              base.policyA.grants[1],
            ],
          },
        }),
      /LOCAL_MALFORMED_POLICY/,
    );

    // Identical workflow decisions/spend/refund with different cap vs unlocked reservation
    const resDiffCmp = comparePolicies({
      ...base,
      policyA: {
        ...base.policyA,
        grants: [
          { ...base.policyA.grants[0], capStroops: 2_000_000n, maxPerPaymentStroops: 2_000_000n },
          { ...base.policyA.grants[1], capStroops: 3_000_000n, maxPerPaymentStroops: 3_000_000n },
        ],
      },
      policyB: {
        ...base.policyB,
        grants: [
          { ...base.policyB.grants[0], capStroops: 5_000_000n, maxPerPaymentStroops: 2_000_000n },
          { ...base.policyB.grants[1], capStroops: 3_000_000n, maxPerPaymentStroops: 3_000_000n },
        ],
      },
      workflow: [base.workflow[0]],
    });
    assert.equal(resDiffCmp.firstDivergence, null);
    assert.equal(resDiffCmp.deltas.spentDeltaStroops, 0n);
    assert.equal(resDiffCmp.deltas.refundDeltaStroops, 0n);
    assert.equal(resDiffCmp.reservationSummary.reservationDiffers, true);
    assert.equal(resDiffCmp.reservationSummary.remainingUnlockedDeltaStroops, -3_000_000n);
    assert.equal(resDiffCmp.reservationSummary.remainingAllocatedDeltaStroops, 3_000_000n);
  });
});
