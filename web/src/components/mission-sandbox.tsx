"use client";

import { useMemo, useState } from "react";
import {
  computeGrantView,
  createSandboxState,
  evaluateOperation,
  exportSandboxToManifest,
  formatStroopsToDecimal,
  MAX_APPROVED_PAIRS,
  MAX_GRANTS,
  parseDecimalToStroops,
  simulateMissionPlan,
  UNSUPPORTED_IN_LOCAL_ENGINE,
  validateMissionManifest,
} from "@/lib/sandbox/policy-engine.mjs";
import type {
  OperationDecision,
  RawOperationInput,
  SandboxGrantView,
  SandboxState,
} from "@/lib/sandbox/policy-engine";
import {
  buildRedactedSecretLogFields,
  compareSandboxAndReplayStates,
  containsSecretShapedValue,
  guardManifestTextForRelease,
  resolveActorAlias,
  sanitizeExportableOperations,
} from "@/lib/sandbox/sandbox-export";
import type { RecordedSandboxOp } from "@/lib/sandbox/sandbox-export";
import { AppTopbar } from "@/components/brand";
import s from "@/app/sandbox/sandbox.module.css";

export type SandboxActorSummary = {
  alias: string;
  address: string;
  role: string;
};

export type MissionSandboxProps = {
  contractId: string;
  assetContractId: string;
  assetSymbol: string;
  explorerBase: string;
  missionExpiry: number;
  grantExpiry: number;
  actors: Record<
    "owner" | "manager" | "research" | "vision" | "vendor_research" | "vendor_vision",
    SandboxActorSummary
  >;
};

type PresetId = "active_1_usdc" | "clean_unfunded" | "expired_boundary";
type LogFilter = "all" | "ok" | "contract_rule" | "local_planner";
type DecisionOutcomeKind = "ok" | "contract_rule" | "local_planner" | "clock";

type RecordedOpEntry = RecordedSandboxOp;

type DecisionLogEntry = {
  id: number;
  step: number;
  outcome: DecisionOutcomeKind;
  badgeText: string;
  actionLabel: string;
  actorLabel: string;
  sourceAccountLabel: string;
  message: string;
  affectedSummary: string;
  postCloseRefundSummary: string | null;
  timestampUtc: string;
};

type SandboxSession = {
  preset: PresetId;
  initialNow: bigint;
  state: SandboxState;
  recordedOps: RecordedOpEntry[];
  logs: DecisionLogEntry[];
  invoiceSeq: number;
  nextLogId: number;
  nextOpSeq: number;
};

