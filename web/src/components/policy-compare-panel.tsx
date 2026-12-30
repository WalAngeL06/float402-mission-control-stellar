"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  formatStroopsToDecimal,
  parseDecimalToStroops,
} from "@/lib/sandbox/policy-engine.mjs";
import {
  buildPolicyComparePresetInput,
  comparePolicies,
  containsSecretShapedValue,
  POLICY_COMPARE_PRESETS,
  serializePolicyCompareJson,
} from "@/lib/sandbox/policy-compare.mjs";
import type {
  CompareWorkflowStep,
  PolicyComparePresetId,
  PolicyComparisonResult,
  PolicyConfig,
} from "@/lib/sandbox/policy-compare";
import s from "@/components/policy-compare-panel.module.css";

export interface PolicyComparePanelProps {
  contractId: string;
  assetContractId: string;
  assetSymbol: string;
  missionExpiry: number;
  grantExpiry: number;
  actors: Record<
    "owner" | "manager" | "research" | "vision" | "vendor_research" | "vendor_vision",
    { alias: string; address: string; role: string }
  >;
}

type PairMode = "active" | "revoked" | "omitted";

interface EditableGrantDraft {
  grantId: string;
  agent: string;
  vendor: string;
  capText: string;
  maxPerPaymentText: string;
  pairMode: PairMode;
}

interface EditablePolicyDraft {
  label: string;
  research: EditableGrantDraft;
  vision: EditableGrantDraft;
}

interface CompareDraftState {
  presetId: PolicyComparePresetId;
  fundedText: string;
  policyA: EditablePolicyDraft;
  policyB: EditablePolicyDraft;
  workflow: readonly CompareWorkflowStep[];
}

function formatSignedDelta(stroops: bigint, assetSymbol: string): string {
  const prefix = stroops > 0n ? "+" : "";
  return `${prefix}${formatStroopsToDecimal(stroops)} ${assetSymbol}`;
}

function draftFromPreset(
  presetId: PolicyComparePresetId,
  props: PolicyComparePanelProps,
): CompareDraftState {
  const presetInput = buildPolicyComparePresetInput(presetId, {
    contractId: props.contractId,
    assetContractId: props.assetContractId,
    owner: props.actors.owner.address,
    manager: props.actors.manager.address,
    research: props.actors.research.address,
    vision: props.actors.vision.address,
    vendorResearch: props.actors.vendor_research.address,
    vendorVision: props.actors.vendor_vision.address,
    missionExpiry: props.missionExpiry,
    grantExpiry: props.grantExpiry,
  });

  const toGrantDraft = (
    grantId: string,
    agent: string,
    vendor: string,
    policy: PolicyConfig,
  ): EditableGrantDraft => {
    const found = policy.grants.find((g) => g.grantId === grantId);
    const capStroops =
      typeof found?.capStroops === "bigint" ? found.capStroops : 4_000_000n;
    const maxStroops =
      typeof found?.maxPerPaymentStroops === "bigint"
        ? found.maxPerPaymentStroops
        : 2_000_000n;
    let pairMode: PairMode = "active";
    if (found?.pairApproved === false) {
      pairMode = "omitted";
    } else if (found?.revokePairAfterGrant === true) {
      pairMode = "revoked";
    }
    return {
      grantId,
      agent,
      vendor,
      capText: formatStroopsToDecimal(capStroops),
      maxPerPaymentText: formatStroopsToDecimal(maxStroops),
      pairMode,
    };
  };

  return {
    presetId,
    fundedText: formatStroopsToDecimal(
      typeof presetInput.fundedStroops === "bigint" ? presetInput.fundedStroops : 10_000_000n,
    ),
    policyA: {
      label: presetInput.policyA.label,
      research: toGrantDraft(
        "research",
        props.actors.research.address,
        props.actors.vendor_research.address,
        presetInput.policyA,
      ),
      vision: toGrantDraft(
        "vision",
        props.actors.vision.address,
        props.actors.vendor_vision.address,
        presetInput.policyA,
      ),
    },
    policyB: {
      label: presetInput.policyB.label,
      research: toGrantDraft(
        "research",
        props.actors.research.address,
        props.actors.vendor_research.address,
        presetInput.policyB,
      ),
      vision: toGrantDraft(
        "vision",
        props.actors.vision.address,
        props.actors.vendor_vision.address,
        presetInput.policyB,
      ),
    },
    workflow: presetInput.workflow,
  };
}

