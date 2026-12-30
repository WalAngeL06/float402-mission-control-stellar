"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatAssetAmount,
  pct,
  shareBps,
  shortAddress,
  stroopsToDecimal,
} from "@/lib/stellar/format";
import {
  deriveLivePresentationState,
  derivePartitionContextFromLivePayload,
  formatLedgerRangeLabel,
  getStaticEvidence,
  grantStatusLabel,
  resolveMissionPayload,
  missionStatusLabel,
  nextStageForTabKey,
  partitionGrantRemainingStroops,
  type BadgeTone,
  type ConfirmedTxRecord,
  type LiveMissionPayload,
  type PostCloseUnsignedProbe,
  type RejectedSimulationRecord,
  type SacBalancesView,
  type StageGrantSnapshot,
  type StageNumber,
  type StageTimelineSnapshot,
} from "@/lib/stellar/evidence";
import { AppTopbar } from "@/components/brand";
import CfoMissionReceipt from "@/components/cfo-mission-receipt";
import s from "@/app/mission.module.css";

type MissionControlProps = {
  project: string;
  hackathon: string;
  contractId: string;
  wasmHash: string;
  previousV1ContractId: string;
  explorerBase: string;
  assetSymbol: string;
  assetContractId: string;
  actors: Record<
    "owner" | "manager" | "research" | "vision" | "vendor_research" | "vendor_vision",
    { alias: string; address: string; role: string }
  >;
  stages: StageTimelineSnapshot[];
  confirmedTxs: ConfirmedTxRecord[];
  rejectedSimulations: RejectedSimulationRecord[];
  postCloseUnsignedProbes?: PostCloseUnsignedProbe[];
  historicalTransferDeltasStroops: SacBalancesView;
  historicalTransferTotalStroops: string;
  initialLive: LiveMissionPayload;
};

function signedDeltaLabel(stroopsStr: string, symbol: string): string {
  const val = BigInt(stroopsStr);
  if (val > 0n) return `+${stroopsToDecimal(val)} ${symbol}`;
  if (val < 0n) return `${stroopsToDecimal(val)} ${symbol}`;
  return `0.00 ${symbol}`;
}

function formatCacheAge(ageMs: number): string {
  if (ageMs < 1_000) return `${ageMs}ms`;
  return `${(ageMs / 1_000).toFixed(1)}s`;
}

function roleTagClassForTone(tone: BadgeTone): string {
  if (tone === "teal") return s.roleTagTeal;
  if (tone === "crimson") return s.roleTagCrimson;
  return s.roleTagAmber;
}