function shortAddr(addr: string, head = 6, tail = 4): string {
  if (addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

function formatEpochUtc(epochSec: bigint): string {
  const ms = Number(epochSec) * 1000;
  if (!Number.isFinite(ms)) return `t=${epochSec.toString()}`;
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

function formatDeltaDuration(seconds: bigint): string {
  if (seconds <= 0n) return "expired";
  const totalSec = Number(seconds);
  if (!Number.isFinite(totalSec)) return `>${seconds.toString()}s`;
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3_600);
  const mins = Math.floor((totalSec % 3_600) / 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${mins}m left`;
  return `${Math.max(1, mins)}m left`;
}

function makeDeterministicInvoiceHex(seq: number): string {
  let hex = "";
  for (let i = 0; i < 32; i += 1) {
    const byte = (0x5a * 29 + seq * 17 + i * 13) & 0xff;
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

function missionStatusLabel(status: number): "UNFUNDED" | "ACTIVE" | "CLOSED" {
  if (status === 1) return "ACTIVE";
  if (status === 2) return "CLOSED";
  return "UNFUNDED";
}

function grantStatusText(status: number): "ACTIVE" | "REVOKED" | "EXPIRED" | "EXHAUSTED" {
  if (status === 1) return "REVOKED";
  if (status === 2) return "EXPIRED";
  if (status === 3) return "EXHAUSTED";
  return "ACTIVE";
}

function formatPct(part: bigint, whole: bigint): string {
  if (whole === 0n) return "0.00%";
  const bps = (part * 10_000n) / whole;
  const wholePct = (bps / 100n).toString(10);
  const fracPct = (bps % 100n).toString(10).padStart(2, "0");
  return `${wholePct}.${fracPct}%`;
}

function actorDisplayName(addr: string, actors: MissionSandboxProps["actors"], contractId: string): string {
  if (addr === actors.owner.address) return `${actors.owner.alias} (Owner)`;
  if (addr === actors.manager.address) return `${actors.manager.alias} (Manager)`;
  if (addr === actors.research.address) return `${actors.research.alias} (Research)`;
  if (addr === actors.vision.address) return `${actors.vision.alias} (Vision)`;
  if (addr === actors.vendor_research.address) return `${actors.vendor_research.alias} (Vendor Research)`;
  if (addr === actors.vendor_vision.address) return `${actors.vendor_vision.alias} (Vendor Vision)`;
  if (addr === contractId) return `Vault Contract (${shortAddr(addr)})`;
  return shortAddr(addr);
}

function actorShortAlias(addr: string, actors: MissionSandboxProps["actors"]): string {
  return resolveActorAlias(addr, actors);
}

function describeAffectedAmounts(
  decision: OperationDecision,
  attemptedAmountText: string | null,
  assetSymbol: string,
): { affectedSummary: string; postCloseRefundSummary: string | null } {
  if (!decision.ok) {
    const attemptSuffix = attemptedAmountText ? ` (attempted ${attemptedAmountText} ${assetSymbol})` : "";
    return {
      affectedSummary: `0.00 ${assetSymbol} moved — state unchanged${attemptSuffix}`,
      postCloseRefundSummary: null,
    };
  }
  const prev = decision.previousState;
  const next = decision.state;

  if (decision.action === "fund") {
    const delta = next.funded - prev.funded;
    return {
      affectedSummary: `+${formatStroopsToDecimal(delta)} ${assetSymbol} funded & unlocked`,
      postCloseRefundSummary: null,
    };
  }
  if (decision.action === "grant") {
    const delta = next.activeAllocated - prev.activeAllocated;
    return {
      affectedSummary: `${formatStroopsToDecimal(delta)} ${assetSymbol} allocated (unlocked -> active)`,
      postCloseRefundSummary: null,
    };
  }
  if (decision.action === "pay") {
    const delta = next.spent - prev.spent;
    return {
      affectedSummary: `${formatStroopsToDecimal(delta)} ${assetSymbol} paid to vendor (active -> spent)`,
      postCloseRefundSummary: null,
    };
  }
  if (decision.action === "revoke") {
    const returned = next.unlocked - prev.unlocked;
    return {
      affectedSummary: `${formatStroopsToDecimal(returned)} ${assetSymbol} reclaimed (active -> unlocked)`,
      postCloseRefundSummary: null,
    };
  }
  if (decision.action === "close") {
    const refundedDelta = next.refunded - prev.refunded;
    const summary = `Refunded ${formatStroopsToDecimal(refundedDelta)} ${assetSymbol} (Unlocked ${formatStroopsToDecimal(prev.unlocked)} + Active ${formatStroopsToDecimal(prev.activeAllocated)})`;
    return {
      affectedSummary: summary,
      postCloseRefundSummary: summary,
    };
  }
  if (decision.action === "approve_pair") {
    return {
      affectedSummary: "Whitelist pair added (0 funds moved)",
      postCloseRefundSummary: null,
    };
  }
  return {
    affectedSummary: "Whitelist pair paused/revoked (grant reserve frozen, 0 funds moved)",
    postCloseRefundSummary: null,
  };
}

function decisionToLogEntry(
  id: number,
  step: number,
  decision: OperationDecision,
  actionLabel: string,
  sourceAccount: string,
  attemptedAmountText: string | null,
  props: MissionSandboxProps,
): DecisionLogEntry {
  const { affectedSummary, postCloseRefundSummary } = describeAffectedAmounts(
    decision,
    attemptedAmountText,
    props.assetSymbol,
  );

  let outcome: DecisionOutcomeKind = "ok";
  let badgeText = "OK";
  if (!decision.ok) {
    if (decision.errorKind === "contract_rule" && decision.contractError) {
      outcome = "contract_rule";
      badgeText = `REJECTED — Contract Rule #${decision.contractError.code} (${decision.contractError.name})`;
    } else {
      outcome = "local_planner";
      badgeText = `BLOCKED — Local Planner Guard (${decision.localErrorCode ?? "LOCAL_ERROR"})`;
    }
  }

  return {
    id,
    step,
    outcome,
    badgeText,
    actionLabel,
    actorLabel: actorDisplayName(sourceAccount, props.actors, props.contractId),
    sourceAccountLabel: shortAddr(sourceAccount),
    message: decision.message,
    affectedSummary,
    postCloseRefundSummary,
    timestampUtc: formatEpochUtc(decision.state.now),
  };
}

function buildPresetSession(preset: PresetId, props: MissionSandboxProps): SandboxSession {
  const nowStart = BigInt(props.grantExpiry) - 3600n;
  let state = createSandboxState({
    contractId: props.contractId,
    assetContractId: props.assetContractId,
    owner: props.actors.owner.address,
    manager: props.actors.manager.address,
    missionExpiry: BigInt(props.missionExpiry),
    now: nowStart,
    currentLedger: 0,
  });

  if (preset === "clean_unfunded") {
    return {
      preset,
      initialNow: nowStart,
      state,
      recordedOps: [],
      logs: [
        {
          id: 1,
          step: 0,
          outcome: "clock",
          badgeText: "PRESET LOADED",
          actionLabel: "Clean Unfunded Vault",
          actorLabel: "Local Sandbox",
          sourceAccountLabel: shortAddr(props.contractId),
          message:
            "Initialized empty MissionVault state (status = 0 UNFUNDED, 0 pairs, 0 grants). Approve pairs and fund in Tier 1.",
          affectedSummary: `0.00 ${props.assetSymbol} funded`,
          postCloseRefundSummary: null,
          timestampUtc: formatEpochUtc(state.now),
        },
      ],
      invoiceSeq: 1,
      nextLogId: 2,
      nextOpSeq: 1,
    };
  }

  const visionExpiry =
    preset === "expired_boundary" ? BigInt(props.grantExpiry) + 86_400n : BigInt(props.grantExpiry);

  const setupOps: Array<{ op: RawOperationInput; label: string }> = [
    {
      label: "approve_pair (research)",
      op: {
        opId: "preset_approve_research",
        action: "approve_pair",
        actorAlias: props.actors.owner.alias,
        sourceAccount: props.actors.owner.address,
        agent: props.actors.research.address,
        vendor: props.actors.vendor_research.address,
        timestamp: nowStart.toString(),
      },
    },
    {
      label: "approve_pair (vision)",
      op: {
        opId: "preset_approve_vision",
        action: "approve_pair",
        actorAlias: props.actors.owner.alias,
        sourceAccount: props.actors.owner.address,
        agent: props.actors.vision.address,
        vendor: props.actors.vendor_vision.address,
        timestamp: nowStart.toString(),
      },
    },
    {
      label: "fund (1.00 USDC)",
      op: {
        opId: "preset_fund",
        action: "fund",
        actorAlias: props.actors.owner.alias,
        sourceAccount: props.actors.owner.address,
        amount: "1.00",
        timestamp: nowStart.toString(),
      },
    },
    {
      label: "grant (research)",
      op: {
        opId: "preset_grant_research",
        action: "grant",
        actorAlias: props.actors.manager.alias,
        sourceAccount: props.actors.manager.address,
        grantId: "research",
        agent: props.actors.research.address,
        vendor: props.actors.vendor_research.address,
        cap: "0.40",
        maxPerPayment: "0.20",
        expiry: BigInt(props.grantExpiry).toString(),
        timestamp: nowStart.toString(),
      },
    },
    {
      label: "grant (vision)",
      op: {
        opId: "preset_grant_vision",
        action: "grant",
        actorAlias: props.actors.manager.alias,
        sourceAccount: props.actors.manager.address,
        grantId: "vision",
        agent: props.actors.vision.address,
        vendor: props.actors.vendor_vision.address,
        cap: "0.30",
        maxPerPayment: "0.25",
        expiry: visionExpiry.toString(),
        timestamp: nowStart.toString(),
      },
    },
  ];

  const recordedOps: RecordedOpEntry[] = [];
  for (const item of setupOps) {
    const res = evaluateOperation(state, item.op, { now: nowStart });
    if (res.ok) {
      state = res.state;
      recordedOps.push({
        op: item.op,
        succeeded: true,
        decision: {
          ok: true,
          errorKind: null,
          localErrorCode: null,
          contractError: null,
        },
      });
    }
  }

  if (preset === "expired_boundary") {
    const expiredNow = BigInt(props.grantExpiry);
    state = createSandboxState({
      contractId: state.contractId,
      assetContractId: state.assetContractId,
      owner: state.owner,
      manager: state.manager,
      missionExpiry: state.missionExpiry,
      now: expiredNow,
      currentLedger: state.currentLedger,
      status: state.status,
      funded: state.funded,
      spent: state.spent,
      unlocked: state.unlocked,
      activeAllocated: state.activeAllocated,
      refunded: state.refunded,
      grantCount: state.grantCount,
      approvedPairs: state.approvedPairs,
      grants: state.grants,
      paidInvoices: state.paidInvoices,
    });
    return {
      preset,
      initialNow: nowStart,
      state,
      recordedOps,
      logs: [
        {
          id: 1,
          step: 0,
          outcome: "clock",
          badgeText: "PRESET LOADED",
          actionLabel: "Expired Boundary Demo",
          actorLabel: "Local Sandbox",
          sourceAccountLabel: shortAddr(props.contractId),
          message:
            "Clock positioned at research grant expiry (now == grant.expiry). Paying on 'research' triggers #11 GrantExpired while 'vision' remains active and Owner revoke() reclaims unused reserve.",
          affectedSummary: `1.00 ${props.assetSymbol} funded · 0.70 allocated · 0.30 unlocked`,
          postCloseRefundSummary: null,
          timestampUtc: formatEpochUtc(state.now),
        },
      ],
      invoiceSeq: 1,
      nextLogId: 2,
      nextOpSeq: 1,
    };
  }

  return {
    preset,
    initialNow: nowStart,
    state,
    recordedOps,
    logs: [
      {
        id: 1,
        step: 0,
        outcome: "clock",
        badgeText: "PRESET LOADED",
        actionLabel: "Active Mission (1.00 USDC)",
        actorLabel: "Local Sandbox",
        sourceAccountLabel: shortAddr(props.contractId),
        message:
          "Loaded Active Mission with 1.00 USDC funded, 2 approved pairs, 0.40 USDC 'research' grant (max 0.20), 0.30 USDC 'vision' grant (max 0.25), and 0.30 USDC unlocked reserve.",
        affectedSummary: `1.00 ${props.assetSymbol} funded · 0.70 allocated · 0.30 unlocked`,
        postCloseRefundSummary: null,
        timestampUtc: formatEpochUtc(state.now),
      },
    ],
    invoiceSeq: 1,
    nextLogId: 2,
    nextOpSeq: 1,
  };
}

type WorkerGrantCardProps = {
  view: SandboxGrantView;
  props: MissionSandboxProps;
  contractId: string;
  missionStatus: number;
  paidInvoices: readonly string[];
  suggestedInvoice: string;
  onExecutePay: (payload: {
    grantId: string;
    amount: string;
    vendor: string;
    invoiceId: string;
    sourceAccount: string;
  }) => boolean;
  onExecuteRevoke: (grantId: string, sourceAccount: string) => void;
};

function WorkerGrantCard({
  view,
  props,
  contractId,
  missionStatus,
  paidInvoices,
  suggestedInvoice,
  onExecutePay,
  onExecuteRevoke,
}: WorkerGrantCardProps) {
  const [amount, setAmount] = useState("0.12");
  const [vendorChoice, setVendorChoice] = useState<string>(view.vendor);
  const [customVendor, setCustomVendor] = useState<string>("");
  const [manualInvoiceId, setManualInvoiceId] = useState<string | null>(null);
  const [signer, setSigner] = useState<string>(view.agent);
  const invoiceId = manualInvoiceId ?? suggestedInvoice;

  const isPausedPair = !view.pairApproved && !view.revoked && missionStatus !== 2;
  const isBlocked = view.computedStatus === 1 || view.computedStatus === 2;
  const spentNum = Number((view.spent * 100n) / (view.cap > 0n ? view.cap : 1n));
  const statusLabel = grantStatusText(view.computedStatus);

  const cardRoleTitle =
    view.grantId === "research"
      ? "Worker: Research Agent"
      : view.grantId === "vision"
        ? "Worker: Vision Agent"
        : `Worker Grant: ${view.grantId}`;

  const boundVendorName =
    view.vendor === props.actors.vendor_research.address
      ? props.actors.vendor_research.alias
      : view.vendor === props.actors.vendor_vision.address
        ? props.actors.vendor_vision.alias
        : shortAddr(view.vendor);

  const resolvedVendor = vendorChoice === "__custom__" ? customVendor.trim() : vendorChoice;

  return (
    <article
      className={`${s.workerCard} ${
        isPausedPair ? s.workerCardPaused : isBlocked ? s.workerCardBlocked : ""
      }`}
    >
      <div className={`${s.virtualStrip} ${isBlocked ? s.virtualStripBlocked : ""}`}>
        <div className={s.virtualChipRow}>
          <span className={s.virtualChip} aria-hidden="true" />
          <div>
            <div className={s.virtualTitle}>{cardRoleTitle}</div>
            <div className={`${s.virtualAddr} ${s.mono}`}>
              grantId: <strong>{view.grantId}</strong> · agent {shortAddr(view.agent)}
            </div>
          </div>
        </div>
        <div className={s.btnRow}>
          {isPausedPair && (
            <span className={`${s.roleTag} ${s.roleTagAmber}`}>
              PAUSED (pair_approved === false)
            </span>
          )}
          <span
            className={`${s.roleTag} ${
              view.computedStatus === 0
                ? s.roleTagTeal
                : view.computedStatus === 1
                  ? s.roleTagCrimson
                  : view.computedStatus === 2
                    ? s.roleTagAmber
                    : s.roleTagMuted
            }`}
          >
            {statusLabel}
          </span>
        </div>
      </div>

      <div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: "12px",
            marginBottom: "6px",
          }}
        >
          <span style={{ color: "var(--text-dim)" }}>
            Spent:{" "}
            <strong className={s.mono}>
              {formatStroopsToDecimal(view.spent)} {props.assetSymbol}
            </strong>{" "}
            / {formatStroopsToDecimal(view.cap)} {props.assetSymbol}
          </span>
          <span className={s.mono} style={{ color: "var(--muted)" }}>
            {formatPct(view.spent, view.cap)}
          </span>
        </div>
        <div className={s.progressTrack}>
          <div
            className={`${s.progressFill} ${
              isPausedPair
                ? s.progressFillPaused
                : isBlocked
                  ? s.progressFillBlocked
                  : ""
            }`}
            style={{ width: `${Math.min(100, Math.max(4, spentNum))}%` }}
          />
        </div>
      </div>

      <div className={s.nodeMetrics}>
        <div>
          <small>Grant Cap</small>
          <b className={s.mono}>
            {formatStroopsToDecimal(view.cap)} {props.assetSymbol}
          </b>
        </div>
        <div>
          <small>Max / Payment</small>
          <b className={s.mono}>
            {formatStroopsToDecimal(view.maxPerPayment)} {props.assetSymbol}
          </b>
        </div>
        <div>
          <small>{isPausedPair ? "Paused-Reserved (Locked)" : "Remaining"}</small>
          <b
            className={`${s.mono} ${
              isPausedPair
                ? s.valAmber
                : view.remaining > 0n
                  ? s.valTeal
                  : ""
            }`}
          >
            {formatStroopsToDecimal(view.remaining)} {props.assetSymbol}
          </b>
        </div>
      </div>

      <div className={s.vendorBox}>
        <div>
          <div style={{ fontSize: "11px", color: isPausedPair ? "var(--amber)" : "var(--muted)" }}>
            Vendor Binding · {view.pairApproved ? "Owner-Approved Pair" : "Pair Not Approved (#21)"}
          </div>
          <div className={s.mono} style={{ fontWeight: 700, fontSize: "12px" }}>
            {boundVendorName} ({shortAddr(view.vendor)})
          </div>
        </div>
        <div className={s.btnRow}>
          <span className={`${s.roleTag} ${view.pairApproved ? s.roleTagTeal : s.roleTagAmber}`}>
            {view.pairApproved ? "Pair Approved" : "Pair Paused"}
          </span>
          <button
            type="button"
            className={s.actionBtnCrimson}
            onClick={() => onExecuteRevoke(view.grantId, props.actors.owner.address)}
          >
            {view.revoked ? "Test Double-Revoke (#18)" : "Revoke Grant (Owner)"}
          </button>
        </div>
      </div>

      {isPausedPair && (
        <div className={s.pausedBanner} role="note">
          <strong>Pair Paused (Reversible):</strong> Owner revoked{" "}
          <span className={s.mono}>({shortAddr(view.agent)}, {shortAddr(view.vendor)})</span>.
          Remaining <span className={s.mono}>{formatStroopsToDecimal(view.remaining)} {props.assetSymbol}</span>{" "}
          stays reserved until Owner re-approves the pair (<span className={s.mono}>#21 PairNotApproved</span>).
        </div>
      )}

      <div className={s.subPanel}>
        <div className={s.subPanelTitle}>
          <span>Execute Worker Payment (pay)</span>
          <span className={s.mono} style={{ fontSize: "10.5px", color: "var(--muted)" }}>
            exp: {formatEpochUtc(view.expiry)}
          </span>
        </div>

        <div className={s.formGrid}>
          <div className={s.field}>
            <label className={s.fieldLabel} htmlFor={`pay-amt-${view.grantId}`}>
              Amount ({props.assetSymbol})
            </label>
            <input
              id={`pay-amt-${view.grantId}`}
              className={`${s.input} ${s.mono}`}
              type="text"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.12"
            />
          </div>

          <div className={s.field}>
            <label className={s.fieldLabel} htmlFor={`pay-signer-${view.grantId}`}>
              Signing Account (sourceAccount)
            </label>
            <select
              id={`pay-signer-${view.grantId}`}
              className={s.select}
              value={signer}
              onChange={(e) => setSigner(e.target.value)}
            >
              <option value={view.agent}>Grant Agent ({actorShortAlias(view.agent, props.actors)})</option>
              <option value={props.actors.owner.address}>Wrong Actor: Owner (LOCAL_WRONG_ACTOR)</option>
              <option value={props.actors.manager.address}>Wrong Actor: Manager (LOCAL_WRONG_ACTOR)</option>
              <option value={contractId}>Contract C... (LOCAL_INVALID_SOURCE_ACCOUNT)</option>
            </select>
          </div>

          <div className={s.field}>
            <label className={s.fieldLabel} htmlFor={`pay-vendor-${view.grantId}`}>
              Vendor Recipient
            </label>
            <select
              id={`pay-vendor-${view.grantId}`}
              className={s.select}
              value={vendorChoice}
              onChange={(e) => setVendorChoice(e.target.value)}
            >
              <option value={props.actors.vendor_research.address}>
                {props.actors.vendor_research.alias} ({shortAddr(props.actors.vendor_research.address)})
              </option>
              <option value={props.actors.vendor_vision.address}>
                {props.actors.vendor_vision.alias} ({shortAddr(props.actors.vendor_vision.address)})
              </option>
              {view.vendor !== props.actors.vendor_research.address &&
                view.vendor !== props.actors.vendor_vision.address && (
                  <option value={view.vendor}>Bound Vendor ({shortAddr(view.vendor)})</option>
                )}
              <option value="__custom__">Custom StrKey Address…</option>
            </select>
          </div>

          <div className={s.field}>
            <label className={s.fieldLabel} htmlFor={`pay-inv-${view.grantId}`}>
              Invoice ID (64 hex, no 0x)
            </label>
            <input
              id={`pay-inv-${view.grantId}`}
              className={`${s.input} ${s.mono}`}
              type="text"
              value={invoiceId}
              onChange={(e) => setManualInvoiceId(e.target.value)}
            />
          </div>

          {vendorChoice === "__custom__" && (
            <div className={`${s.field} ${s.fieldFull}`}>
              <label className={s.fieldLabel} htmlFor={`pay-custom-vendor-${view.grantId}`}>
                Custom Vendor StrKey
              </label>
              <input
                id={`pay-custom-vendor-${view.grantId}`}
                className={`${s.input} ${s.mono}`}
                type="text"
                value={customVendor}
                onChange={(e) => setCustomVendor(e.target.value)}
                placeholder="G..."
              />
            </div>
          )}
        </div>

        <div className={s.btnRow}>
          <button
            type="button"
            className={s.actionBtn}
            onClick={() => {
              const ok = onExecutePay({
                grantId: view.grantId,
                amount: amount.trim(),
                vendor: resolvedVendor,
                invoiceId: invoiceId.trim(),
                sourceAccount: signer,
              });
              if (ok) {
                setManualInvoiceId(null);
              }
            }}
          >
            Pay {props.assetSymbol}
          </button>
          <button
            type="button"
            className={s.actionBtnSecondary}
            onClick={() => setManualInvoiceId(null)}
          >
            Fresh Invoice Hex
          </button>
          {paidInvoices.length > 0 && (
            <button
              type="button"
              className={s.actionBtnSecondary}
              onClick={() => setManualInvoiceId(paidInvoices[0])}
            >
              Replay Paid (#16)
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export default function MissionSandbox(props: MissionSandboxProps) {
  const [session, setSession] = useState<SandboxSession>(() =>
    buildPresetSession("active_1_usdc", props),
  );

  // Tier 1 (Owner) state
  const [ownerSigner, setOwnerSigner] = useState<string>(props.actors.owner.address);
  const [fundAmount, setFundAmount] = useState<string>("0.50");
  const [pairAgentChoice, setPairAgentChoice] = useState<string>(props.actors.research.address);
  const [pairVendorChoice, setPairVendorChoice] = useState<string>(
    props.actors.vendor_research.address,
  );
  const [customPairAgent, setCustomPairAgent] = useState<string>("");
  const [customPairVendor, setCustomPairVendor] = useState<string>("");

  // Tier 2 (Manager) state
  const [managerSigner, setManagerSigner] = useState<string>(props.actors.manager.address);
  const [newGrantId, setNewGrantId] = useState<string>("analytics");
  const [newGrantAgentChoice, setNewGrantAgentChoice] = useState<string>(
    props.actors.research.address,
  );
  const [newGrantVendorChoice, setNewGrantVendorChoice] = useState<string>(
    props.actors.vendor_research.address,
  );
  const [customGrantAgent, setCustomGrantAgent] = useState<string>("");
  const [customGrantVendor, setCustomGrantVendor] = useState<string>("");
  const [newGrantCap, setNewGrantCap] = useState<string>("0.20");
  const [newGrantMaxPerTx, setNewGrantMaxPerTx] = useState<string>("0.10");
  const [newGrantExpiryInput, setNewGrantExpiryInput] = useState<string>(
    String(props.grantExpiry),
  );

  // Log & Manifest export controls
  const [logFilter, setLogFilter] = useState<LogFilter>("all");
  const [includeRejectedInManifest, setIncludeRejectedInManifest] = useState<boolean>(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const state = session.state;

  const switchPreset = (preset: PresetId) => {
    setSession(buildPresetSession(preset, props));
    setOwnerSigner(props.actors.owner.address);
    setManagerSigner(props.actors.manager.address);
    setNewGrantExpiryInput(String(props.grantExpiry));
    setCopyFeedback(null);
  };

  const applyOperationsBatch = (
    items: Array<{
      op: RawOperationInput;
      label: string;
      attemptedAmountText?: string | null;
    }>,
  ): boolean => {
    let currentState = session.state;
    const nextRecorded = [...session.recordedOps];
    const addedLogs: DecisionLogEntry[] = [];
    let invSeq = session.invoiceSeq;
    let logId = session.nextLogId;
    let opSeq = session.nextOpSeq;
    let allOk = true;

    for (const item of items) {
      if (
        containsSecretShapedValue(item.op) ||
        containsSecretShapedValue(item.label) ||
        containsSecretShapedValue(item.attemptedAmountText)
      ) {
        allOk = false;
        const redacted = buildRedactedSecretLogFields(
          typeof item.op?.action === "string" ? item.op.action : null,
        );
        addedLogs.push({
          id: logId,
          step: logId - 1,
          outcome: "local_planner",
          ...redacted,
          postCloseRefundSummary: null,
          timestampUtc: formatEpochUtc(currentState.now),
        });
        logId += 1;
        continue;
      }

      const stampedOp: RawOperationInput = {
        opId: item.op.opId ?? `op_${String(opSeq).padStart(3, "0")}`,
        actorAlias:
          item.op.actorAlias ??
          actorShortAlias(
            typeof item.op.sourceAccount === "string" ? item.op.sourceAccount : "",
            props.actors,
          ),
        timestamp: currentState.now.toString(),
        ...item.op,
      };
      opSeq += 1;

      const decision = evaluateOperation(currentState, stampedOp, {
        now: currentState.now,
      });

      const sourceStr =
        typeof stampedOp.sourceAccount === "string" ? stampedOp.sourceAccount : "";
      addedLogs.push(
        decisionToLogEntry(
          logId,
          logId - 1,
          decision,
          item.label,
          sourceStr,
          item.attemptedAmountText ?? null,
          props,
        ),
      );
      logId += 1;

      const decisionSummary = {
        ok: decision.ok,
        errorKind: decision.errorKind,
        localErrorCode: decision.localErrorCode,
        contractError: decision.contractError,
      } as const;

      if (decision.ok) {
        currentState = decision.state;
        nextRecorded.push({ op: stampedOp, succeeded: true, decision: decisionSummary });
        if (decision.action === "pay") {
          invSeq += 1;
        }
      } else {
        allOk = false;
        nextRecorded.push({ op: stampedOp, succeeded: false, decision: decisionSummary });
      }
    }

    setSession((prev) => ({
      ...prev,
      state: currentState,
      recordedOps: nextRecorded,
      logs: [...addedLogs.reverse(), ...prev.logs],
      invoiceSeq: invSeq,
      nextLogId: logId,
      nextOpSeq: opSeq,
    }));
    return allOk;
  };

  const advanceClock = (label: string, targetNow: bigint) => {
    setSession((prev) => {
      const nextNow = targetNow > prev.state.now ? targetNow : prev.state.now;
      const nextState = createSandboxState({
        contractId: prev.state.contractId,
        assetContractId: prev.state.assetContractId,
        owner: prev.state.owner,
        manager: prev.state.manager,
        missionExpiry: prev.state.missionExpiry,
        now: nextNow,
        currentLedger: prev.state.currentLedger,
        status: prev.state.status,
        funded: prev.state.funded,
        spent: prev.state.spent,
        unlocked: prev.state.unlocked,
        activeAllocated: prev.state.activeAllocated,
        refunded: prev.state.refunded,
        grantCount: prev.state.grantCount,
        approvedPairs: prev.state.approvedPairs,
        grants: prev.state.grants,
        paidInvoices: prev.state.paidInvoices,
      });

      const clockLog: DecisionLogEntry = {
        id: prev.nextLogId,
        step: prev.nextLogId - 1,
        outcome: "clock",
        badgeText: "SANDBOX CLOCK",
        actionLabel: `Clock: ${label}`,
        actorLabel: "Local Simulation Clock",
        sourceAccountLabel: "local_preflight",
        message: `Advanced simulated timestamp from ${formatEpochUtc(prev.state.now)} (${prev.state.now.toString()}) to ${formatEpochUtc(nextNow)} (${nextNow.toString()}).`,
        affectedSummary:
          nextNow >= prev.state.missionExpiry
            ? "Clock is now at/past missionExpiry (#5 MissionExpired active)"
            : `Mission expiry ${formatDeltaDuration(prev.state.missionExpiry - nextNow)}`,
        postCloseRefundSummary: null,
        timestampUtc: formatEpochUtc(nextNow),
      };

      return {
        ...prev,
        state: nextState,
        logs: [clockLog, ...prev.logs],
        nextLogId: prev.nextLogId + 1,
      };
    });
  };

  // Grant views via single policy engine
  const grantViews = useMemo(
    () => state.grants.map((g) => computeGrantView(state, g)),
    [state],
  );

  // Parsed preview for Fund input
  const fundStroopsPreview = useMemo(() => {
    try {
      const sVal = parseDecimalToStroops(fundAmount.trim());
      return `${sVal.toString()} stroops`;
    } catch {
      return "Invalid 7-decimal input (will trigger LOCAL_INVALID_AMOUNT)";
    }
  }, [fundAmount]);

  // 1-Click Probe Handlers
  const probeValidPayment = () => {
    const activeView =
      grantViews.find((gv) => gv.grantId === "research" && gv.computedStatus === 0 && gv.pairApproved) ??
      grantViews.find((gv) => gv.computedStatus === 0 && gv.pairApproved && gv.remaining > 0n) ??
      grantViews[0];

    const grantId = activeView ? activeView.grantId : "research";
    const sourceAccount = activeView ? activeView.agent : props.actors.research.address;
    const vendor = activeView ? activeView.vendor : props.actors.vendor_research.address;
    const invoiceId = makeDeterministicInvoiceHex(session.invoiceSeq);

    applyOperationsBatch([
      {
        label: "Probe: Valid Payment (0.12 USDC)",
        attemptedAmountText: "0.12",
        op: {
          action: "pay",
          sourceAccount,
          grantId,
          vendor,
          invoiceId,
          amount: "0.12",
        },
      },
    ]);
  };

  const probeWrongVendor = () => {
    const target =
      grantViews.find((gv) => gv.computedStatus === 0 && gv.pairApproved) ??
      grantViews[0];
    const grantId = target ? target.grantId : "research";
    const sourceAccount = target ? target.agent : props.actors.research.address;
    const wrongVendor =
      target && target.vendor === props.actors.vendor_vision.address
        ? props.actors.vendor_research.address
        : props.actors.vendor_vision.address;
    const invoiceId = makeDeterministicInvoiceHex(session.invoiceSeq + 100);

    applyOperationsBatch([
      {
        label: "Probe: Wrong Vendor (#13 InvalidVendor)",
        attemptedAmountText: "0.05",
        op: {
          action: "pay",
          sourceAccount,
          grantId,
          vendor: wrongVendor,
          invoiceId,
          amount: "0.05",
        },
      },
    ]);
  };

  const probeExceedsMaxPerTx = () => {
    const target =
      grantViews.find((gv) => gv.computedStatus === 0 && gv.pairApproved) ??
      grantViews[0];
    const grantId = target ? target.grantId : "research";
    const sourceAccount = target ? target.agent : props.actors.research.address;
    const vendor = target ? target.vendor : props.actors.vendor_research.address;
    const overMax = target ? target.maxPerPayment + 100_000n : 2_100_000n;
    const overMaxDecimal = formatStroopsToDecimal(overMax);
    const invoiceId = makeDeterministicInvoiceHex(session.invoiceSeq + 101);

    applyOperationsBatch([
      {
        label: "Probe: Exceeds Max / Tx (#14 ExceedsMaxPerPayment)",
        attemptedAmountText: overMaxDecimal,
        op: {
          action: "pay",
          sourceAccount,
          grantId,
          vendor,
          invoiceId,
          amount: overMaxDecimal,
        },
      },
    ]);
  };

  const probeExceedsRemainingCap = () => {
    const alreadyTight = grantViews.find(
      (gv) =>
        gv.computedStatus === 0 &&
        gv.pairApproved &&
        gv.remaining > 0n &&
        gv.remaining < gv.maxPerPayment,
    );
    if (alreadyTight) {
      const attempt = formatStroopsToDecimal(alreadyTight.maxPerPayment);
      applyOperationsBatch([
        {
          label: "Probe: Exceeds Remaining Cap (#15 ExceedsGrantRemaining)",
          attemptedAmountText: attempt,
          op: {
            action: "pay",
            sourceAccount: alreadyTight.agent,
            grantId: alreadyTight.grantId,
            vendor: alreadyTight.vendor,
            invoiceId: makeDeterministicInvoiceHex(session.invoiceSeq + 102),
            amount: attempt,
          },
        },
      ]);
      return;
    }

    const prepCandidate = grantViews.find(
      (gv) =>
        gv.computedStatus === 0 &&
        gv.pairApproved &&
        gv.remaining >= gv.maxPerPayment &&
        gv.maxPerPayment > 100_000n,
    );
    if (prepCandidate) {
      const targetRemaining = prepCandidate.maxPerPayment - 500_000n > 0n
        ? prepCandidate.maxPerPayment - 500_000n
        : prepCandidate.maxPerPayment / 2n;
      const neededSpend = prepCandidate.remaining - targetRemaining;
      const stepAmount =
        neededSpend <= prepCandidate.maxPerPayment ? neededSpend : prepCandidate.maxPerPayment;
      const stepDecimal = formatStroopsToDecimal(stepAmount);
      const attemptDecimal = formatStroopsToDecimal(prepCandidate.maxPerPayment);

      const batch: Array<{
        op: RawOperationInput;
        label: string;
        attemptedAmountText?: string | null;
      }> = [];

      if (stepAmount > 0n) {
        batch.push({
          label: `Prep Step: Pay ${stepDecimal} so remaining < max/tx`,
          attemptedAmountText: stepDecimal,
          op: {
            action: "pay",
            sourceAccount: prepCandidate.agent,
            grantId: prepCandidate.grantId,
            vendor: prepCandidate.vendor,
            invoiceId: makeDeterministicInvoiceHex(session.invoiceSeq + 103),
            amount: stepDecimal,
          },
        });
      }
      if (prepCandidate.remaining - stepAmount < prepCandidate.maxPerPayment) {
        batch.push({
          label: "Probe: Exceeds Remaining Cap (#15 ExceedsGrantRemaining)",
          attemptedAmountText: attemptDecimal,
          op: {
            action: "pay",
            sourceAccount: prepCandidate.agent,
            grantId: prepCandidate.grantId,
            vendor: prepCandidate.vendor,
            invoiceId: makeDeterministicInvoiceHex(session.invoiceSeq + 104),
            amount: attemptDecimal,
          },
        });
      }
      applyOperationsBatch(batch);
      return;
    }

    const fallback = grantViews[0];
    applyOperationsBatch([
      {
        label: "Probe: Exceeds Remaining Cap (#15 ExceedsGrantRemaining)",
        attemptedAmountText: "0.25",
        op: {
          action: "pay",
          sourceAccount: fallback ? fallback.agent : props.actors.vision.address,
          grantId: fallback ? fallback.grantId : "vision",
          vendor: fallback ? fallback.vendor : props.actors.vendor_vision.address,
          invoiceId: makeDeterministicInvoiceHex(session.invoiceSeq + 105),
          amount: "0.25",
        },
      },
    ]);
  };

  const probeDuplicateInvoice = () => {
    const activeTarget =
      grantViews.find((gv) => gv.computedStatus === 0 && gv.pairApproved && gv.remaining >= 500_000n) ??
      grantViews[0];
    const grantId = activeTarget ? activeTarget.grantId : "research";
    const sourceAccount = activeTarget ? activeTarget.agent : props.actors.research.address;
    const vendor = activeTarget ? activeTarget.vendor : props.actors.vendor_research.address;

    if (state.paidInvoices.length > 0) {
      applyOperationsBatch([
        {
          label: "Probe: Duplicate Invoice ID (#16 InvoiceAlreadyPaid)",
          attemptedAmountText: "0.05",
          op: {
            action: "pay",
            sourceAccount,
            grantId,
            vendor,
            invoiceId: state.paidInvoices[0],
            amount: "0.05",
          },
        },
      ]);
      return;
    }

    const freshInv = makeDeterministicInvoiceHex(session.invoiceSeq + 200);
    applyOperationsBatch([
      {
        label: "Prep Step: Pay 0.05 USDC (records invoice)",
        attemptedAmountText: "0.05",
        op: {
          action: "pay",
          sourceAccount,
          grantId,
          vendor,
          invoiceId: freshInv,
          amount: "0.05",
        },
      },
      {
        label: "Probe: Replay Same Invoice (#16 InvoiceAlreadyPaid)",
        attemptedAmountText: "0.05",
        op: {
          action: "pay",
          sourceAccount,
          grantId,
          vendor,
          invoiceId: freshInv,
          amount: "0.05",
        },
      },
    ]);
  };

  const probeRevokedPair = () => {
    const pausedGrant = grantViews.find((gv) => !gv.pairApproved && gv.computedStatus === 0);
    if (pausedGrant) {
      applyOperationsBatch([
        {
          label: "Probe: Pay on Revoked Pair (#21 PairNotApproved)",
          attemptedAmountText: "0.05",
          op: {
            action: "pay",
            sourceAccount: pausedGrant.agent,
            grantId: pausedGrant.grantId,
            vendor: pausedGrant.vendor,
            invoiceId: makeDeterministicInvoiceHex(session.invoiceSeq + 300),
            amount: "0.05",
          },
        },
      ]);
      return;
    }

    applyOperationsBatch([
      {
        label: "Probe: Unapproved Pair Grant (#21 PairNotApproved)",
        attemptedAmountText: "0.10",
        op: {
          action: "grant",
          sourceAccount: state.manager,
          grantId: `sybil_${session.nextOpSeq}`,
          agent: props.actors.research.address,
          vendor: props.actors.vendor_vision.address,
          cap: "0.10",
          maxPerPayment: "0.10",
          expiry: String(state.missionExpiry),
        },
      },
    ]);
  };

  const probeWrongActor = () => {
    applyOperationsBatch([
      {
        label: "Probe: Manager Calls close() (LOCAL_WRONG_ACTOR)",
        op: {
          action: "close",
          sourceAccount: state.manager,
        },
      },
    ]);
  };

  const probePostCloseVsMissingGrant = () => {
    const existing = grantViews[0];
    const batch: Array<{
      op: RawOperationInput;
      label: string;
      attemptedAmountText?: string | null;
    }> = [];

    if (state.status === 1) {
      batch.push({
        label: "Close Mission (for post-close #4 vs #9 probe)",
        op: {
          action: "close",
          sourceAccount: state.owner,
        },
      });
    }

    if (existing) {
      batch.push({
        label: "Probe: Post-Close Existing Grant Pay (#4 MissionNotActive)",
        attemptedAmountText: "0.05",
        op: {
          action: "pay",
          sourceAccount: existing.agent,
          grantId: existing.grantId,
          vendor: existing.vendor,
          invoiceId: makeDeterministicInvoiceHex(session.invoiceSeq + 400),
          amount: "0.05",
        },
      });
    } else {
      batch.push({
        label: "Probe: Non-Active Grant Allocation (#4 MissionNotActive)",
        attemptedAmountText: "0.10",
        op: {
          action: "grant",
          sourceAccount: state.manager,
          grantId: "post_close_probe",
          agent: props.actors.research.address,
          vendor: props.actors.vendor_research.address,
          cap: "0.10",
          maxPerPayment: "0.10",
          expiry: String(state.missionExpiry),
        },
      });
    }

    batch.push({
      label: "Probe: Missing Grant Pay (#9 GrantNotFound checked before #4)",
      attemptedAmountText: "0.05",
      op: {
        action: "pay",
        sourceAccount: props.actors.research.address,
        grantId: "missing_grant_id",
        vendor: props.actors.vendor_research.address,
        invoiceId: makeDeterministicInvoiceHex(session.invoiceSeq + 401),
        amount: "0.05",
      },
    });

    applyOperationsBatch(batch);
  };

  // Filtered Decision Logs
  const filteredLogs = useMemo(() => {
    if (logFilter === "all") return session.logs;
    return session.logs.filter((entry) => entry.outcome === logFilter);
  }, [logFilter, session.logs]);

  // Manifest Export + Full Replay Verification (with Secret/Malformed Sanitization)
  const sanitizedExport = useMemo(
    () =>
      sanitizeExportableOperations(session.recordedOps, {
        includeRejected: includeRejectedInManifest,
      }),
    [includeRejectedInManifest, session.recordedOps],
  );

  const exportedManifest = useMemo(() => {
    const workersMap = new Map<
      string,
      {
        alias: string;
        address: string;
        grantId: string;
        vendorAlias: string;
        vendorAddress: string;
        capStroops: string;
        maxPerPaymentStroops: string;
        expiry: string;
      }
    >();

    for (const g of state.grants) {
      workersMap.set(g.grantId, {
        alias: actorShortAlias(g.agent, props.actors),
        address: g.agent,
        grantId: g.grantId,
        vendorAlias: actorShortAlias(g.vendor, props.actors),
        vendorAddress: g.vendor,
        capStroops: g.cap.toString(),
        maxPerPaymentStroops: g.maxPerPayment.toString(),
        expiry: g.expiry.toString(),
      });
    }

    // Include valid rejected grant probe definitions when explicitly exported with includeRejectedInManifest
    for (const op of sanitizedExport.operations) {
      if (op.action === "grant" && typeof op.grantId === "string" && !workersMap.has(op.grantId)) {
        const agentAddr = typeof op.agent === "string" ? op.agent : "";
        const vendorAddr = typeof op.vendor === "string" ? op.vendor : "";
        try {
          const capVal =
            op.capStroops !== undefined
              ? BigInt(String(op.capStroops))
              : parseDecimalToStroops(String(op.cap));
          const maxVal =
            op.maxPerPaymentStroops !== undefined
              ? BigInt(String(op.maxPerPaymentStroops))
              : parseDecimalToStroops(String(op.maxPerPayment));
          const expVal = BigInt(String(op.expiry));
          if (capVal > 0n && maxVal > 0n && maxVal <= capVal && expVal <= state.missionExpiry) {
            workersMap.set(op.grantId, {
              alias: actorShortAlias(agentAddr, props.actors),
              address: agentAddr,
              grantId: op.grantId,
              vendorAlias: actorShortAlias(vendorAddr, props.actors),
              vendorAddress: vendorAddr,
              capStroops: capVal.toString(),
              maxPerPaymentStroops: maxVal.toString(),
              expiry: expVal.toString(),
            });
          }
        } catch {
          // Malformed grant fields already excluded by sanitizeExportableOperations
        }
      }
    }

    return exportSandboxToManifest(state, {
      ownerAlias: props.actors.owner.alias,
      managerAlias: props.actors.manager.alias,
      workers: Array.from(workersMap.values()),
      initialTimestamp: session.initialNow.toString(),
      evaluationTimestamp: state.now.toString(),
      operations: sanitizedExport.operations,
    });
  }, [props.actors, sanitizedExport.operations, session.initialNow, state]);

  const manifestJson = useMemo(
    () => JSON.stringify(exportedManifest, null, 2),
    [exportedManifest],
  );

  const manifestValidation = useMemo(
    () => validateMissionManifest(exportedManifest),
    [exportedManifest],
  );

  const offlineReplayCheck = useMemo(
    () => simulateMissionPlan(exportedManifest),
    [exportedManifest],
  );

  const replayComparison = useMemo(
    () => compareSandboxAndReplayStates(state, sanitizedExport.entries, offlineReplayCheck),
    [offlineReplayCheck, sanitizedExport.entries, state],
  );

  const releaseGuard = useMemo(
    () =>
      guardManifestTextForRelease(
        manifestJson,
        manifestValidation,
        exportedManifest,
        replayComparison,
      ),
    [exportedManifest, manifestJson, manifestValidation, replayComparison],
  );

  const handleCopyManifest = async () => {
    if (!releaseGuard.ok) {
      setCopyFeedback(releaseGuard.reason ?? "Blocked invalid or secret-contaminated manifest.");
      return;
    }
    try {
      await navigator.clipboard.writeText(manifestJson);
      setCopyFeedback("Copied sanitized manifest JSON to clipboard.");
    } catch {
      setCopyFeedback("Clipboard unavailable — use Download manifest.json or copy from preview.");
    }
  };

  const handleDownloadManifest = () => {
    if (!releaseGuard.ok) {
      setCopyFeedback(releaseGuard.reason ?? "Blocked invalid or secret-contaminated manifest.");
      return;
    }
    const blob = new Blob([manifestJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "float402-sandbox-manifest.json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setCopyFeedback("Downloaded float402-sandbox-manifest.json.");
  };

  const resolvedPairAgent =
    pairAgentChoice === "__custom__" ? customPairAgent.trim() : pairAgentChoice;
  const resolvedPairVendor =
    pairVendorChoice === "__custom__" ? customPairVendor.trim() : pairVendorChoice;
  const resolvedGrantAgent =
    newGrantAgentChoice === "__custom__" ? customGrantAgent.trim() : newGrantAgentChoice;
  const resolvedGrantVendor =
    newGrantVendorChoice === "__custom__" ? customGrantVendor.trim() : newGrantVendorChoice;

  const refundablePreview = state.unlocked + state.activeAllocated;
  const missionLabel = missionStatusLabel(state.status);
  const currentInvoiceSuggestion = makeDeterministicInvoiceHex(session.invoiceSeq);

  return (
    <>
      <AppTopbar
        active="sandbox"
        rightSlot={
          <>
            <span className={s.simPill}>
              <span className={s.netDotAmber} />
              STELLAR TESTNET · LOCAL PREFLIGHT · 0 TXS
            </span>
            <a
              className={`${s.contractChip} ${s.mono}`}
              href={`${props.explorerBase}/contract/${props.contractId}`}
              target="_blank"
              rel="noreferrer"
            >
              Vault v2 {shortAddr(props.contractId)} ↗
            </a>
            <a
              className={`${s.netPill} ${s.mono}`}
              href={`${props.explorerBase}/contract/${props.assetContractId}`}
              target="_blank"
              rel="noreferrer"
            >
              {props.assetSymbol} SAC · 7 dec
            </a>
          </>
        }
      />

      <main className={s.shell}>
      {/* Permanent Non-Dismissible Simulation Banner */}
      <section className={s.simBanner} aria-label="Local policy sandbox disclaimer">
        <div className={s.simBannerHead}>
          <h2 className={s.simBannerTitle}>
            LOCAL POLICY SANDBOX — SIMULATED (NOT ON-CHAIN · ZERO FUNDS MOVED)
          </h2>
          <span className={`${s.simLayerPill} ${s.mono}`}>
            verificationLayer: &quot;{state.verificationLayer}&quot;
          </span>
        </div>
        <p className={s.simBannerBody}>
          Every action on this page evaluates locally in your browser via{" "}
          <span className={s.mono}>web/src/lib/sandbox/policy-engine.mjs</span>. No Soroban RPC
          submissions, no signing keys, and no Testnet or Mainnet token transfers occur here.
          Contract errors explicitly marked{" "}
          <span className={s.mono}>UNSUPPORTED_IN_LOCAL_ENGINE</span> are out of local preflight
          scope and can only be proven by Soroban RPC simulation or on-chain execution:
        </p>
        <div className={s.unsupportedGrid}>
          {UNSUPPORTED_IN_LOCAL_ENGINE.map((entry) => (
            <div key={entry.code} className={s.unsupportedCard}>
              <div className={`${s.unsupportedTitle} ${s.mono}`}>
                #{entry.code} {entry.name}
              </div>
              <div className={s.unsupportedReason}>{entry.reason}</div>
            </div>
          ))}
        </div>
      </section>

      <section className={s.hero}>
        <div>
          <p className={s.eyebrow}>
            Interactive 3-Tier Policy Builder &amp; Local Preflight Simulator
          </p>
          <h1 className={s.heroH1}>
            Design, stress-test, and export scoped AI treasury budgets before signing.
          </h1>
          <p className={s.heroLede}>
            Experiment with Owner pair allowlists, Manager grant ceilings, Worker invoice guards,
            reversible pair pauses, permanent revocations, clock expiries, and close refunds — then
            export a deterministic <span className={s.mono}>manifest.json</span> for offline SDK
            planning.
          </p>
        </div>
      </section>

      {/* Preset Switcher + Reset + Sandbox Clock */}
      <section className={s.controlBand} aria-label="Sandbox presets and clock controls">
        <div className={s.controlGroup}>
          <span className={s.controlLabel}>Mission Presets</span>
          <div className={s.btnRow}>
            <button
              type="button"
              aria-pressed={session.preset === "active_1_usdc"}
              className={`${s.presetBtn} ${
                session.preset === "active_1_usdc" ? s.presetBtnActive : ""
              }`}
              onClick={() => switchPreset("active_1_usdc")}
            >
              Active Mission (1.00 {props.assetSymbol})
            </button>
            <button
              type="button"
              aria-pressed={session.preset === "clean_unfunded"}
              className={`${s.presetBtn} ${
                session.preset === "clean_unfunded" ? s.presetBtnActive : ""
              }`}
              onClick={() => switchPreset("clean_unfunded")}
            >
              Clean Unfunded Vault
            </button>
            <button
              type="button"
              aria-pressed={session.preset === "expired_boundary"}
              className={`${s.presetBtn} ${
                session.preset === "expired_boundary" ? s.presetBtnActive : ""
              }`}
              onClick={() => switchPreset("expired_boundary")}
            >
              Expired Boundary Demo
            </button>
            <button
              type="button"
              className={s.resetBtn}
              onClick={() => switchPreset(session.preset)}
            >
              Reset
            </button>
          </div>
        </div>

        <div className={s.controlGroup}>
          <span className={s.controlLabel}>
            Simulated Clock:{" "}
            <strong className={s.mono}>{formatEpochUtc(state.now)}</strong> (
            {state.now >= state.missionExpiry
              ? "PAST MISSION EXPIRY (#5)"
              : formatDeltaDuration(state.missionExpiry - state.now)}
            )
          </span>
          <div className={s.btnRow}>
            <button
              type="button"
              className={s.actionBtnSecondary}
              onClick={() => advanceClock("+15 min", state.now + 900n)}
            >
              +15 min
            </button>
            <button
              type="button"
              className={s.actionBtnSecondary}
              onClick={() => advanceClock("+1 hour", state.now + 3600n)}
            >
              +1 hour
            </button>
            <button
              type="button"
              className={s.actionBtnSecondary}
              onClick={() => advanceClock("+7 days", state.now + 604_800n)}
            >
              +7 days
            </button>
            <button
              type="button"
              className={s.actionBtnAmber}
              onClick={() =>
                advanceClock("Jump Past Mission Expiry", state.missionExpiry + 1n)
              }
            >
              Jump Past Mission Expiry
            </button>
          </div>
        </div>
      </section>

      {/* Live Accounting & Invariant Bar */}
      <section className={s.sectionCard} aria-label="Simulated treasury state and invariant">
        <div className={s.bandHeader}>
          <div className={s.btnRow}>
            <h2 className={s.bandTitle}>1. Live Sandbox Accounting &amp; Invariant</h2>
            <span
              className={`${s.roleTag} ${
                state.status === 1
                  ? s.roleTagTeal
                  : state.status === 2
                    ? s.roleTagAmber
                    : s.roleTagMuted
              }`}
            >
              {missionLabel} ({state.status})
            </span>
          </div>
          <span className={`${s.bandMeta} ${s.mono}`}>
            {state.grantCount}/{MAX_GRANTS} lifetime grants · {state.approvedPairs.length}/
            {MAX_APPROVED_PAIRS} approved pairs · {state.paidInvoices.length} paid invoices
          </span>
        </div>

        <div className={s.kpiGrid}>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>Mission Status</div>
            <div
              className={`${s.kpiValue} ${s.mono} ${
                state.status === 1 ? s.valTeal : state.status === 2 ? s.valAmber : ""
              }`}
            >
              {missionLabel}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              exp {formatEpochUtc(state.missionExpiry)}
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>Funded</div>
            <div className={`${s.kpiValue} ${s.mono}`}>
              {formatStroopsToDecimal(state.funded)} {props.assetSymbol}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>{state.funded.toString()} stroops</div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>Spent</div>
            <div className={`${s.kpiValue} ${s.valTeal} ${s.mono}`}>
              {formatStroopsToDecimal(state.spent)} {props.assetSymbol}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>{state.spent.toString()} stroops</div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>Unlocked Reserve</div>
            <div className={`${s.kpiValue} ${s.valAmber} ${s.mono}`}>
              {formatStroopsToDecimal(state.unlocked)} {props.assetSymbol}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>{state.unlocked.toString()} stroops</div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>Active Allocated</div>
            <div className={`${s.kpiValue} ${s.valAccent} ${s.mono}`}>
              {formatStroopsToDecimal(state.activeAllocated)} {props.assetSymbol}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {state.activeAllocated.toString()} stroops
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>Refunded on Close</div>
            <div className={`${s.kpiValue} ${s.valAmber} ${s.mono}`}>
              {formatStroopsToDecimal(state.refunded)} {props.assetSymbol}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>{state.refunded.toString()} stroops</div>
          </div>
        </div>

        <div className={s.invariantBar}>
          <span className={`${s.invariantBadge} ${state.invariantOk ? "" : s.invariantFail}`}>
            {state.invariantOk
              ? "INVARIANT OK (7-DEC BIGINT)"
              : "INVARIANT MISMATCH"}
          </span>
          <span className={`${s.invariantEq} ${s.mono}`}>
            funded ({formatStroopsToDecimal(state.funded)}) == spent (
            {formatStroopsToDecimal(state.spent)}) + unlocked (
            {formatStroopsToDecimal(state.unlocked)}) + active_allocated (
            {formatStroopsToDecimal(state.activeAllocated)}) + refunded (
            {formatStroopsToDecimal(state.refunded)})
          </span>
        </div>
      </section>

      {/* 1-Click Violation & Policy Probe Deck */}
      <section className={s.sectionCard} aria-label="1-click policy and violation probes">
        <div className={s.bandHeader}>
          <h2 className={s.bandTitle}>2. 1-Click Policy &amp; Boundary Probes</h2>
          <span className={s.bandMeta}>
            Contrast valid execution, Soroban contract rules (#4–#21), and Local Planner Guards (LOCAL_*)
          </span>
        </div>

        <div className={s.probeGrid}>
          <button
            type="button"
            className={`${s.probeBtn} ${s.probeBtnOk}`}
            onClick={probeValidPayment}
          >
            <span className={s.probeTitle}>Valid Payment (0.12 {props.assetSymbol})</span>
            <span className={s.probeSub}>
              Pays bound vendor with fresh 64-hex invoice → OK
            </span>
          </button>

          <button
            type="button"
            className={`${s.probeBtn} ${s.probeBtnContract}`}
            onClick={probeWrongVendor}
          >
            <span className={s.probeTitle}>Wrong Vendor (#13 InvalidVendor)</span>
            <span className={s.probeSub}>
              Worker pays un-bound vendor → Contract Rule #13
            </span>
          </button>

          <button
            type="button"
            className={`${s.probeBtn} ${s.probeBtnContract}`}
            onClick={probeExceedsMaxPerTx}
          >
            <span className={s.probeTitle}>Exceeds Max/Tx (#14 ExceedsMaxPerPayment)</span>
            <span className={s.probeSub}>
              Attempts max_per_payment + 0.01 → Contract Rule #14
            </span>
          </button>

          <button
            type="button"
            className={`${s.probeBtn} ${s.probeBtnContract}`}
            onClick={probeExceedsRemainingCap}
          >
            <span className={s.probeTitle}>
              Exceeds Remaining Cap (#15 ExceedsGrantRemaining)
            </span>
            <span className={s.probeSub}>
              Pays within max/tx but above remaining cap → Contract Rule #15
            </span>
          </button>

          <button
            type="button"
            className={`${s.probeBtn} ${s.probeBtnContract}`}
            onClick={probeDuplicateInvoice}
          >
            <span className={s.probeTitle}>Duplicate Invoice ID (#16 InvoiceAlreadyPaid)</span>
            <span className={s.probeSub}>
              Replays already-paid 32-byte invoice hex → Contract Rule #16
            </span>
          </button>

          <button
            type="button"
            className={`${s.probeBtn} ${s.probeBtnContract}`}
            onClick={probeRevokedPair}
          >
            <span className={s.probeTitle}>Revoked / Unapproved Pair (#21 PairNotApproved)</span>
            <span className={s.probeSub}>
              Tests unapproved cross-pair or paused grant → Contract Rule #21
            </span>
          </button>

          <button
            type="button"
            className={`${s.probeBtn} ${s.probeBtnGuard}`}
            onClick={probeWrongActor}
          >
            <span className={s.probeTitle}>Wrong Actor (LOCAL_WRONG_ACTOR)</span>
            <span className={s.probeSub}>
              Local Planner Guard (NOT contract error) — Manager calls close()
            </span>
          </button>

          <button
            type="button"
            className={`${s.probeBtn} ${s.probeBtnContract}`}
            onClick={probePostCloseVsMissingGrant}
          >
            <span className={s.probeTitle}>
              {state.status === 1
                ? "Close & Probe Post-Close (#4 vs #9)"
                : "Post-Close Pay / Missing Grant (#4 vs #9)"}
            </span>
            <span className={s.probeSub}>
              Existing grant → #4 MissionNotActive vs missing grant → #9 GrantNotFound
            </span>
          </button>
        </div>
      </section>

      {/* Visual Interactive 3-Tier Budget Tree */}
      <section className={s.sectionCard} aria-label="Interactive 3-tier budget tree">
        <div className={s.bandHeader}>
          <h2 className={s.bandTitle}>3. Interactive 3-Tier Budget Tree</h2>
          <span className={`${s.bandMeta} ${s.mono}`}>
            Owner Allowlist → Scoped Manager Delegation → Worker Payment Execution
          </span>
        </div>

        <div className={s.treeCanvas}>
          {/* TIER 1: OWNER */}
          <div className={`${s.tierNode} ${s.tierNodeOwner}`}>
            <div className={s.nodeTop}>
              <div>
                <div className={s.nodeRole}>1. Corporate Treasury (Owner)</div>
                <div className={`${s.nodeAddr} ${s.mono}`}>
                  {shortAddr(state.owner)} · approve_pair(), revoke_pair(), fund(), revoke(), close()
                </div>
              </div>
              <div className={s.btnRow}>
                <span className={`${s.roleTag} ${s.roleTagAccent}`}>Full Treasury Custody</span>
                <span
                  className={`${s.roleTag} ${
                    state.status === 1
                      ? s.roleTagTeal
                      : state.status === 2
                        ? s.roleTagAmber
                        : s.roleTagMuted
                  }`}
                >
                  {missionLabel}
                </span>
              </div>
            </div>

            <div className={s.nodeMetrics}>
              <div>
                <small>Vault Liability (Unlocked + Active)</small>
                <b className={s.mono}>
                  {formatStroopsToDecimal(refundablePreview)} {props.assetSymbol}
                </b>
              </div>
              <div>
                <small>Unallocated Reserve</small>
                <b className={`${s.mono} ${s.valAmber}`}>
                  {formatStroopsToDecimal(state.unlocked)} {props.assetSymbol}
                </b>
              </div>
              <div>
                <small>Refunded on Close</small>
                <b className={`${s.mono} ${s.valTeal}`}>
                  {formatStroopsToDecimal(state.refunded)} {props.assetSymbol}
                </b>
              </div>
            </div>

            <div className={s.tierPanels}>
              {/* Fund & Close */}
              <div className={s.subPanel}>
                <div className={s.subPanelTitle}>
                  <span>Fund Vault &amp; Close Mission</span>
                  <span className={`${s.roleTag} ${s.roleTagAccent}`}>Owner Only</span>
                </div>

                <div className={s.field}>
                  <label className={s.fieldLabel} htmlFor="owner-signer-select">
                    Acting Signer (sourceAccount)
                  </label>
                  <select
                    id="owner-signer-select"
                    className={s.select}
                    value={ownerSigner}
                    onChange={(e) => setOwnerSigner(e.target.value)}
                  >
                    <option value={state.owner}>
                      Owner ({props.actors.owner.alias}) — Authorized
                    </option>
                    <option value={state.manager}>
                      Manager ({props.actors.manager.alias}) — LOCAL_WRONG_ACTOR
                    </option>
                    <option value={props.actors.research.address}>
                      Research Agent — LOCAL_WRONG_ACTOR
                    </option>
                    <option value={state.contractId}>
                      Vault Contract C... — LOCAL_INVALID_SOURCE_ACCOUNT
                    </option>
                  </select>
                </div>

                <div className={s.field}>
                  <label className={s.fieldLabel} htmlFor="owner-fund-amount">
                    Fund Amount ({props.assetSymbol}) ·{" "}
                    <span className={s.mono}>{fundStroopsPreview}</span>
                  </label>
                  <input
                    id="owner-fund-amount"
                    className={`${s.input} ${s.mono}`}
                    type="text"
                    value={fundAmount}
                    onChange={(e) => setFundAmount(e.target.value)}
                    placeholder="0.50"
                  />
                </div>

                <div className={s.btnRow}>
                  <button
                    type="button"
                    className={s.actionBtn}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: `Owner Fund (${fundAmount.trim()} ${props.assetSymbol})`,
                          attemptedAmountText: fundAmount.trim(),
                          op: {
                            action: "fund",
                            sourceAccount: ownerSigner,
                            amount: fundAmount.trim(),
                          },
                        },
                      ])
                    }
                  >
                    Fund {props.assetSymbol}
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() => setFundAmount("0.25")}
                  >
                    0.25
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() => setFundAmount("1.00")}
                  >
                    1.00
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnAmber}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: `Close Mission (refunds ${formatStroopsToDecimal(refundablePreview)} ${props.assetSymbol})`,
                          op: {
                            action: "close",
                            sourceAccount: ownerSigner,
                          },
                        },
                      ])
                    }
                  >
                    Close Mission (Refund {formatStroopsToDecimal(refundablePreview)}{" "}
                    {props.assetSymbol})
                  </button>
                </div>
              </div>

              {/* Allowlist Pair Manager */}
              <div className={s.subPanel}>
                <div className={s.subPanelTitle}>
                  <span>
                    Owner Allowlist ({state.approvedPairs.length}/{MAX_APPROVED_PAIRS} Pairs)
                  </span>
                  <span className={`${s.roleTag} ${s.roleTagTeal}`}>Reversible Pause</span>
                </div>

                <div className={s.pairList}>
                  {state.approvedPairs.length === 0 ? (
                    <div style={{ fontSize: "12px", color: "var(--muted)" }}>
                      No approved (agent, vendor) pairs. Approve a pair below before allocating
                      grants.
                    </div>
                  ) : (
                    state.approvedPairs.map((pair) => (
                      <div key={`${pair.agent}-${pair.vendor}`} className={s.pairRow}>
                        <span className={s.mono}>
                          {actorShortAlias(pair.agent, props.actors)} ({shortAddr(pair.agent)}) →{" "}
                          {actorShortAlias(pair.vendor, props.actors)} ({shortAddr(pair.vendor)})
                        </span>
                        <button
                          type="button"
                          className={s.actionBtnCrimson}
                          onClick={() =>
                            applyOperationsBatch([
                              {
                                label: `revoke_pair (${actorShortAlias(pair.agent, props.actors)}, ${actorShortAlias(pair.vendor, props.actors)})`,
                                op: {
                                  action: "revoke_pair",
                                  sourceAccount: ownerSigner,
                                  agent: pair.agent,
                                  vendor: pair.vendor,
                                },
                              },
                            ])
                          }
                        >
                          Revoke Pair
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <div className={s.formGrid}>
                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="pair-agent-select">
                      Agent StrKey
                    </label>
                    <select
                      id="pair-agent-select"
                      className={s.select}
                      value={pairAgentChoice}
                      onChange={(e) => setPairAgentChoice(e.target.value)}
                    >
                      <option value={props.actors.research.address}>
                        Research ({shortAddr(props.actors.research.address)})
                      </option>
                      <option value={props.actors.vision.address}>
                        Vision ({shortAddr(props.actors.vision.address)})
                      </option>
                      <option value="__custom__">Custom StrKey…</option>
                    </select>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="pair-vendor-select">
                      Vendor StrKey
                    </label>
                    <select
                      id="pair-vendor-select"
                      className={s.select}
                      value={pairVendorChoice}
                      onChange={(e) => setPairVendorChoice(e.target.value)}
                    >
                      <option value={props.actors.vendor_research.address}>
                        Vendor Research ({shortAddr(props.actors.vendor_research.address)})
                      </option>
                      <option value={props.actors.vendor_vision.address}>
                        Vendor Vision ({shortAddr(props.actors.vendor_vision.address)})
                      </option>
                      <option value="__custom__">Custom StrKey…</option>
                    </select>
                  </div>

                  {pairAgentChoice === "__custom__" && (
                    <div className={s.field}>
                      <label className={s.fieldLabel} htmlFor="pair-custom-agent">
                        Custom Agent Address
                      </label>
                      <input
                        id="pair-custom-agent"
                        className={`${s.input} ${s.mono}`}
                        value={customPairAgent}
                        onChange={(e) => setCustomPairAgent(e.target.value)}
                        placeholder="G... worker account key (C... cannot sign pay)"
                      />
                    </div>
                  )}

                  {pairVendorChoice === "__custom__" && (
                    <div className={s.field}>
                      <label className={s.fieldLabel} htmlFor="pair-custom-vendor">
                        Custom Vendor Address
                      </label>
                      <input
                        id="pair-custom-vendor"
                        className={`${s.input} ${s.mono}`}
                        value={customPairVendor}
                        onChange={(e) => setCustomPairVendor(e.target.value)}
                        placeholder="G..."
                      />
                    </div>
                  )}
                </div>

                <div className={s.btnRow}>
                  <button
                    type="button"
                    className={s.actionBtn}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: `approve_pair (${actorShortAlias(resolvedPairAgent, props.actors)}, ${actorShortAlias(resolvedPairVendor, props.actors)})`,
                          op: {
                            action: "approve_pair",
                            sourceAccount: ownerSigner,
                            agent: resolvedPairAgent,
                            vendor: resolvedPairVendor,
                          },
                        },
                      ])
                    }
                  >
                    Approve Pair
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: "approve_pair (research, vendor_research)",
                          op: {
                            action: "approve_pair",
                            sourceAccount: ownerSigner,
                            agent: props.actors.research.address,
                            vendor: props.actors.vendor_research.address,
                          },
                        },
                      ])
                    }
                  >
                    Approve Research Pair
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: "approve_pair (vision, vendor_vision)",
                          op: {
                            action: "approve_pair",
                            sourceAccount: ownerSigner,
                            agent: props.actors.vision.address,
                            vendor: props.actors.vendor_vision.address,
                          },
                        },
                      ])
                    }
                  >
                    Approve Vision Pair
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className={s.connectorV} aria-hidden="true" />

          {/* TIER 2: MANAGER */}
          <div className={`${s.tierNode} ${s.tierNodeManager}`}>
            <div className={s.nodeTop}>
              <div>
                <div className={s.nodeRole}>2. Mission Manager (Scoped Delegator)</div>
                <div className={`${s.nodeAddr} ${s.mono}`}>
                  {shortAddr(state.manager)} · grant() only to Owner-approved pairs
                </div>
              </div>
              <span className={`${s.roleTag} ${s.roleTagCrimson}`}>
                0 Withdraw · 0 Close · 0 Allowlist Authority
              </span>
            </div>

            <div className={s.nodeMetrics}>
              <div>
                <small>Active Allocated</small>
                <b className={`${s.mono} ${s.valAccent}`}>
                  {formatStroopsToDecimal(state.activeAllocated)} {props.assetSymbol}
                </b>
              </div>
              <div>
                <small>Cumulative Spent</small>
                <b className={`${s.mono} ${s.valTeal}`}>
                  {formatStroopsToDecimal(state.spent)} {props.assetSymbol}
                </b>
              </div>
              <div>
                <small>Lifetime Grants</small>
                <b className={s.mono}>
                  {state.grantCount} / {MAX_GRANTS}
                </b>
              </div>
            </div>

            <div className={s.tierPanels}>
              <div className={`${s.subPanel} ${s.subPanelFull}`}>
                <div className={s.subPanelTitle}>
                  <span>Allocate Grant (grant)</span>
                  <span className={`${s.roleTag} ${s.roleTagAmber}`}>
                    Requires Approved Pair + Unlocked Reserve
                  </span>
                </div>

                <div className={s.formGridThree}>
                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-id-input">
                      grant_id (^[A-Za-z0-9_]&#123;1,32&#125;$)
                    </label>
                    <input
                      id="grant-id-input"
                      className={`${s.input} ${s.mono}`}
                      value={newGrantId}
                      onChange={(e) => setNewGrantId(e.target.value)}
                      placeholder="analytics"
                    />
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-signer-select">
                      Acting Signer (sourceAccount)
                    </label>
                    <select
                      id="grant-signer-select"
                      className={s.select}
                      value={managerSigner}
                      onChange={(e) => setManagerSigner(e.target.value)}
                    >
                      <option value={state.manager}>
                        Manager ({props.actors.manager.alias}) — Authorized
                      </option>
                      <option value={state.owner}>
                        Owner ({props.actors.owner.alias}) — LOCAL_WRONG_ACTOR
                      </option>
                      <option value={props.actors.research.address}>
                        Research Agent — LOCAL_WRONG_ACTOR
                      </option>
                      <option value={state.contractId}>
                        Vault Contract C... — LOCAL_INVALID_SOURCE_ACCOUNT
                      </option>
                    </select>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-expiry-input">
                      Expiry (UNIX epoch sec)
                    </label>
                    <input
                      id="grant-expiry-input"
                      className={`${s.input} ${s.mono}`}
                      value={newGrantExpiryInput}
                      onChange={(e) => setNewGrantExpiryInput(e.target.value)}
                    />
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-agent-select">
                      Worker Agent
                    </label>
                    <select
                      id="grant-agent-select"
                      className={s.select}
                      value={newGrantAgentChoice}
                      onChange={(e) => setNewGrantAgentChoice(e.target.value)}
                    >
                      <option value={props.actors.research.address}>
                        Research ({shortAddr(props.actors.research.address)})
                      </option>
                      <option value={props.actors.vision.address}>
                        Vision ({shortAddr(props.actors.vision.address)})
                      </option>
                      <option value="__custom__">Custom StrKey…</option>
                    </select>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-vendor-select">
                      Vendor Recipient
                    </label>
                    <select
                      id="grant-vendor-select"
                      className={s.select}
                      value={newGrantVendorChoice}
                      onChange={(e) => setNewGrantVendorChoice(e.target.value)}
                    >
                      <option value={props.actors.vendor_research.address}>
                        Vendor Research ({shortAddr(props.actors.vendor_research.address)})
                      </option>
                      <option value={props.actors.vendor_vision.address}>
                        Vendor Vision ({shortAddr(props.actors.vendor_vision.address)})
                      </option>
                      <option value="__custom__">Custom StrKey…</option>
                    </select>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="grant-cap-input">
                      Cap / Max Per Tx ({props.assetSymbol})
                    </label>
                    <div className={s.formGrid}>
                      <input
                        id="grant-cap-input"
                        aria-label="Grant cap"
                        className={`${s.input} ${s.mono}`}
                        value={newGrantCap}
                        onChange={(e) => setNewGrantCap(e.target.value)}
                        placeholder="0.20"
                      />
                      <input
                        id="grant-max-input"
                        aria-label="Max per payment"
                        className={`${s.input} ${s.mono}`}
                        value={newGrantMaxPerTx}
                        onChange={(e) => setNewGrantMaxPerTx(e.target.value)}
                        placeholder="0.10"
                      />
                    </div>
                  </div>

                  {newGrantAgentChoice === "__custom__" && (
                    <div className={s.field}>
                      <label className={s.fieldLabel} htmlFor="grant-custom-agent">
                        Custom Agent Address
                      </label>
                      <input
                        id="grant-custom-agent"
                        className={`${s.input} ${s.mono}`}
                        value={customGrantAgent}
                        onChange={(e) => setCustomGrantAgent(e.target.value)}
                        placeholder="G... worker account key (C... cannot sign pay)"
                      />
                    </div>
                  )}

                  {newGrantVendorChoice === "__custom__" && (
                    <div className={s.field}>
                      <label className={s.fieldLabel} htmlFor="grant-custom-vendor">
                        Custom Vendor Address
                      </label>
                      <input
                        id="grant-custom-vendor"
                        className={`${s.input} ${s.mono}`}
                        value={customGrantVendor}
                        onChange={(e) => setCustomGrantVendor(e.target.value)}
                        placeholder="G..."
                      />
                    </div>
                  )}
                </div>

                <div className={s.btnRow}>
                  <button
                    type="button"
                    className={s.actionBtn}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: `Manager grant '${newGrantId.trim()}' (${newGrantCap.trim()} ${props.assetSymbol})`,
                          attemptedAmountText: newGrantCap.trim(),
                          op: {
                            action: "grant",
                            sourceAccount: managerSigner,
                            grantId: newGrantId.trim(),
                            agent: resolvedGrantAgent,
                            vendor: resolvedGrantVendor,
                            cap: newGrantCap.trim(),
                            maxPerPayment: newGrantMaxPerTx.trim(),
                            expiry: newGrantExpiryInput.trim(),
                          },
                        },
                      ])
                    }
                  >
                    Allocate Grant
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() => setNewGrantExpiryInput((state.now + 3600n).toString())}
                  >
                    Expiry: Now + 1h
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() => setNewGrantExpiryInput(state.missionExpiry.toString())}
                  >
                    Expiry: Mission End
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnSecondary}
                    onClick={() => {
                      setNewGrantId(`research_${state.grantCount + 1}`);
                      setNewGrantAgentChoice(props.actors.research.address);
                      setNewGrantVendorChoice(props.actors.vendor_research.address);
                      setNewGrantCap("0.15");
                      setNewGrantMaxPerTx("0.10");
                      setNewGrantExpiryInput(state.missionExpiry.toString());
                    }}
                  >
                    Preset: Research Top-Up
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnCrimson}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: "Manager Boundary: approve_pair() → LOCAL_WRONG_ACTOR",
                          op: {
                            action: "approve_pair",
                            sourceAccount: state.manager,
                            agent: props.actors.research.address,
                            vendor: props.actors.vendor_vision.address,
                          },
                        },
                      ])
                    }
                  >
                    Test Manager approve_pair() (LOCAL_WRONG_ACTOR)
                  </button>
                  <button
                    type="button"
                    className={s.actionBtnCrimson}
                    onClick={() =>
                      applyOperationsBatch([
                        {
                          label: "Manager Boundary: Exceeds Unlocked (#7 InsufficientUnlocked)",
                          attemptedAmountText: formatStroopsToDecimal(state.unlocked + 100_000n),
                          op: {
                            action: "grant",
                            sourceAccount: state.manager,
                            grantId: `over_unlocked_${session.nextOpSeq}`,
                            agent: props.actors.research.address,
                            vendor: props.actors.vendor_research.address,
                            cap: formatStroopsToDecimal(state.unlocked + 100_000n),
                            maxPerPayment: formatStroopsToDecimal(state.unlocked + 100_000n),
                            expiry: state.missionExpiry.toString(),
                          },
                        },
                      ])
                    }
                  >
                    Test #7 InsufficientUnlocked
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className={s.connectorV} aria-hidden="true" />
          <div className={s.branchSplit} aria-hidden="true" />

          {/* TIER 3: WORKER GRANTS */}
          {grantViews.length === 0 ? (
            <div className={s.emptyWorkers}>
              <strong>No grants allocated yet.</strong> Approve an (agent, vendor) pair and fund
              USDC in Tier 1, then allocate a grant in Tier 2 — or test{" "}
              <span className={s.mono}>#9 GrantNotFound</span> /{" "}
              <span className={s.mono}>#4 MissionNotActive</span> in the Probe Deck above.
            </div>
          ) : (
            <div className={s.workerGrid}>
              {grantViews.map((gv) => (
                <WorkerGrantCard
                  key={gv.grantId}
                  view={gv}
                  props={props}
                  contractId={state.contractId}
                  missionStatus={state.status}
                  paidInvoices={state.paidInvoices}
                  suggestedInvoice={currentInvoiceSuggestion}
                  onExecutePay={(payload) =>
                    applyOperationsBatch([
                      {
                        label: `Worker Pay '${payload.grantId}' (${payload.amount} ${props.assetSymbol})`,
                        attemptedAmountText: payload.amount,
                        op: {
                          action: "pay",
                          sourceAccount: payload.sourceAccount,
                          grantId: payload.grantId,
                          vendor: payload.vendor,
                          invoiceId: payload.invoiceId,
                          amount: payload.amount,
                        },
                      },
                    ])
                  }
                  onExecuteRevoke={(grantId, sourceAccount) =>
                    applyOperationsBatch([
                      {
                        label: `Owner Revoke Grant '${grantId}'`,
                        op: {
                          action: "revoke",
                          sourceAccount,
                          grantId,
                        },
                      },
                    ])
                  }
                />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Bottom Split: Honest Decision Log & Manifest Export */}
      <section className={s.bottomGrid} aria-label="Decision timeline and manifest export">
        {/* Decision Log */}
        <div className={s.panelCard}>
          <div className={s.panelHead}>
            <h2>4. Honest Decision Log ({session.logs.length})</h2>
            <div className={s.btnRow}>
              {(
                [
                  ["all", "All"],
                  ["ok", "OK"],
                  ["contract_rule", "Contract #N"],
                  ["local_planner", "Local Guard"],
                ] as const
              ).map(([filterKey, label]) => (
                <button
                  key={filterKey}
                  type="button"
                  aria-pressed={logFilter === filterKey}
                  className={`${s.presetBtn} ${logFilter === filterKey ? s.presetBtnActive : ""}`}
                  onClick={() => setLogFilter(filterKey)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className={s.logList} aria-live="polite">
            {filteredLogs.map((entry) => (
              <div
                key={entry.id}
                className={`${s.logEntry} ${
                  entry.outcome === "ok"
                    ? s.logEntryOk
                    : entry.outcome === "contract_rule"
                      ? s.logEntryContract
                      : entry.outcome === "local_planner"
                        ? s.logEntryGuard
                        : ""
                }`}
              >
                <div className={s.logTop}>
                  <span
                    className={`${s.roleTag} ${
                      entry.outcome === "ok"
                        ? s.roleTagTeal
                        : entry.outcome === "contract_rule"
                          ? s.roleTagCrimson
                          : entry.outcome === "local_planner"
                            ? s.roleTagAmber
                            : s.roleTagAccent
                    }`}
                  >
                    {entry.badgeText}
                  </span>
                  <span className={`${s.mono}`} style={{ fontSize: "11px", color: "var(--muted)" }}>
                    #{entry.step} · {entry.timestampUtc} · local_preflight
                  </span>
                </div>

                <div className={s.logMsg}>
                  <strong>{entry.actionLabel}:</strong> {entry.message}
                </div>

                <div className={`${s.logEffects} ${s.mono}`}>
                  {entry.affectedSummary}
                  {entry.postCloseRefundSummary ? ` · Post-Close Summary: ${entry.postCloseRefundSummary}` : ""}
                </div>

                <div className={s.logMeta}>
                  <span>Actor: {entry.actorLabel}</span>
                  <span className={s.mono}>source: {entry.sourceAccountLabel}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Manifest Export */}
        <div className={s.panelCard}>
          <div className={s.panelHead}>
            <h2>5. Manifest Export (SDK Planner)</h2>
            <span
              className={`${s.roleTag} ${
                manifestValidation.ok && replayComparison.ok && releaseGuard.ok
                  ? s.roleTagTeal
                  : s.roleTagCrimson
              }`}
            >
              {manifestValidation.ok && replayComparison.ok && releaseGuard.ok
                ? "Schema & Replay Verified (local_preflight)"
                : "Export Blocked / Divergence"}
            </span>
          </div>

          <div className={s.btnRow}>
            <button
              type="button"
              className={s.actionBtn}
              disabled={!releaseGuard.ok}
              onClick={() => void handleCopyManifest()}
            >
              Copy Manifest JSON
            </button>
            <button
              type="button"
              className={s.actionBtnSecondary}
              disabled={!releaseGuard.ok}
              onClick={handleDownloadManifest}
            >
              Download manifest.json
            </button>
          </div>

          {copyFeedback && (
            <div style={{ fontSize: "12px", color: "var(--teal)" }} role="status">
              {copyFeedback}
            </div>
          )}

          <label className={s.checkRow}>
            <input
              type="checkbox"
              checked={includeRejectedInManifest}
              onChange={(e) => setIncludeRejectedInManifest(e.target.checked)}
            />
            <span>Include valid rejected contract/actor probes (malformed & secret inputs stay excluded)</span>
          </label>

          {(sanitizedExport.excludedSecretCount > 0 || sanitizedExport.excludedMalformedCount > 0) && (
            <div style={{ fontSize: "12px", color: "var(--crimson)" }} role="status">
              Sanitized from export: {sanitizedExport.excludedSecretCount} secret-shaped ·{" "}
              {sanitizedExport.excludedMalformedCount} malformed input(s).
            </div>
          )}

          <div className={`${s.cliBox} ${s.mono}`}>
            node sdk/cli.mjs --manifest float402-sandbox-manifest.json --offline --json
          </div>
          <div style={{ fontSize: "12px", color: "var(--ink-2)" }}>
            Or via npm:{" "}
            <span className={s.mono}>
              npm run --silent sdk:plan -- --manifest float402-sandbox-manifest.json --offline --json
            </span>
          </div>

          <div
            style={{
              fontSize: "12px",
              color: replayComparison.ok ? "var(--teal)" : "var(--amber)",
            }}
          >
            Offline Replay Self-Check:{" "}
            <strong className={s.mono}>
              {replayComparison.ok
                ? `PASS (${offlineReplayCheck.summary.succeededCount}/${offlineReplayCheck.summary.totalOperations} succeeded, finalStatus: ${state.status}, invariantOk: ${String(state.invariantOk)})`
                : `FAILED (${replayComparison.mismatches[0] ?? offlineReplayCheck.message})`}
            </strong>
          </div>

          <div className={s.honestyBox}>
            <strong>External Signer Requirement:</strong> Exporting a manifest prepares unsigned
            operations only. Submitting real Stellar Testnet transactions requires external
            Owner, Manager, and Worker signing keys (<span className={s.mono}>S...</span> seeds are
            never accepted here) and explicit human approval.
          </div>

          <pre className={`${s.jsonPreview} ${s.mono}`} aria-label="Exported manifest JSON preview">
            {manifestJson}
          </pre>
        </div>
      </section>

      </main>

      <footer className={s.footer}>
        <div>
          <strong>Browser-Safe Local Preflight Only:</strong> Uses{" "}
          <span className={s.mono}>web/src/lib/sandbox/policy-engine.mjs</span> with integer
          7-decimal <span className={s.mono}>bigint</span> stroops. Zero{" "}
          <span className={s.mono}>S...</span> secret keys, zero RPC writes, and zero on-chain
          transactions.
        </div>
        <div className={s.mono}>
          {props.assetSymbol} SAC {shortAddr(props.assetContractId)} · Testnet Passphrase Enforced
        </div>
      </footer>
    </>
  );
}