function validateAmountText(raw: string, fieldName: string): { ok: true; stroops: bigint } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (containsSecretShapedValue(trimmed)) {
    return { ok: false, error: `${fieldName}: secret-shaped value blocked.` };
  }
  if (trimmed.length === 0) {
    return { ok: false, error: `${fieldName} is required (7-decimal amount, e.g. 0.25).` };
  }
  try {
    const stroops = parseDecimalToStroops(trimmed);
    return { ok: true, stroops };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `${fieldName}: ${err.message}`
          : `${fieldName} must be a non-negative 7-decimal string.`,
    };
  }
}

function buildPolicyFromDraft(
  draft: EditablePolicyDraft,
  sideName: string,
  grantExpiry: number,
  errors: Record<string, string>,
  prefix: "a" | "b",
): PolicyConfig | null {
  if (containsSecretShapedValue(draft.label)) {
    errors[`${prefix}_label`] = "Secret-shaped text is blocked in policy label.";
  } else if (draft.label.trim().length === 0) {
    errors[`${prefix}_label`] = `${sideName} label is required.`;
  }

  const resCap = validateAmountText(draft.research.capText, "Research Cap");
  if (!resCap.ok) errors[`${prefix}_res_cap`] = resCap.error;

  const resMax = validateAmountText(draft.research.maxPerPaymentText, "Research Max/Tx");
  if (!resMax.ok) errors[`${prefix}_res_max`] = resMax.error;

  const visCap = validateAmountText(draft.vision.capText, "Vision Cap");
  if (!visCap.ok) errors[`${prefix}_vis_cap`] = visCap.error;

  const visMax = validateAmountText(draft.vision.maxPerPaymentText, "Vision Max/Tx");
  if (!visMax.ok) errors[`${prefix}_vis_max`] = visMax.error;

  if (!resCap.ok || !resMax.ok || !visCap.ok || !visMax.ok || errors[`${prefix}_label`]) {
    return null;
  }

  return {
    label: draft.label.trim(),
    grants: [
      {
        grantId: draft.research.grantId,
        agent: draft.research.agent,
        vendor: draft.research.vendor,
        capStroops: resCap.stroops,
        maxPerPaymentStroops: resMax.stroops,
        expiry: grantExpiry,
        pairApproved: draft.research.pairMode !== "omitted",
        revokePairAfterGrant: draft.research.pairMode === "revoked",
      },
      {
        grantId: draft.vision.grantId,
        agent: draft.vision.agent,
        vendor: draft.vision.vendor,
        capStroops: visCap.stroops,
        maxPerPaymentStroops: visMax.stroops,
        expiry: grantExpiry,
        pairApproved: draft.vision.pairMode !== "omitted",
        revokePairAfterGrant: draft.vision.pairMode === "revoked",
      },
    ],
  };
}