function WorkerCard({
  grant,
  assetSymbol,
  agentAddress,
  vendorAddress,
  explorerBase,
  stage,
}: {
  grant: StageGrantSnapshot;
  assetSymbol: string;
  agentAddress: string;
  vendorAddress: string;
  explorerBase: string;
  stage: number;
}) {
  const spentPct = Number(shareBps(grant.spent, grant.cap)) / 100;
  const isBlocked = grant.tone === "blocked";
  const isPausedPair = !grant.pairApproved && grant.remaining > 0n;

  return (
    <div className={`${s.workerCard} ${isBlocked ? s.workerCardBlocked : ""}`}>
      <div className={`${s.virtualStrip} ${isBlocked ? s.virtualStripBlocked : ""}`}>
        <div className={s.virtualChipRow}>
          <span className={s.virtualChip} aria-hidden="true" />
          <div>
            <div className={s.virtualTitle}>
              {grant.grantId === "research" ? "Research Agent" : "Vision Agent"}
            </div>
            <div className={`${s.virtualAddr} ${s.mono}`}>
              <a
                href={`${explorerBase}/account/${agentAddress}`}
                target="_blank"
                rel="noreferrer"
              >
                {shortAddress(agentAddress)}
              </a>{" "}
              · {grant.agentAlias}
            </div>
          </div>
        </div>
        <span
          className={`${s.roleTag} ${
            grant.tone === "blocked"
              ? s.roleTagCrimson
              : isPausedPair
                ? s.roleTagAmber
                : grant.tone === "closed"
                  ? s.roleTagMuted
                  : s.roleTagTeal
          }`}
        >
          {isPausedPair ? "PAUSED (pair revoked)" : grant.statusLabel}
        </span>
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
              {formatAssetAmount(grant.spent, assetSymbol)}
            </strong>{" "}
            / {formatAssetAmount(grant.cap, assetSymbol)}
          </span>
          <span className={s.mono} style={{ color: "var(--muted)" }}>
            {pct(shareBps(grant.spent, grant.cap))}
          </span>
        </div>
        <div className={s.progressTrack}>
          <div
            className={`${s.progressFill} ${isBlocked ? s.progressFillBlocked : ""}`}
            style={{ width: `${Math.min(100, Math.max(4, spentPct))}%` }}
          />
        </div>
      </div>

      <div className={s.nodeMetrics}>
        <div>
          <small>Grant Cap</small>
          <b className={s.mono}>{stroopsToDecimal(grant.cap)} {assetSymbol}</b>
        </div>
        <div>
          <small>Max / Payment</small>
          <b className={s.mono}>{stroopsToDecimal(grant.maxPerTx)} {assetSymbol}</b>
        </div>
        <div>
          <small>{isPausedPair ? "Paused-Reserved (Not Spendable)" : "Remaining"}</small>
          <b
            className={s.mono}
            style={{
              color: isPausedPair
                ? "var(--amber)"
                : grant.remaining > 0n
                  ? "var(--teal)"
                  : "var(--muted)",
            }}
          >
            {stroopsToDecimal(grant.remaining)} {assetSymbol}
          </b>
        </div>
      </div>

      <div className={s.vendorBox}>
        <div>
          <div style={{ fontSize: "11px", color: isPausedPair ? "var(--amber)" : "var(--muted)" }}>
            {grant.pairApproved
              ? "Owner-Approved Pair (Whitelisted)"
              : "PAUSED (pair revoked) — reserved, not spendable"}
          </div>
          <div style={{ fontWeight: 700 }}>{grant.vendorName}</div>
        </div>
        <a
          className={`${s.mono} ${s.txLink}`}
          href={`${explorerBase}/account/${vendorAddress}`}
          target="_blank"
          rel="noreferrer"
          style={{ fontSize: "11px" }}
        >
          {shortAddress(vendorAddress)} ↗
        </a>
      </div>

      {isBlocked && stage === 3 && (
        <div className={s.blockedBox}>
          <strong>Contract Simulation Rejections (3A, 3B):</strong>
          <br />• Attempted <span className={s.mono}>0.25 USDC</span> with{" "}
          <span className={s.mono}>0.20 USDC</span> remaining →{" "}
          <span className={s.mono}>Error(Contract, #15)</span>
          <br />• Attempted paying unapproved Research Vendor →{" "}
          <span className={s.mono}>Error(Contract, #13)</span>
        </div>
      )}
    </div>
  );
}

export default function MissionControl({
  contractId,
  wasmHash,
  previousV1ContractId,
  explorerBase,
  assetSymbol,
  assetContractId,
  actors,
  stages,
  confirmedTxs,
  rejectedSimulations,
  postCloseUnsignedProbes = [],
  historicalTransferDeltasStroops,
  historicalTransferTotalStroops,
  initialLive,
}: MissionControlProps) {
  const [activeStageNum, setActiveStageNum] = useState<StageNumber>(5);
  const staticEvidence = useMemo(() => getStaticEvidence(), []);
  const pinned = staticEvidence.initialSnapshot;
  const [live, setLive] = useState<LiveMissionPayload>(() => resolveMissionPayload(initialLive, pinned));
  const [loadingRpc, setLoadingRpc] = useState(true);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);


  const refreshFromRpc = useCallback(async () => {
    setLoadingRpc(true);
    try {
      const res = await fetch("/api/mission/live", { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from /api/mission/live`);
      }
      const rawData: unknown = await res.json();
      setLive(resolveMissionPayload(rawData, pinned));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      setLive({
        ...pinned,
        ok: false,
        transportOk: false,
        verified: false,
        dataState: "snapshot-fallback",
        verificationErrors: [],
        source: "verified-snapshot",
        cached: false,
        cacheAgeMs: 0,
        upstreamCallsThisRequest: 0,
        error: `Could not load verified RPC response (${msg}). Displaying static snapshot fallback (RPC unreachable).`,
      });
    } finally {
      setLoadingRpc(false);
    }
  }, [pinned]);

  useEffect(() => {
    void refreshFromRpc();
  }, [refreshFromRpc]);

  const stage = stages.find((st) => st.stage === activeStageNum) ?? stages[4];
  const cs = live.contractStatus;
  const liveMissionState = cs ? missionStatusLabel(cs.status) : "UNVERIFIED";

  const presentation = deriveLivePresentationState(live);
  const {
    isSnapshotFallback,
    isVerificationFailed,
    isCachedVerified,
    isLiveVerified,
    stateBadgeTone,
    stateBadgeLabel,
    wasmBadgeTone,
    wasmBadgeLabel,
    invariantBadgeTone,
    invariantBadgeLabel,
  } = presentation;

  const ledgerDisplay = formatLedgerRangeLabel(
    live.ledgerRange,
    live.atomicLedgerRead,
    live.latestLedger,
  );

  const grantPartition = live.grants
    ? partitionGrantRemainingStroops(live.grants, derivePartitionContextFromLivePayload(live))
    : null;

  const statePillClass = roleTagClassForTone(stateBadgeTone);
  const wasmPillClass = roleTagClassForTone(wasmBadgeTone);

  const dotClass = isLiveVerified || isCachedVerified
    ? s.netDot
    : isVerificationFailed
      ? `${s.netDot} ${s.netDotDanger}`
      : `${s.netDot} ${s.netDotWarn}`;

  return (
    <>
      <AppTopbar
        active="panel"
        rightSlot={
          <>
            <span className={s.netPill}>
              <span className={dotClass} />
              STELLAR TESTNET · Protocol {live.protocolVersion || "?"} · Ledger{" "}
              <strong className={s.mono}>{ledgerDisplay}</strong>
            </span>
            <a
              className={`${s.contractChip} ${s.mono}`}
              href={`${explorerBase}/contract/${contractId}`}
              target="_blank"
              rel="noreferrer"
            >
              Vault v2 {shortAddress(contractId)} ↗
            </a>
            <a
              className={`${s.netPill} ${s.mono}`}
              href={`${explorerBase}/contract/${assetContractId}`}
              target="_blank"
              rel="noreferrer"
            >
              {assetSymbol} SAC · 7 dec
            </a>
          </>
        }
      />

      <main className={s.shell}>
      <section className={s.hero}>
        <div className={s.heroCopy}>
          <p className={s.eyebrow}>
            Stellar Hacks: Full Orbit 2026 · Owner-Whitelisted AI Treasury
          </p>
          <h1 className={s.heroH1}>
            Scoped spending authority for autonomous AI teams — enforced on Soroban.
          </h1>
          <p className={s.heroLede}>
            Corporate funds stay inside <span className={s.mono}>MissionVault</span>. The
            Owner curates an on-chain <span className={s.mono}>(worker, vendor)</span>{" "}
            allowlist; the Manager allocates capped grants only to approved pairs without
            withdrawal rights; workers sign directly with isolated Testnet keys.
          </p>
        </div>

        <div className={s.rpcBox}>
          <button
            type="button"
            className={s.rpcBtn}
            onClick={() => void refreshFromRpc()}
            disabled={loadingRpc}
          >
            {loadingRpc ? "Querying Soroban RPC…" : "Refresh Live Soroban RPC"}
          </button>
          <div className={`${s.rpcMeta} ${s.mono}`}>
            Read-Only RPC ·{" "}
            {isLiveVerified
              ? `LIVE VERIFIED · ${live.observedAtUtc} · ${live.upstreamCallsThisRequest} calls`
              : isCachedVerified
                ? `CACHED VERIFIED (TTL) · ${live.observedAtUtc} · age ${formatCacheAge(live.cacheAgeMs)}`
                : isVerificationFailed
                  ? `VERIFICATION FAILED · ${live.observedAtUtc}`
                  : `CACHED SNAPSHOT · ${live.observedAtUtc}`}
          </div>
        </div>
      </section>

      {isVerificationFailed && (
        <div className={s.dangerBanner} role="alert">
          <strong>VERIFICATION FAILED (Live RPC Data Rejected — Fail-Closed):</strong>{" "}
          {typeof live.error === "string" && live.error.length > 0
            ? live.error
            : "On-chain verification failed."}
          {live.verificationErrors.length > 0 && (
            <ul>
              {live.verificationErrors.map((errMsg, idx) => (
                <li key={`${idx}-${errMsg}`} className={s.mono}>
                  {errMsg}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {isSnapshotFallback && (
        <div className={s.warnBanner} role="status">
          <strong>Snapshot Fallback Notice (Static Snapshot — RPC Unreachable):</strong>{" "}
          {typeof live.error === "string" && live.error.length > 0
            ? live.error
            : loadingRpc
              ? "Initial server render shows the static recorded snapshot while querying Stellar Testnet RPC…"
              : "Displaying static fallback snapshot while Testnet RPC is unreachable."}
        </div>
      )}

      {/* SECTION 1: RPC VERIFICATION */}
      <section className={s.provenanceBand} aria-label="RPC Verification">
        <div className={s.bandHeader}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <h2 className={s.bandTitle}>1. RPC Verification Status</h2>
            <span className={`${s.roleTag} ${statePillClass}`}>
              {stateBadgeLabel}
            </span>
            <span className={`${s.roleTag} ${wasmPillClass}`}>
              {wasmBadgeLabel}
            </span>
          </div>
          <span className={`${s.bandMeta} ${s.mono}`}>
            Ledger {ledgerDisplay} · Zero signers · Per-instance TTL cache
          </span>
        </div>

        <div className={s.kpiGrid}>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>On-Chain Funded</div>
            <div className={`${s.kpiValue} ${cs ? "" : s.kpiValueCrimson} ${s.mono}`}>
              {cs ? `${stroopsToDecimal(BigInt(cs.funded))} ${assetSymbol}` : "INVALID"}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {cs ? `${cs.funded} stroops` : "Failed strict validation"}
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>Verified Spent</div>
            <div className={`${s.kpiValue} ${cs ? s.kpiValueTeal : s.kpiValueCrimson} ${s.mono}`}>
              {cs ? `${stroopsToDecimal(BigInt(cs.spent))} ${assetSymbol}` : "INVALID"}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {cs ? `${cs.spent} stroops` : "Failed strict validation"}
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>Returned to Owner</div>
            <div className={`${s.kpiValue} ${cs ? s.kpiValueAmber : s.kpiValueCrimson} ${s.mono}`}>
              {cs ? `${stroopsToDecimal(BigInt(cs.refunded))} ${assetSymbol}` : "INVALID"}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {cs ? `${cs.refunded} stroops` : "Failed strict validation"}
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{isLiveVerified ? "Live Vault Balance" : "Vault Balance"}</div>
            <div className={`${s.kpiValue} ${cs ? "" : s.kpiValueCrimson} ${s.mono}`}>
              {cs ? `${stroopsToDecimal(BigInt(cs.actual_token_balance))} ${assetSymbol}` : "INVALID"}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {cs
                ? `Untracked surplus: ${stroopsToDecimal(BigInt(cs.untracked_surplus))}`
                : "Failed strict validation"}
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>Contract Status</div>
            <div className={`${s.kpiValue} ${cs ? "" : s.kpiValueCrimson} ${s.mono}`}>
              {liveMissionState}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {cs && live.approvedPairs
                ? `${cs.grant_count} grants · ${live.approvedPairs.length} approved pairs`
                : "Unverified contract state"}
            </div>
          </div>
        </div>

        <div className={s.invariantBar}>
          <span
            className={`${s.invariantBadge} ${
              invariantBadgeTone === "amber"
                ? s.invariantWarn
                : invariantBadgeTone === "crimson"
                  ? s.invariantFail
                  : ""
            }`}
          >
            {invariantBadgeLabel}
          </span>
          <span className={`${s.invariantEq} ${s.mono}`}>
            {cs
              ? `funded (${stroopsToDecimal(BigInt(cs.funded))}) == spent (${stroopsToDecimal(
                  BigInt(cs.spent),
                )}) + unlocked (${stroopsToDecimal(BigInt(cs.unlocked))}) + active (${stroopsToDecimal(
                  BigInt(cs.active_allocated),
                )}) + refunded (${stroopsToDecimal(BigInt(cs.refunded))})`
              : "Malformed contractStatus rejected (fail-closed)"}
          </span>
        </div>

        <div className={s.whitelistBar}>
          <div>
            <strong>
              On-Chain Owner Whitelist (<span className={s.mono}>list_approved_pairs()</span>):
            </strong>{" "}
            <span className={s.mono} style={{ color: "var(--muted)", fontSize: "11px" }}>
              WASM {live.onChainWasmHash ? `${live.onChainWasmHash.slice(0, 14)}…` : "unavailable"}
            </span>
          </div>
          <div className={s.pairPills}>
            {live.approvedPairs ? (
              live.approvedPairs.map((pair) => (
                <span key={`${pair.agent}-${pair.vendor}`} className={`${s.pairPill} ${s.mono}`}>
                  {shortAddress(pair.agent)} → {shortAddress(pair.vendor)}
                </span>
              ))
            ) : (
              <span className={`${s.roleTag} ${s.roleTagCrimson}`}>
                approvedPairs invalid / unverified
              </span>
            )}
          </div>
        </div>

        {grantPartition && grantPartition.pausedReserved > 0n && (
          <div className={s.warnBanner} style={{ marginTop: "12px", marginBottom: 0 }}>
            <strong>Paused Grant Budget Detected (Pair Revoked):</strong> Spendable active budget is{" "}
            <span className={s.mono}>{stroopsToDecimal(grantPartition.spendable)} {assetSymbol}</span>{" "}
            · Paused-reserved (not spendable):{" "}
            <span className={s.mono}>
              {stroopsToDecimal(grantPartition.pausedReserved)} {assetSymbol}
            </span>{" "}
            ({grantPartition.pausedGrantIds.join(", ")})
          </div>
        )}

        {grantPartition &&
          (grantPartition.expiredReserved > 0n ||
            grantPartition.closedReclaimed > 0n ||
            grantPartition.unknownTimeReserved > 0n ||
            grantPartition.revokedRemaining > 0n) && (
            <div className={s.warnBanner} style={{ marginTop: "12px", marginBottom: 0 }}>
              <strong>Non-Spendable Grant Balances:</strong> Spendable active budget is{" "}
              <span className={s.mono}>{stroopsToDecimal(grantPartition.spendable)} {assetSymbol}</span>{" "}
              · Expired:{" "}
              <span className={s.mono}>{stroopsToDecimal(grantPartition.expiredReserved)} {assetSymbol}</span>{" "}
              · Closed reclaimed:{" "}
              <span className={s.mono}>{stroopsToDecimal(grantPartition.closedReclaimed)} {assetSymbol}</span>{" "}
              · Unknown time:{" "}
              <span className={s.mono}>{stroopsToDecimal(grantPartition.unknownTimeReserved)} {assetSymbol}</span>{" "}
              · Revoked:{" "}
              <span className={s.mono}>{stroopsToDecimal(grantPartition.revokedRemaining)} {assetSymbol}</span>
            </div>
          )}

        <div
          className={s.balancesGrid}
          aria-label={isLiveVerified ? "Live Testnet SAC balances" : "Testnet SAC balances"}
        >
          {live.sacBalancesStroops && live.sacBalanceDeltasStroops ? (
            <>
              <div className={s.balanceCard}>
                <div className={s.kpiLabel}>Vault v2 SAC Balance</div>
                <div className={s.mono} style={{ fontSize: "18px", fontWeight: 700, marginTop: "6px" }}>
                  {stroopsToDecimal(BigInt(live.sacBalancesStroops.vault))} {assetSymbol}
                </div>
                <div className={`${s.kpiSub} ${s.mono}`}>
                  Historical net: {signedDeltaLabel(historicalTransferDeltasStroops.vault, assetSymbol)}
                </div>
              </div>
              <div className={s.balanceCard}>
                <div className={s.kpiLabel}>Research Vendor SAC Balance</div>
                <div
                  className={s.mono}
                  style={{ fontSize: "18px", fontWeight: 700, marginTop: "6px", color: "var(--teal)" }}
                >
                  {stroopsToDecimal(BigInt(live.sacBalancesStroops.vendor_research))} {assetSymbol}
                </div>
                <div className={`${s.kpiSub} ${s.mono}`}>
                  Historical net: {signedDeltaLabel(historicalTransferDeltasStroops.vendor_research, assetSymbol)}
                </div>
              </div>
              <div className={s.balanceCard}>
                <div className={s.kpiLabel}>Vision Vendor SAC Balance</div>
                <div
                  className={s.mono}
                  style={{ fontSize: "18px", fontWeight: 700, marginTop: "6px", color: "var(--teal)" }}
                >
                  {stroopsToDecimal(BigInt(live.sacBalancesStroops.vendor_vision))} {assetSymbol}
                </div>
                <div className={`${s.kpiSub} ${s.mono}`}>
                  Historical net: {signedDeltaLabel(historicalTransferDeltasStroops.vendor_vision, assetSymbol)}
                </div>
              </div>
              <div className={s.balanceCard}>
                <div className={s.kpiLabel}>Owner Treasury SAC Balance</div>
                <div className={s.mono} style={{ fontSize: "18px", fontWeight: 700, marginTop: "6px" }}>
                  {stroopsToDecimal(BigInt(live.sacBalancesStroops.owner))} {assetSymbol}
                </div>
                <div className={`${s.kpiSub} ${s.mono}`}>
                  Historical net: {signedDeltaLabel(historicalTransferDeltasStroops.owner, assetSymbol)} · Total moved:{" "}
                  {stroopsToDecimal(BigInt(historicalTransferTotalStroops))} {assetSymbol}
                </div>
              </div>
            </>
          ) : (
            <div className={s.dangerBanner} style={{ gridColumn: "1 / -1", marginBottom: 0 }}>
              Malformed SAC balance response rejected (fail-closed; never defaulted to zero).
            </div>
          )}
        </div>
      </section>

      {/* SECTION 2: RECORDED TESTNET RUN (5-STAGE WALKTHROUGH) */}
      <section id="tree" className={s.treeSection} aria-label="Recorded Testnet Run">
        <div className={s.bandHeader}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <h2 className={s.bandTitle}>2. Recorded Testnet Run (5-Stage Walkthrough)</h2>
            <span className={`${s.roleTag} ${s.roleTagMuted}`}>
              Recorded Evidence · Ledgers 6494323–6494335
            </span>
          </div>
          <span className={`${s.bandMeta} ${s.mono}`}>
            11 Confirmed Txs · 5 Simulation/Auth Rejections
          </span>
        </div>

        <div className={s.stageHeader}>
          <h3 className={s.stageTitle}>
            Stage {stage.stage}: {stage.title}
          </h3>
          <div className={s.stagePills} role="tablist" aria-label="Mission execution stages">
            {stages.map((st) => {
              const isSelected = st.stage === activeStageNum;
              const isDanger = st.stage === 3;
              const cls = isSelected
                ? isDanger
                  ? `${s.stagePill} ${s.stagePillDangerActive}`
                  : `${s.stagePill} ${s.stagePillActive}`
                : isDanger
                  ? `${s.stagePill} ${s.stagePillDanger}`
                  : s.stagePill;
              return (
                <button
                  key={st.stage}
                  ref={(el) => {
                    tabRefs.current[st.stage - 1] = el;
                  }}
                  id={`stage-tab-${st.stage}`}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  aria-controls="stage-tabpanel"
                  tabIndex={isSelected ? 0 : -1}
                  className={cls}
                  onClick={() => setActiveStageNum(st.stage)}
                  onKeyDown={(e) => {
                    const next = nextStageForTabKey(st.stage, e.key);
                    if (next !== null) {
                      e.preventDefault();
                      setActiveStageNum(next);
                      tabRefs.current[next - 1]?.focus();
                    }
                  }}
                >
                  {st.stage}. {st.title}
                </button>
              );
            })}
          </div>
        </div>

        <div
          id="stage-tabpanel"
          role="tabpanel"
          aria-labelledby={`stage-tab-${stage.stage}`}
          tabIndex={0}
        >
          <div className={s.narrativeCard}>
            <div className={s.narrativeText}>{stage.narrative}</div>
            <span className={s.narrativeBadge}>{stage.highlightAction}</span>
          </div>

          <div className={s.treeCanvas}>
            {/* Tier 1: Owner */}
            <div className={`${s.tierNode} ${s.tierNodeOwner}`}>
              <div className={s.nodeTop}>
                <div>
                  <div className={s.nodeRole}>1. Corporate Treasury (Owner)</div>
                  <div className={`${s.nodeAddr} ${s.mono}`}>
                    <a
                      href={`${explorerBase}/account/${actors.owner.address}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {shortAddress(actors.owner.address)}
                    </a>{" "}
                    · approve_pair(), revoke_pair(), fund(), revoke(), close()
                  </div>
                </div>
                <span className={`${s.roleTag} ${s.roleTagTeal}`}>
                  {stage.missionStatusLabel}
                </span>
              </div>
              <div className={s.nodeMetrics}>
                <div>
                  <small>MissionVault Balance</small>
                  <b className={s.mono}>{formatAssetAmount(stage.vaultBalance, assetSymbol)}</b>
                </div>
                <div>
                  <small>Unallocated Reserve</small>
                  <b className={s.mono} style={{ color: "var(--amber)" }}>
                    {formatAssetAmount(stage.unlocked, assetSymbol)}
                  </b>
                </div>
                <div>
                  <small>Reclaimed on Close</small>
                  <b className={s.mono} style={{ color: "var(--teal)" }}>
                    {formatAssetAmount(stage.refunded, assetSymbol)}
                  </b>
                </div>
              </div>
            </div>

            <div className={s.connectorV} />

            {/* Tier 2: Manager */}
            <div className={`${s.tierNode} ${s.tierNodeManager}`}>
              <div className={s.nodeTop}>
                <div>
                  <div className={s.nodeRole}>2. Mission Manager (Scoped Delegator)</div>
                  <div className={`${s.nodeAddr} ${s.mono}`}>
                    <a
                      href={`${explorerBase}/account/${actors.manager.address}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {shortAddress(actors.manager.address)}
                    </a>{" "}
                    · grant() only to Owner-approved pairs
                  </div>
                </div>
                <span className={`${s.roleTag} ${s.roleTagCrimson}`}>
                  0 Withdraw · 0 Whitelist Control
                </span>
              </div>
              <div className={s.nodeMetrics}>
                <div>
                  <small>Active Allocated</small>
                  <b className={s.mono}>{formatAssetAmount(stage.activeAllocated, assetSymbol)}</b>
                </div>
                <div>
                  <small>Cumulative Spent</small>
                  <b className={s.mono}>{formatAssetAmount(stage.spent, assetSymbol)}</b>
                </div>
                <div>
                  <small>Sybil / Cross-Pair / Close</small>
                  <b style={{ color: "var(--crimson)" }}>Rejected (Sim &amp; Auth)</b>
                </div>
              </div>
              {stage.stage === 3 && (
                <div className={s.blockedBox} style={{ marginTop: "12px" }}>
                  <strong>Manager Boundary Probes Rejected (Stages 3C, 3D, 3E):</strong>
                  <br />• <span className={s.mono}>close()</span> →{" "}
                  <strong>Authorization Rejection — Missing Owner Signature</strong>
                  <br />• <span className={s.mono}>grant(sybil, research, vendor_vision)</span> →{" "}
                  <strong>Contract Simulation Rejection</strong> (
                  <span className={s.mono}>Error(Contract, #21) PairNotApproved</span>)
                  <br />• <span className={s.mono}>approve_pair(...)</span> →{" "}
                  <strong>Authorization Rejection — Missing Owner Signature</strong>
                </div>
              )}
            </div>

            <div className={s.connectorV} />
            <div className={s.branchSplit} aria-hidden="true" />

            {/* Tier 3: Workers */}
            <div className={s.workerGrid}>
              <WorkerCard
                grant={stage.research}
                assetSymbol={assetSymbol}
                agentAddress={actors.research.address}
                vendorAddress={actors.vendor_research.address}
                explorerBase={explorerBase}
                stage={stage.stage}
              />
              <WorkerCard
                grant={stage.vision}
                assetSymbol={assetSymbol}
                agentAddress={actors.vision.address}
                vendorAddress={actors.vendor_vision.address}
                explorerBase={explorerBase}
                stage={stage.stage}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Split Evidence Tables */}
      <section className={s.evidenceGrid}>
        <div id="ledger" className={s.panelCard}>
          <div className={s.panelHead}>
            <h2>Recorded Testnet Transactions ({confirmedTxs.length})</h2>
            <span className={`${s.roleTag} ${s.roleTagTeal}`}>
              All Confirmed · RPC Checked
            </span>
          </div>
          <div className={s.txTableWrap}>
            <table className={s.txTable}>
              <thead>
                <tr>
                  <th>Stage</th>
                  <th>Action &amp; Signer</th>
                  <th>Amount</th>
                  <th>Ledger</th>
                  <th>Explorer</th>
                </tr>
              </thead>
              <tbody>
                {confirmedTxs.map((tx) => (
                  <tr key={tx.txHash}>
                    <td className={s.mono}>S{tx.stage}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{tx.label}</div>
                      <div style={{ fontSize: "11px", color: "var(--muted)" }}>
                        Signer: <span className={s.mono}>{tx.actor}</span>
                      </div>
                    </td>
                    <td className={s.mono}>
                      {tx.amountStroops
                        ? formatAssetAmount(BigInt(tx.amountStroops), assetSymbol)
                        : "—"}
                    </td>
                    <td className={s.mono}>{tx.ledger}</td>
                    <td>
                      <a
                        className={`${s.mono} ${s.txLink}`}
                        href={`${explorerBase}/tx/${tx.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {tx.txHash.slice(0, 8)}… ↗
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div id="denials" className={s.panelCard}>
          <div className={s.panelHead}>
            <h2>Stage 3 Simulation &amp; Auth Rejections ({rejectedSimulations.length})</h2>
            <span className={`${s.roleTag} ${s.roleTagCrimson}`}>
              No Tx Hash
            </span>
          </div>
          <div className={s.rejList}>
            {rejectedSimulations.map((rej) => (
              <div key={rej.action} className={s.rejCard}>
                <div className={s.rejTitle}>{rej.label}</div>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginTop: "6px" }}>
                  <span className={s.rejStatus} style={{ marginTop: 0 }}>
                    {rej.rejectionKind === "contract_simulation"
                      ? "Contract Simulation Rejection"
                      : "Local CLI Signer Failure — Missing Owner Key"}
                  </span>
                  <span className={`${s.roleTag} ${s.roleTagMuted}`}>
                    {rej.rejectionKind === "contract_simulation"
                      ? "Rejected during simulation"
                      : "Aborted locally before submission (not a contract simulation)"}
                  </span>
                </div>
                <div style={{ marginTop: "7px", fontSize: "12px", color: "var(--text-dim)" }}>
                  Error: <strong className={s.mono}>{rej.errorCode}</strong>
                </div>
                <div className={`${s.rejRaw} ${s.mono}`}>{rej.rawError}</div>
                <div className={`${s.rejCmd} ${s.mono}`}>
                  Historical CLI Log (while mission was ACTIVE, without --send=no): {rej.historicalCommand}
                </div>
                <div className={s.rejNote}>{rej.closedContractNote}</div>
              </div>
            ))}
          </div>

          {postCloseUnsignedProbes.length > 0 && (
            <div style={{ marginTop: "16px", paddingTop: "14px", borderTop: "1px solid var(--border)" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "8px", color: "var(--accent)" }}>
                Dated Post-Close Simulation Logs (--send=no · #4 MissionNotActive · Not Live Tx Proof)
              </div>
              <div className={s.rejList}>
                {postCloseUnsignedProbes.map((probe) => (
                  <div key={probe.action} className={s.rejCard}>
                    <div className={s.rejTitle}>{probe.label}</div>
                    <div style={{ fontSize: "11px", color: "var(--text-dim)", marginTop: "4px" }}>
                      {probe.status} · <strong className={s.mono}>{probe.errorCode}</strong> · Ledger{" "}
                      <span className={s.mono}>{probe.ledger}</span> ({probe.capturedAtUtc})
                    </div>
                    <div className={`${s.rejRaw} ${s.mono}`}>{probe.rawError}</div>
                    <div className={`${s.rejCmd} ${s.mono}`}>{probe.unsignedCommand}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ marginTop: "16px", paddingTop: "14px", borderTop: "1px solid var(--border)" }}>
            <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "8px" }}>
              {isLiveVerified
                ? "Live RPC Grant State"
                : isCachedVerified
                  ? "Cached RPC Grant State"
                  : isVerificationFailed
                    ? "Unverified RPC Grant State"
                    : "Snapshot Grant State"}{" "}
              ({live.grants ? `${live.grants.length} records` : "unverified"})
            </div>
            {grantPartition && (
              <div className={`${s.grantBreakout} ${s.mono}`}>
                <span>
                  Spendable: <strong style={{ color: "var(--teal)" }}>{stroopsToDecimal(grantPartition.spendable)} {assetSymbol}</strong>
                </span>
                <span>
                  Paused-reserved:{" "}
                  <strong style={{ color: grantPartition.pausedReserved > 0n ? "var(--amber)" : "var(--muted)" }}>
                    {stroopsToDecimal(grantPartition.pausedReserved)} {assetSymbol}
                  </strong>
                </span>
              </div>
            )}
            {live.grants ? (
              live.grants.map((g) => {
                const isPausedRevokedPair = !g.pair_approved && !g.revoked;
                const remainingBig = BigInt(g.remaining);
                return (
                  <div
                    key={g.grant_id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: "8px",
                      flexWrap: "wrap",
                      fontSize: "12px",
                      padding: "6px 0",
                      color: "var(--text-dim)",
                    }}
                  >
                    <span className={s.mono}>
                      {g.grant_id} ({grantStatusLabel(g.computed_status, cs?.status ?? 2, g.revoked)} ·{" "}
                      {isPausedRevokedPair ? (
                        <strong style={{ color: "var(--amber)" }}>
                          PAUSED (pair revoked) — reserved, not spendable
                        </strong>
                      ) : g.pair_approved ? (
                        "pair: ok"
                      ) : (
                        "pair: revoked"
                      )}
                      )
                    </span>
                    <span className={s.mono}>
                      {stroopsToDecimal(BigInt(g.spent))} / {stroopsToDecimal(BigInt(g.cap))}{" "}
                      {assetSymbol}
                      {isPausedRevokedPair && remainingBig > 0n
                        ? ` · reserved ${stroopsToDecimal(remainingBig)} ${assetSymbol}`
                        : ""}
                    </span>
                  </div>
                );
              })
            ) : (
              <div className={s.dangerBanner} style={{ marginBottom: 0 }}>
                Malformed grant records rejected (fail-closed).
              </div>
            )}
          </div>
        </div>
      </section>

      <CfoMissionReceipt
        staticEvidence={staticEvidence}
        livePayload={live}
        explorerBase={explorerBase}
      />

      </main>

      <footer className={s.footer}>
        <div>
          <strong>Strictly Read-Only Dashboard:</strong> Zero private keys, zero owner signers,
          and zero fund-moving public endpoints exist in this app. Contract enforcement uses Soroban{" "}
          <span className={s.mono}>require_auth()</span> + Owner pair whitelist + SAC transfers.
        </div>
        <div className={s.mono}>
          WASM {wasmHash.slice(0, 12)}… · v1 fallback ({shortAddress(previousV1ContractId)}) at tag
          v1-trusted-manager · MIT License
        </div>
      </footer>
    </>
  );
}