export default function PolicyComparePanel(props: PolicyComparePanelProps) {
  const baseId = useId();
  const [draft, setDraft] = useState<CompareDraftState>(() =>
    draftFromPreset("strict_vs_permissive_max_tx", props),
  );
  const [exportFeedback, setExportFeedback] = useState<{ text: string; isError: boolean }>({
    text: "",
    isError: false,
  });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAnnouncedRef = useRef<string>("");

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const announceStatus = (rawText: string, isError: boolean) => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    let text = rawText;
    if (text === lastAnnouncedRef.current) {
      text = `${text}\u00A0`;
    }
    lastAnnouncedRef.current = text;
    setExportFeedback({ text, isError });
    timerRef.current = setTimeout(() => {
      setExportFeedback({ text: "", isError: false });
      timerRef.current = null;
    }, 3200);
  };

  const activePresetMeta = useMemo(
    () =>
      POLICY_COMPARE_PRESETS.find((p) => p.id === draft.presetId) ??
      POLICY_COMPARE_PRESETS[0],
    [draft.presetId],
  );

  const evaluation = useMemo<{
    fieldErrors: Record<string, string>;
    comparison: PolicyComparisonResult | null;
    jsonText: string | null;
    errorMessage: string | null;
  }>(() => {
    const fieldErrors: Record<string, string> = {};
    const fundedParsed = validateAmountText(draft.fundedText, "Shared Funded Budget");
    if (!fundedParsed.ok) {
      fieldErrors.funded = fundedParsed.error;
    }

    const policyA = buildPolicyFromDraft(
      draft.policyA,
      "Policy A",
      props.grantExpiry,
      fieldErrors,
      "a",
    );
    const policyB = buildPolicyFromDraft(
      draft.policyB,
      "Policy B",
      props.grantExpiry,
      fieldErrors,
      "b",
    );

    if (!fundedParsed.ok || !policyA || !policyB) {
      return {
        fieldErrors,
        comparison: null,
        jsonText: null,
        errorMessage: "Fix highlighted input validation errors to run policy comparison.",
      };
    }

    try {
      const comparison = comparePolicies({
        contractId: props.contractId,
        assetContractId: props.assetContractId,
        owner: props.actors.owner.address,
        manager: props.actors.manager.address,
        missionExpiry: props.missionExpiry,
        initialNow: BigInt(props.grantExpiry) - 3600n,
        fundedStroops: fundedParsed.stroops,
        policyA,
        policyB,
        workflow: draft.workflow,
      });
      const jsonText = serializePolicyCompareJson(comparison);
      return { fieldErrors, comparison, jsonText, errorMessage: null };
    } catch (err) {
      return {
        fieldErrors,
        comparison: null,
        jsonText: null,
        errorMessage:
          err instanceof Error ? err.message : "Failed to run policy comparison.",
      };
    }
  }, [
    draft.fundedText,
    draft.policyA,
    draft.policyB,
    draft.workflow,
    props.actors.manager.address,
    props.actors.owner.address,
    props.assetContractId,
    props.contractId,
    props.grantExpiry,
    props.missionExpiry,
  ]);

  const selectPreset = (presetId: PolicyComparePresetId) => {
    setDraft(draftFromPreset(presetId, props));
    setExportFeedback({ text: "", isError: false });
  };

  const mirrorAToB = () => {
    setDraft((prev) => ({
      ...prev,
      policyB: {
        label: `${prev.policyA.label} (Mirror)`,
        research: { ...prev.policyA.research },
        vision: { ...prev.policyA.vision },
      },
    }));
    setExportFeedback({ text: "", isError: false });
  };

  const updatePolicyGrant = (
    side: "policyA" | "policyB",
    workerKey: "research" | "vision",
    patch: Partial<EditableGrantDraft>,
  ) => {
    setDraft((prev) => ({
      ...prev,
      [side]: {
        ...prev[side],
        [workerKey]: {
          ...prev[side][workerKey],
          ...patch,
        },
      },
    }));
  };

  const handleCopyJson = async () => {
    if (!evaluation.jsonText) {
      announceStatus(
        evaluation.errorMessage ?? "Blocked export: invalid or secret-contaminated comparison.",
        true,
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(evaluation.jsonText);
      announceStatus("Copied comparison JSON", false);
    } catch {
      announceStatus("Copy failed — use Download Comparison JSON", true);
    }
  };

  const handleDownloadJson = () => {
    if (!evaluation.jsonText) {
      announceStatus(
        evaluation.errorMessage ?? "Blocked download: invalid or secret-contaminated comparison.",
        true,
      );
      return;
    }
    const blob = new Blob([evaluation.jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `float402-policy-compare-${draft.presetId}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    announceStatus(`Downloaded float402-policy-compare-${draft.presetId}.json`, false);
  };

  const comparison = evaluation.comparison;
  const headingId = `${baseId}-heading`;
  const tableCaptionId = `${baseId}-table-caption`;

  const renderPolicyEditor = (
    side: "policyA" | "policyB",
    prefix: "a" | "b",
    legendText: string,
    policyOutcome: PolicyComparisonResult["policyA"] | null,
  ) => {
    const policyDraft = draft[side];
    const labelId = `${baseId}-${prefix}-label`;
    const labelErrId = `${baseId}-${prefix}-label-err`;

    const setupFailure = policyOutcome?.setupSteps.find((st) => !st.ok) ?? null;

    const renderWorkerBlock = (
      workerKey: "research" | "vision",
      workerTitle: string,
    ) => {
      const g = policyDraft[workerKey];
      const wShort = workerKey === "research" ? "res" : "vis";
      const capId = `${baseId}-${prefix}-${wShort}-cap`;
      const capErrId = `${baseId}-${prefix}-${wShort}-cap-err`;
      const maxId = `${baseId}-${prefix}-${wShort}-max`;
      const maxErrId = `${baseId}-${prefix}-${wShort}-max-err`;
      const pairId = `${baseId}-${prefix}-${wShort}-pair`;

      const capErr = evaluation.fieldErrors[`${prefix}_${wShort}_cap`];
      const maxErr = evaluation.fieldErrors[`${prefix}_${wShort}_max`];

      return (
        <div className={s.grantGroup}>
          <div className={s.grantTitle}>
            <span>{workerTitle}</span>
            <span
              className={`${s.statusTag} ${
                g.pairMode === "active"
                  ? s.tagOk
                  : g.pairMode === "revoked"
                    ? s.tagWarn
                    : s.tagFail
              }`}
            >
              {g.pairMode === "active"
                ? "Pair Active"
                : g.pairMode === "revoked"
                  ? "Pair Revoked (#21 on Pay)"
                  : "Pair Omitted (#21 on Grant)"}
            </span>
          </div>

          <div className={s.grantFields}>
            <div className={s.field}>
              <label className={s.label} htmlFor={capId}>
                Grant Cap ({props.assetSymbol})
              </label>
              <input
                id={capId}
                name={`${prefix}_${wShort}_cap`}
                className={`${s.input} ${s.mono}`}
                type="text"
                inputMode="decimal"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={g.capText}
                aria-invalid={Boolean(capErr)}
                aria-describedby={capErr ? capErrId : undefined}
                onChange={(e) =>
                  updatePolicyGrant(side, workerKey, { capText: e.target.value })
                }
              />
              {capErr && (
                <span id={capErrId} className={s.fieldError}>
                  {capErr}
                </span>
              )}
            </div>

            <div className={s.field}>
              <label className={s.label} htmlFor={maxId}>
                Max Per Payment ({props.assetSymbol})
              </label>
              <input
                id={maxId}
                name={`${prefix}_${wShort}_max`}
                className={`${s.input} ${s.mono}`}
                type="text"
                inputMode="decimal"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={g.maxPerPaymentText}
                aria-invalid={Boolean(maxErr)}
                aria-describedby={maxErr ? maxErrId : undefined}
                onChange={(e) =>
                  updatePolicyGrant(side, workerKey, {
                    maxPerPaymentText: e.target.value,
                  })
                }
              />
              {maxErr && (
                <span id={maxErrId} className={s.fieldError}>
                  {maxErr}
                </span>
              )}
            </div>

            <div className={`${s.field} ${s.fieldFull}`}>
              <label className={s.label} htmlFor={pairId}>
                Owner Allowlist Pair Status
              </label>
              <select
                id={pairId}
                name={`${prefix}_${wShort}_pair`}
                className={s.select}
                value={g.pairMode}
                onChange={(e) =>
                  updatePolicyGrant(side, workerKey, {
                    pairMode: e.target.value as PairMode,
                  })
                }
              >
                <option value="active">Active (Pair Approved)</option>
                <option value="revoked">
                  Revoked After Grant (Paused -&gt; #21 PairNotApproved)
                </option>
                <option value="omitted">
                  Omitted (Never Approved -&gt; #21 Grant / #9 Pay)
                </option>
              </select>
            </div>
          </div>
        </div>
      );
    };

    const labelErr = evaluation.fieldErrors[`${prefix}_label`];

    return (
      <fieldset
        className={`${s.policyCard} ${prefix === "b" ? s.policyCardB : ""}`}
      >
        <legend className={s.policyLegend}>{legendText}</legend>

        <div className={s.policyHeadMeta}>
          <span className={s.sectionEyebrow}>Isolated Sandbox Simulation</span>
          {policyOutcome && (
            <span
              className={`${s.statusTag} ${
                policyOutcome.setupOk ? s.tagOk : s.tagWarn
              }`}
            >
              {policyOutcome.setupOk
                ? `Setup OK (${policyOutcome.finalState.grants.length} grants)`
                : `Setup Reject: ${setupFailure?.errorCode ?? "Constraint"}`}
            </span>
          )}
        </div>

        <div className={s.field}>
          <label className={s.label} htmlFor={labelId}>
            Policy Label
          </label>
          <input
            id={labelId}
            name={`${prefix}_label`}
            className={s.input}
            type="text"
            value={policyDraft.label}
            aria-invalid={Boolean(labelErr)}
            aria-describedby={labelErr ? labelErrId : undefined}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                [side]: { ...prev[side], label: e.target.value },
              }))
            }
          />
          {labelErr && (
            <span id={labelErrId} className={s.fieldError}>
              {labelErr}
            </span>
          )}
        </div>

        {renderWorkerBlock("research", "Research Grant (research)")}
        {renderWorkerBlock("vision", "Vision Grant (vision)")}
      </fieldset>
    );
  };

  const fundedId = `${baseId}-funded`;
  const fundedErrId = `${baseId}-funded-err`;
  const fundedErr = evaluation.fieldErrors.funded;

  return (
    <section
      id="policy-compare"
      className={s.compareSection}
      aria-labelledby={headingId}
    >
      {/* Prominent Simulation-Only Disclaimer */}
      <div className={s.modelBanner}>
        <div className={s.modelBannerTop}>
          <span className={`${s.modelBadge} ${s.mono}`}>
            {"MODEL / SIMULATION ONLY · Independent from Active Sandbox & On-Chain State"}
          </span>
          <span className={`${s.statusTag} ${s.tagNeutral} ${s.mono}`}>
            simulationModelOnly: true · mutatesSandboxSession: false
          </span>
        </div>
        <p className={s.modelText}>
          Runs Policy A and Policy B in parallel on fresh immutable{" "}
          <span className={s.mono}>SandboxState</span> snapshots via{" "}
          <span className={s.mono}>policy-engine.mjs</span>. Editing parameters or running
          presets here never modifies your active 3-Tier Sandbox session above, never sends
          Soroban RPC requests, and never moves Testnet funds.
        </p>
      </div>

      <div className={s.headerRow}>
        <div>
          <h2 id={headingId} className={s.headingTitle}>
            6. Policy Compare (A vs B Counterfactual Simulator)
          </h2>
          <p className={s.headingSub}>
            Test how alternative grant caps, per-payment ceilings, and Owner pair pauses change
            realizable spend, first divergent decision, and projected mission refund over the
            exact same worker workflow.
          </p>
        </div>
      </div>

      {/* Presets + Shared Funded Budget */}
      <div className={s.presetBar}>
        <span className={s.sectionEyebrow}>Comparison Presets &amp; Shared Initial Budget</span>
        <div className={s.btnRow}>
          {POLICY_COMPARE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={draft.presetId === preset.id}
              className={`${s.presetBtn} ${
                draft.presetId === preset.id ? s.presetBtnActive : ""
              }`}
              onClick={() => selectPreset(preset.id)}
            >
              {preset.title}
            </button>
          ))}
          <button type="button" className={s.secondaryBtn} onClick={mirrorAToB}>
            Mirror A → B
          </button>
          <button
            type="button"
            className={s.secondaryBtn}
            onClick={() => selectPreset(draft.presetId)}
          >
            Reset Preset
          </button>
        </div>
        <p className={s.presetDesc}>{activePresetMeta.description}</p>

        <div className={s.grantFields}>
          <div className={s.field}>
            <label className={s.label} htmlFor={fundedId}>
              Shared Funded Mission Budget ({props.assetSymbol})
            </label>
            <input
              id={fundedId}
              name="shared_funded_budget"
              className={`${s.input} ${s.mono}`}
              type="text"
              inputMode="decimal"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={draft.fundedText}
              aria-invalid={Boolean(fundedErr)}
              aria-describedby={fundedErr ? fundedErrId : undefined}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, fundedText: e.target.value }))
              }
            />
            {fundedErr && (
              <span id={fundedErrId} className={s.fieldError}>
                {fundedErr}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Editable Policy A & Policy B Controls */}
      <div className={s.policyGrid}>
        {renderPolicyEditor("policyA", "a", "Policy A (Baseline)", comparison?.policyA ?? null)}
        {renderPolicyEditor("policyB", "b", "Policy B (Candidate)", comparison?.policyB ?? null)}
      </div>

      {/* Identical Shared Worker Workflow */}
      <div className={s.workflowBox}>
        <span className={s.sectionEyebrow}>
          Identical Shared Worker Workflow ({draft.workflow.length} Sequential Operations)
        </span>
        <ol className={s.workflowChips}>
          {draft.workflow.map((step, idx) => (
            <li key={step.opId} className={`${s.workflowChip} ${s.mono}`}>
              #{idx + 1} {step.label}
              {typeof step.amountStroops === "bigint"
                ? ` (${formatStroopsToDecimal(step.amountStroops)} ${props.assetSymbol})`
                : ""}
            </li>
          ))}
        </ol>
      </div>

      {evaluation.errorMessage && !comparison && (
        <div className={`${s.divergenceCard} ${s.tagFail}`} role="alert">
          <p className={s.divergenceSummary}>{evaluation.errorMessage}</p>
        </div>
      )}

      {comparison && (
        <>
          {/* Side-by-Side Summary Metrics */}
          <div className={s.metricsGrid} aria-label="Policy A and B summary metrics">
            <div className={s.metricCard}>
              <div className={s.metricTitle}>Realizable Total Spend</div>
              <div className={s.metricPair}>
                <div>
                  <span className={s.metricSideLabel}>Policy A</span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyA.realizedSpentStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
                <div>
                  <span className={s.metricSideLabel}>Policy B</span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyB.realizedSpentStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
              </div>
              <div className={s.metricDeltaRow}>
                <span>Spend Delta (B - A)</span>
                <strong className={`${s.deltaHighlight} ${s.mono}`}>
                  {formatSignedDelta(comparison.deltas.spentDeltaStroops, props.assetSymbol)}
                </strong>
              </div>
            </div>

            <div className={s.metricCard}>
              <div className={s.metricTitle}>Remaining Budget (Unlocked + Allocated)</div>
              <div className={s.metricPair}>
                <div>
                  <span className={s.metricSideLabel}>Policy A</span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyA.remainingTotalStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
                <div>
                  <span className={s.metricSideLabel}>Policy B</span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyB.remainingTotalStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
              </div>
              <div className={s.metricDeltaRow}>
                <span>Remaining Delta (B - A)</span>
                <strong className={`${s.deltaHighlight} ${s.mono}`}>
                  {formatSignedDelta(
                    comparison.deltas.remainingTotalDeltaStroops,
                    props.assetSymbol,
                  )}
                </strong>
              </div>
            </div>

            <div className={s.metricCard}>
              <div className={s.metricTitle}>Projected End-of-Mission Refund &amp; Delta</div>
              <div className={s.metricPair}>
                <div>
                  <span className={s.metricSideLabel}>Policy A Lifecycle Refund</span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyA.projectedRefundStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
                <div>
                  <span className={s.metricSideLabel}>Policy B Lifecycle Refund</span>
                  <span className={`${s.metricVal} ${s.mono}`}>
                    {formatStroopsToDecimal(comparison.policyB.projectedRefundStroops)}{" "}
                    {props.assetSymbol}
                  </span>
                </div>
              </div>
              <div className={s.metricDeltaRow}>
                <span>Projected Refund Delta (B - A; funded - spent)</span>
                <strong className={`${s.deltaHighlight} ${s.mono}`}>
                  {formatSignedDelta(comparison.deltas.refundDeltaStroops, props.assetSymbol)}
                </strong>
              </div>
            </div>
          </div>

          <div className={s.invariantStrip}>
            <div className={s.btnRow}>
              <span
                className={`${s.statusTag} ${
                  comparison.policyA.finalInvariantOk && comparison.policyB.finalInvariantOk
                    ? s.tagOk
                    : s.tagFail
                }`}
              >
                {comparison.policyA.finalInvariantOk && comparison.policyB.finalInvariantOk
                  ? "ALL STEPS INVARIANT OK (7-DEC BIGINT)"
                  : "INVARIANT MISMATCH"}
              </span>
              <span className={s.mono}>
                Accepted: A {comparison.policyA.acceptedCount}/{comparison.workflowLength} vs B{" "}
                {comparison.policyB.acceptedCount}/{comparison.workflowLength} (delta{" "}
                {comparison.deltas.acceptedStepsDelta > 0
                  ? `+${comparison.deltas.acceptedStepsDelta}`
                  : comparison.deltas.acceptedStepsDelta}
                )
              </span>
            </div>
            <span className={s.mono}>
              Funded {formatStroopsToDecimal(comparison.initialConditions.fundedStroops)}{" "}
              {props.assetSymbol} · {comparison.verificationLayer}
            </span>
          </div>

          {/* First Divergent Decision Callout */}
          <div
            className={`${s.divergenceCard} ${
              comparison.firstDivergence === null ? s.divergenceCardMatch : ""
            }`}
            role="region"
            aria-label="First divergent decision"
          >
            <div className={s.divergenceHead}>
              <h3 className={s.divergenceTitle}>
                {comparison.firstDivergence
                  ? `First Divergent Decision · Step #${comparison.firstDivergence.stepIndex + 1} (${comparison.firstDivergence.opId})`
                  : "First Divergent Decision · None (Same Workflow Decisions, Spend & Refund)"}
              </h3>
              <span
                className={`${s.statusTag} ${
                  comparison.firstDivergence || comparison.reservationSummary?.reservationDiffers
                    ? s.tagWarn
                    : s.tagOk
                } ${s.mono}`}
              >
                {comparison.firstDivergence
                  ? `A: ${comparison.firstDivergence.policyACode ?? "OK"} vs B: ${comparison.firstDivergence.policyBCode ?? "OK"}`
                  : comparison.reservationSummary?.reservationDiffers
                    ? "Same Spend · Reservation Differs"
                    : "0 Deltas"}
              </span>
            </div>
            <p className={s.divergenceSummary}>
              {comparison.firstDivergence
                ? comparison.firstDivergence.summary
                : comparison.reservationSummary?.reservationDiffers
                  ? `Policy A and Policy B produced the same workflow decisions, realized spend, and lifecycle refund, while differing in reserve allocation: Unlocked Reserve Delta (B - A) ${formatSignedDelta(comparison.reservationSummary.remainingUnlockedDeltaStroops, props.assetSymbol)} · Allocated Grant Cap Delta (B - A) ${formatSignedDelta(comparison.reservationSummary.remainingAllocatedDeltaStroops, props.assetSymbol)}.`
                  : "Policy A and Policy B produced identical workflow decisions, reserve allocations, realized spend, and lifecycle refund."}
            </p>
            {comparison.firstDivergence && (
              <div className={s.divergenceReasons}>
                <div className={s.reasonBox}>
                  <strong>{comparison.policyA.label}:</strong>{" "}
                  {comparison.firstDivergence.policyAReason}
                </div>
                <div className={s.reasonBox}>
                  <strong>{comparison.policyB.label}:</strong>{" "}
                  {comparison.firstDivergence.policyBReason}
                </div>
              </div>
            )}
          </div>

          {/* Step-by-Step Comparison Table */}
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={tableCaptionId}
            className={s.tableWrap}
          >
            <table className={s.compareTable}>
              <caption id={tableCaptionId}>
                Step-by-step Policy A vs Policy B decisions ({comparison.workflowLength} shared
                operations)
              </caption>
              <thead>
                <tr>
                  <th scope="col">Step</th>
                  <th scope="col">Action &amp; Amount</th>
                  <th scope="col">{comparison.policyA.label}</th>
                  <th scope="col">{comparison.policyB.label}</th>
                  <th scope="col">Comparison</th>
                </tr>
              </thead>
              <tbody>
                {comparison.policyA.steps.map((stepA, idx) => {
                  const stepB = comparison.policyB.steps[idx];
                  const wfStep = draft.workflow[idx];
                  const diverged =
                    stepA.ok !== stepB.ok ||
                    stepA.errorKind !== stepB.errorKind ||
                    stepA.errorCode !== stepB.errorCode;
                  const isFirstDivergence =
                    comparison.firstDivergence?.stepIndex === idx;
                  const amtText =
                    typeof wfStep?.amountStroops === "bigint"
                      ? `${formatStroopsToDecimal(wfStep.amountStroops)} ${props.assetSymbol}`
                      : typeof wfStep?.amount === "string"
                        ? `${wfStep.amount} ${props.assetSymbol}`
                        : "—";

                  return (
                    <tr
                      key={stepA.opId}
                      className={diverged ? s.divergentRow : undefined}
                    >
                      <th scope="row" className={s.mono}>
                        #{idx + 1} · {stepA.opId}
                      </th>
                      <td>
                        <div>
                          <strong>{stepA.label}</strong>
                        </div>
                        <div className={`${s.cellReason} ${s.mono}`}>
                          {stepA.action} · {amtText}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`${s.statusTag} ${
                            stepA.ok
                              ? s.tagOk
                              : stepA.errorKind === "contract_rule"
                                ? s.tagFail
                                : s.tagWarn
                          } ${s.mono}`}
                        >
                          {stepA.ok ? "OK" : stepA.errorCode ?? "REJECTED"}
                        </span>
                        <div className={s.cellReason}>{stepA.reason}</div>
                      </td>
                      <td>
                        <span
                          className={`${s.statusTag} ${
                            stepB.ok
                              ? s.tagOk
                              : stepB.errorKind === "contract_rule"
                                ? s.tagFail
                                : s.tagWarn
                          } ${s.mono}`}
                        >
                          {stepB.ok ? "OK" : stepB.errorCode ?? "REJECTED"}
                        </span>
                        <div className={s.cellReason}>{stepB.reason}</div>
                      </td>
                      <td>
                        <span
                          className={`${s.statusTag} ${
                            isFirstDivergence
                              ? s.tagWarn
                              : diverged
                                ? s.tagFail
                                : s.tagNeutral
                          } ${s.mono}`}
                        >
                          {isFirstDivergence
                            ? "FIRST DIVERGENCE"
                            : diverged
                              ? "DIVERGED"
                              : "MATCH"}
                        </span>
                        <div className={`${s.cellReason} ${s.mono}`}>
                          inv A:{String(stepA.invariantOk)} / B:{String(stepB.invariantOk)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Copy & Download Comparison JSON */}
          <div className={s.exportBar}>
            <div className={s.btnRow}>
              <button
                type="button"
                className={s.primaryBtn}
                disabled={!evaluation.jsonText}
                onClick={() => void handleCopyJson()}
              >
                Copy Comparison JSON
              </button>
              <button
                type="button"
                className={s.secondaryBtn}
                disabled={!evaluation.jsonText}
                onClick={handleDownloadJson}
              >
                Download Comparison JSON
              </button>
            </div>
            <div
              role="status"
              aria-live="polite"
              className={`${s.statusText} ${
                exportFeedback.isError ? s.statusTextError : ""
              }`}
            >
              {exportFeedback.text}
            </div>
            {evaluation.jsonText && (
              <details className={s.jsonDetails}>
                <summary className={s.jsonSummary}>
                  Inspect Comparison JSON (Secret-Guarded BigInt Output)
                </summary>
                <pre className={`${s.jsonPre} ${s.mono}`}>
                  {evaluation.jsonText}
                </pre>
              </details>
            )}
          </div>
        </>
      )}
    </section>
  );
}
