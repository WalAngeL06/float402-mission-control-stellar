"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { BRAND, AppTopbar } from "@/components/brand";
import { formatStroopsToDecimal } from "@/lib/sandbox/policy-engine.mjs";
import {
  advanceRescueStage,
  buildIsolatedTestnetRescuePlan,
  computeRescueBaselineComparison,
  computeRiskRadar,
  createInitialRescueSession,
  RESCUE_CONTRACTS,
  RESCUE_STAGE_DEFINITIONS,
  runRescueGuardrailProbe,
  runRescueToStage,
  serializeRescueReportJson,
  TOTAL_RESCUE_STAGES,
} from "@/lib/rescue/mission-rescue.mjs";
import type {
  RescueProbeId,
  RescueProbeResult,
} from "@/lib/rescue/mission-rescue";
import s from "@/app/rescue/rescue.module.css";

function usdc(stroops: bigint | string): string {
  const b = typeof stroops === "bigint" ? stroops : BigInt(stroops);
  return `${formatStroopsToDecimal(b)} USDC`;
}

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function MissionRescueConsole() {
  const [session, setSession] = useState(() => createInitialRescueSession());
  const [probeResult, setProbeResult] = useState<RescueProbeResult | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [copyFeedback, setCopyFeedback] = useState<string>("");

  const radar = useMemo(() => computeRiskRadar(session), [session]);
  const baselines = useMemo(() => computeRescueBaselineComparison(), []);
  const testnetPlan = useMemo(() => buildIsolatedTestnetRescuePlan(), []);

  function handleStageJump(stage: number) {
    setSession(runRescueToStage(stage));
    setProbeResult(null);
    setBrokenImages({});
    setCopyFeedback("");
  }

  function handleAdvance() {
    setSession((prev) => advanceRescueStage(prev));
    setProbeResult(null);
    setBrokenImages({});
    setCopyFeedback("");
  }

  function handleRunFull() {
    setSession(runRescueToStage(TOTAL_RESCUE_STAGES));
    setProbeResult(null);
    setBrokenImages({});
    setCopyFeedback("");
  }

  function handleReset() {
    setSession(createInitialRescueSession());
    setProbeResult(null);
    setBrokenImages({});
    setCopyFeedback("");
  }

  function handleProbe(probeId: RescueProbeId) {
    setProbeResult(runRescueGuardrailProbe(session, probeId));
  }

  async function handleCopyReport() {
    try {
      const json = serializeRescueReportJson(session);
      await navigator.clipboard.writeText(json);
      setCopyFeedback(`Copied Stage ${session.currentStage}/${session.totalStages} R9 Rescue JSON to clipboard.`);
    } catch {
      setCopyFeedback("Clipboard copy unavailable in this browser context; use Download Report JSON.");
    }
  }

  function handleDownloadReport() {
    const json = serializeRescueReportJson(session);
    downloadTextFile("float402-r9-rescue-report.json", json, "application/json;charset=utf-8");
  }

  function handleDownloadManifest(phase: 1 | 2) {
    const manifest =
      phase === 1 ? testnetPlan.phase1AllocationManifest : testnetPlan.phase2FailoverManifest;
    const filename =
      phase === 1
        ? "float402-r9-phase1-allocation-manifest.json"
        : "float402-r9-phase2-failover-manifest.json";
    downloadTextFile(filename, JSON.stringify(manifest, null, 2), "application/json;charset=utf-8");
  }

  const payADeliverable = session.deliverables.find((d) => d.id === "pay_a") ?? null;
  const payBDeliverable = session.deliverables.find((d) => d.id === "pay_b") ?? null;
  const payCDeliverable = session.deliverables.find((d) => d.id === "pay_c") ?? null;

  return (
    <div id="mission-rescue-root">
      <AppTopbar
        active="rescue"
        rightSlot={
          <>
            <span className={s.simPill}>
              <span className={s.dot} aria-hidden="true" />
              LOCAL MISSIONVAULT V2 SIMULATION · STAGE {session.currentStage}/{session.totalStages}
            </span>
            <Link className={s.contractChip} href="/panel#cfo-receipt">
              Historical 0.30/0.70 CFO Receipt →
            </Link>
          </>
        }
      />

      <main className={s.shell} id="main-content">
        <section className={s.simBanner} aria-label="Simulation isolation and safety notice">
          <div className={s.simBannerHead}>
            <p className={s.simBannerTitle}>
              Isolated Local Rescue Simulation — Historical 0.30 / 0.70 Testnet Proof Unchanged
            </p>
            <span className={s.simLayerPill}>NO ON-CHAIN SPEND · MAINNET NO-GO</span>
          </div>
          <p className={s.simBannerBody}>
            This console runs a deterministic <span className={s.mono}>1.00 USDC</span> treasury
            rescue sequence locally via the shared <span className={s.mono}>policy-engine.mjs</span>{" "}
            MissionVault v2 model. The closed Testnet contract (
            <span className={s.mono}>{RESCUE_CONTRACTS.HISTORICAL_V2_CONTRACT_ID.slice(0, 10)}...</span>
            ) and verified <span className={s.mono}>0.30 / 0.70</span> CFO receipt remain completely
            separate. Launching this scenario on Stellar Testnet requires deploying an isolated
            vault instance and explicit Owner approval.
          </p>
        </section>

        <section className={s.hero} aria-label="Mission Rescue overview">
          <div className={s.heroCopy}>
            <p className={s.eyebrow}>Float402 Mission Rescue &amp; Risk Radar (R9.1 · Vendor Failover)</p>
            <h1 className={s.heroTitle}>Mission Rescue &amp; Risk Radar</h1>
            <p className={s.heroSub}>
              Contain an unconfirmed delivery path via{" "}
              <strong>vendor / delivery-path failover</strong> (re-routing the same{" "}
              <span className={s.mono}>f402-research</span> worker signer to Owner-approved{" "}
              <span className={s.mono}>f402-vendor-vision</span> — does not cover worker-key
              offline loss). Owner <span className={s.mono}>approve_pair()</span> authorizes the
              pair relationship only while Manager <span className={s.mono}>grant()</span> sets
              the <span className={s.mono}>0.10 USDC</span> cap; close reclaims{" "}
              <strong>0.68 USDC</strong>.
            </p>
          </div>
          <div className={s.actionsRow}>
            <button
              type="button"
              className={`${s.btn} ${s.btnPrimary}`}
              onClick={handleAdvance}
              disabled={session.currentStage >= TOTAL_RESCUE_STAGES}
            >
              Next Stage ({Math.min(TOTAL_RESCUE_STAGES, session.currentStage + 1)}/9)
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnLime}`}
              onClick={handleRunFull}
              disabled={session.currentStage === TOTAL_RESCUE_STAGES}
            >
              Run Full 9-Stage Rescue
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnOutline}`}
              onClick={handleReset}
            >
              Reset to Stage 1
            </button>
          </div>
        </section>

        {/* STEPPER + RISK RADAR */}
        <section className={s.sectionCard} aria-labelledby="radar-heading">
          <div className={s.bandHeader}>
            <h2 id="radar-heading" className={s.bandTitle}>
              9-Stage Rescue Progression &amp; Risk Radar
            </h2>
            <span className={s.bandMeta}>
              Invariant: {radar.invariantOk ? "EXACT (funded == spent + unlocked + allocated + refunded)" : "VIOLATED"}
            </span>
          </div>

          <ol className={s.stepperList} aria-label="Mission rescue 9 stages">
            {RESCUE_STAGE_DEFINITIONS.map((def) => {
              const isCurrent = def.stage === session.currentStage;
              const isDone = def.stage < session.currentStage;
              const cls = isCurrent
                ? `${s.stepBtn} ${s.stepBtnCurrent}`
                : isDone
                  ? `${s.stepBtn} ${s.stepBtnDone}`
                  : s.stepBtn;
              return (
                <li key={def.stage}>
                  <button
                    type="button"
                    className={cls}
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => handleStageJump(def.stage)}
                  >
                    <span>Stage {def.stage}</span>
                    <span>{def.title.split("—")[0].split("(")[0].trim()}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className={s.liveStatusBanner} role="status" aria-live="polite">
            <div>
              <p className={s.liveStatusHeadline}>
                Stage {session.currentStage}/9 · {radar.headline}
              </p>
              <p className={s.liveStatusText}>{radar.detail}</p>
            </div>
            <div>
              <span className={s.badge} style={{ background: "#17435A", color: "#C9F158" }}>
                Radar: {radar.level}
              </span>
            </div>
          </div>

          <div className={s.kpiGrid} style={{ marginTop: "1rem" }}>
            <div className={s.kpiCard}>
              <div className={s.kpiLabel}>Funded Treasury</div>
              <div className={s.kpiValue} data-testid="kpi-funded">{usdc(radar.fundedStroops)}</div>
              <div className={s.kpiHint}>{radar.fundedStroops} stroops</div>
            </div>
            <div className={s.kpiCard}>
              <div className={s.kpiLabel}>Total Settled Spend</div>
              <div className={s.kpiValue} data-testid="kpi-spent">{usdc(radar.spentStroops)}</div>
              <div className={s.kpiHint} data-testid="kpi-payment-counts">
                {session.paymentStats.settledPaymentCount} settled · {session.paymentStats.attemptedPaymentCount} attempted · {radar.verifiedArtifactCount} SVG
              </div>
            </div>
            <div className={BigInt(radar.pausedReservedStroops) > 0n ? `${s.kpiCard} ${s.kpiCardWarn}` : s.kpiCard}>
              <div className={s.kpiLabel}>Paused (Blocked, Not Refunded)</div>
              <div className={s.kpiValue} data-testid="kpi-paused-reserved">{usdc(radar.pausedReservedStroops)}</div>
              <div className={s.kpiHint}>
                {BigInt(radar.pausedReservedStroops) > 0n ? "Pair revoked; awaits grant revoke()" : "None paused"}
              </div>
            </div>
            <div className={s.kpiCard}>
              <div className={s.kpiLabel}>Cumulative Eligible Active</div>
              <div className={s.kpiValue} data-testid="kpi-spendable">{usdc(radar.cumulativeEligibleStroops)}</div>
              <div className={s.kpiHint} data-testid="kpi-single-tx-ceiling">
                Single-tx max ceiling: {usdc(radar.maxSinglePaymentEligibleStroops)}
              </div>
            </div>
            <div className={s.kpiCard}>
              <div className={s.kpiLabel}>Unlocked Vault Reserve</div>
              <div className={s.kpiValue} data-testid="kpi-unlocked">{usdc(radar.unlockedStroops)}</div>
              <div className={s.kpiHint}>
                Projected reclaimable at close: {usdc(radar.projectedReclaimableStroops)}
              </div>
            </div>
            <div className={BigInt(radar.refundedStroops) > 0n ? `${s.kpiCard} ${s.kpiCardOk}` : s.kpiCard}>
              <div className={s.kpiLabel}>Actual Refunded to Owner</div>
              <div className={s.kpiValue} data-testid="kpi-refunded">{usdc(radar.refundedStroops)}</div>
              <div className={s.kpiHint}>
                {session.vault.status === 2
                  ? `${radar.refundedStroops} stroops realized via close()`
                  : `Stage 8 close pending · Projected ${usdc(radar.projectedReclaimableStroops)}`}
              </div>
            </div>
          </div>

          {session.currentStage === 9 ? (
            <div
              className={s.liveStatusBanner}
              data-testid="stage9-close-report"
              style={{ marginTop: "0.85rem", background: "#E5F5EC", color: "#0A2E40", border: "1.5px solid #1B6B4A" }}
            >
              <div>
                <p className={s.liveStatusHeadline} style={{ color: "#1B6B4A" }}>
                  Stage 9 Realized Simulated Close Report — 0.68 USDC Returned to Owner
                </p>
                <p className={s.liveStatusText} style={{ color: "#0A2E40" }}>
                  Actual close completed separately from Stage 8 Artifact #2 (whose template bytes and SHA-256 remain unchanged). Final simulated ledger: 1.00 funded = 0.32 spent + 0.68 refunded.
                </p>
              </div>
            </div>
          ) : null}
        </section>

        {/* 3-GRANT CONTAINMENT */}
        <section className={s.sectionCard} aria-labelledby="grants-heading">
          <div className={s.bandHeader}>
            <h2 id="grants-heading" className={s.bandTitle}>
              Grant Containment &amp; Backup Failover State
            </h2>
            <span className={s.bandMeta}>
              Pair allowlist &amp; per-grant caps enforced by MissionVault v2 model
            </span>
          </div>

          <div className={s.grantGrid}>
            {session.grants.map((grant) => {
              const isPaused = grant.computedStatus === 0 && !grant.pairApproved;
              const isRevoked = grant.revoked || grant.computedStatus === 1;
              const isExhausted = grant.computedStatus === 3;
              const cardCls = isPaused
                ? `${s.grantCard} ${s.grantCardPaused}`
                : isRevoked
                  ? `${s.grantCard} ${s.grantCardRevoked}`
                  : isExhausted
                    ? `${s.grantCard} ${s.grantCardExhausted}`
                    : s.grantCard;

              let statusText = "ACTIVE · SPENDABLE";
              let badgeCls = `${s.badge} ${s.badgeOk}`;
              if (session.vault.status === 2) {
                statusText = isExhausted ? "EXHAUSTED (0.00)" : isRevoked ? "REVOKED" : "CLOSED · SWEPT";
                badgeCls = `${s.badge} ${s.badgeInk}`;
              } else if (isPaused) {
                statusText = "PAUSED · BLOCKED (NOT REFUNDED)";
                badgeCls = `${s.badge} ${s.badgeWarn}`;
              } else if (isRevoked) {
                statusText = "REVOKED -> UNLOCKED";
                badgeCls = `${s.badge} ${s.badgeBrake}`;
              } else if (isExhausted) {
                statusText = "EXHAUSTED";
                badgeCls = `${s.badge} ${s.badgeOk}`;
              }

              return (
                <article key={grant.grantId} className={cardCls} data-testid={`grant-card-${grant.grantId}`}>
                  <div className={s.grantHeaderRow}>
                    <h3 className={s.grantName}>{grant.grantId}</h3>
                    <span className={badgeCls}>{statusText}</span>
                  </div>
                  <div className={s.mono} style={{ fontSize: "0.78rem" }}>
                    Agent {grant.agent.slice(0, 8)}... → Vendor {grant.vendor.slice(0, 8)}...
                  </div>
                  <div style={{ fontSize: "0.85rem" }}>
                    Cap: <strong className={s.mono}>{usdc(grant.cap)}</strong> · Spent:{" "}
                    <strong className={s.mono}>{usdc(grant.spent)}</strong> · Remaining:{" "}
                    <strong className={s.mono}>{usdc(grant.remaining)}</strong>
                  </div>
                  <div style={{ fontSize: "0.76rem", color: "var(--text-2)" }}>
                    Pair Approved: <strong>{grant.pairApproved ? "YES" : "NO (#21 blocks pay/grant)"}</strong>{" "}
                    · Max/Tx: <span className={s.mono}>{usdc(grant.maxPerPayment)}</span>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* GENUINE DELIVERABLES & DELIVERY-UNKNOWN HONESTY */}
        <section className={s.sectionCard} aria-labelledby="deliverables-heading">
          <div className={s.bandHeader}>
            <h2 id="deliverables-heading" className={s.bandTitle}>
              Deliverables &amp; Evidence-Layer Separation
            </h2>
            <span className={s.bandMeta}>
              Local Template SVGs: {radar.verifiedArtifactCount} / 2 · External Vendor Delivery / On-Chain Receipt: Separate
            </span>
          </div>
          <p style={{ marginTop: 0, fontSize: "0.82rem", color: "var(--text-2)" }}>
            Local generated template SVGs and SHA-256 digests prove template byte integrity inside
            this simulation only — separate from browser <span className={s.mono}>&lt;img&gt;</span>{" "}
            decode status, external vendor API delivery, and real Stellar Testnet receipts.
          </p>

          <div className={s.deliverablesGrid}>
            <article
              className={
                payADeliverable
                  ? `${s.deliverableCard} ${s.deliverableUnknown}`
                  : s.deliverableCard
              }
              data-testid="deliverable-pay-a"
            >
              <div className={s.grantHeaderRow}>
                <h3 className={s.grantName}>Payment A · primary_research</h3>
                <span className={payADeliverable ? `${s.badge} ${s.badgeWarn}` : s.badge}>
                  {payADeliverable ? "PAID · DELIVERY UNKNOWN" : "PENDING STAGE 2"}
                </span>
              </div>
              {payADeliverable ? (
                <>
                  <p style={{ margin: 0, fontSize: "0.84rem" }}>
                    Settled: <strong className={s.mono}>{usdc(payADeliverable.amountStroops)}</strong> ·{" "}
                    Artifact: <strong>None received</strong>
                  </p>
                  <p style={{ margin: 0, fontSize: "0.8rem", color: "#5c3500" }}>
                    {payADeliverable.truthNotice}
                  </p>
                </>
              ) : (
                <p style={{ margin: 0, fontSize: "0.84rem", color: "var(--muted)" }}>
                  Advance to Stage 2 to observe an unconfirmed upstream delivery on 0.12 USDC.
                </p>
              )}
            </article>

            {[
              { title: "Payment B · secondary_vision", record: payBDeliverable, stageLabel: "Stage 3" },
              { title: "Payment C · backup_rescue", record: payCDeliverable, stageLabel: "Stage 8" },
            ].map((slot) => {
              const art = slot.record?.artifact ?? null;
              const isBroken = art ? Boolean(brokenImages[art.artifactId]) : false;
              return (
                <article
                  key={slot.title}
                  className={
                    art && !isBroken
                      ? `${s.deliverableCard} ${s.deliverableVerified}`
                      : s.deliverableCard
                  }
                  data-testid={`deliverable-${slot.record?.id ?? slot.stageLabel}`}
                >
                  <div className={s.grantHeaderRow}>
                    <h3 className={s.grantName}>{slot.title}</h3>
                    <span className={art ? `${s.badge} ${s.badgeOk}` : s.badge}>
                      {art ? "TEMPLATE HASH VERIFIED" : `PENDING ${slot.stageLabel.toUpperCase()}`}
                    </span>
                    {art ? (
                      <span
                        className={isBroken ? `${s.badge} ${s.badgeBrake}` : `${s.badge} ${s.badgeOk}`}
                        data-testid={`preview-status-${slot.record?.id ?? slot.stageLabel}`}
                      >
                        {isBroken ? "PREVIEW DECODE FAILED" : "PREVIEW DECODED"}
                      </span>
                    ) : null}
                  </div>
                  {art && slot.record ? (
                    <>
                      <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--text-2)" }}>
                        Scope: Local template bytes/hash verified · External vendor delivery: NO · On-chain receipt: NO
                      </p>
                      <figure className={s.svgFigure}>
                        <img
                          className={s.svgFrame}
                          src={art.dataUri}
                          alt={art.title}
                          width={760}
                          height={440}
                          onError={() =>
                            setBrokenImages((prev) => ({ ...prev, [art.artifactId]: true }))
                          }
                        />
                        <figcaption style={{ fontSize: "0.76rem", color: "var(--text-2)" }}>
                          <span className={s.mono}>
                            {usdc(slot.record.amountStroops)} · {art.byteLength} B · SHA-256{" "}
                            {art.sha256Hex.slice(0, 16)}...
                          </span>
                        </figcaption>
                      </figure>
                      <div>
                        <button
                          type="button"
                          className={`${s.btn} ${s.btnOutline}`}
                          onClick={() =>
                            downloadTextFile(
                              `${art.artifactId}.svg`,
                              art.svgMarkup,
                              "image/svg+xml;charset=utf-8",
                            )
                          }
                        >
                          Download SVG ({art.artifactId})
                        </button>
                      </div>
                    </>
                  ) : (
                    <p style={{ margin: 0, fontSize: "0.84rem", color: "var(--muted)" }}>
                      Advance to {slot.stageLabel} to settle 0.10 USDC and verify this SVG artifact.
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        </section>

        {/* NON-MUTATING GUARDRAIL PROBES */}
        <section className={s.sectionCard} aria-labelledby="probes-heading">
          <div className={s.bandHeader}>
            <h2 id="probes-heading" className={s.bandTitle}>
              Non-Mutating Policy &amp; Authorization Probes (0.00 USDC Debit)
            </h2>
            <span className={s.bandMeta}>Evaluated against current stage vault state</span>
          </div>

          <div className={s.probeGrid}>
            <button
              type="button"
              className={s.probeBtn}
              onClick={() => handleProbe("duplicate_invoice_a")}
            >
              1. Probe Duplicate Invoice A (#16 at Stages 2–4; #21/#10/#4 later)
            </button>
            <button
              type="button"
              className={s.probeBtn}
              onClick={() => handleProbe("paused_primary_pay")}
            >
              2. Spend While Primary Pair Paused → Contract #21 PairNotApproved
            </button>
            <button
              type="button"
              className={s.probeBtn}
              onClick={() => handleProbe("unapproved_backup_grant")}
            >
              3. Grant Unapproved Backup Pair → Contract #21 PairNotApproved
            </button>
            <button
              type="button"
              className={s.probeBtn}
              onClick={() => handleProbe("manager_close_attempt")}
            >
              4. Manager Attempts Unauthorized close() → LOCAL_WRONG_ACTOR
            </button>
          </div>

          {probeResult ? (
            <div
              className={probeResult.preconditionUnmet ? `${s.probeBox} ${s.probeBoxWarn}` : s.probeBox}
              role="status"
              data-testid="rescue-probe-result"
            >
              <strong>{probeResult.label}:</strong>{" "}
              {probeResult.preconditionUnmet
                ? `PRECONDITION NOTICE — ${probeResult.preconditionUnmet}`
                : probeResult.contractErrorCode !== null
                  ? `BLOCKED (${probeResult.errorKind} #${probeResult.contractErrorCode} ${probeResult.contractErrorName}) · Debit ${usdc(probeResult.debitStroops)} — ${probeResult.message}`
                  : `BLOCKED (${probeResult.localErrorCode}) · Debit ${usdc(probeResult.debitStroops)} — ${probeResult.message}`}
              <div style={{ marginTop: "0.3rem", fontSize: "0.78rem" }}>
                Rule at current stage: {probeResult.expectedRuleAtCurrentStage} · ObservedAt {probeResult.observedAt}
              </div>
            </div>
          ) : null}
        </section>

        {/* AUDIT LEDGER TABLE */}
        <section className={s.sectionCard} aria-labelledby="ledger-heading">
          <div className={s.bandHeader}>
            <h2 id="ledger-heading" className={s.bandTitle}>
              Stage-by-Stage Treasury Invariant Ledger
            </h2>
            <span className={s.bandMeta}>{session.ledger.length} recorded state transitions</span>
          </div>

          <div className={s.tableWrap}>
            <table className={s.dataTable}>
              <caption>
                Every accepted and blocked transition with stroop-exact funded / spent / unlocked /
                allocated / refunded accounting
              </caption>
              <thead>
                <tr>
                  <th scope="col">Stage</th>
                  <th scope="col">Operation</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Debit</th>
                  <th scope="col">Spent</th>
                  <th scope="col">Unlocked</th>
                  <th scope="col">Allocated</th>
                  <th scope="col">Refunded</th>
                </tr>
              </thead>
              <tbody>
                {session.ledger.map((row) => (
                  <tr key={row.opId}>
                    <td className={s.mono}>{row.stage}</td>
                    <td>
                      <strong>{row.title}</strong>
                      <div style={{ fontSize: "0.75rem", color: "var(--text-2)" }}>{row.note}</div>
                    </td>
                    <td className={s.mono}>{row.actorAlias}</td>
                    <td>
                      {row.outcome === "ACCEPTED" ? (
                        <span className={`${s.badge} ${s.badgeOk}`}>ACCEPTED</span>
                      ) : (
                        <span className={`${s.badge} ${s.badgeBrake}`}>
                          BLOCKED{" "}
                          {row.contractErrorCode !== null ? `#${row.contractErrorCode}` : row.localErrorCode}
                        </span>
                      )}
                    </td>
                    <td className={s.mono}>{usdc(row.debitStroops)}</td>
                    <td className={s.mono}>{usdc(row.spentStroops)}</td>
                    <td className={s.mono}>{usdc(row.unlockedStroops)}</td>
                    <td className={s.mono}>{usdc(row.activeAllocatedStroops)}</td>
                    <td className={s.mono}>{usdc(row.refundedStroops)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* HONEST BASELINE COMPARISON */}
        <section className={s.sectionCard} aria-labelledby="baselines-heading">
          <div className={s.bandHeader}>
            <h2 id="baselines-heading" className={s.bandTitle}>
              Honest Baseline Comparison
            </h2>
            <span className={s.bandMeta}>Zero inflated savings claim</span>
          </div>
          <p style={{ marginTop: 0, fontSize: "0.86rem", color: "var(--text-2)" }}>
            {baselines.comparisonNote}
          </p>

          <div className={s.tableWrap}>
            <table className={s.dataTable}>
              <caption>
                MissionVault v2 vs strong idempotent app baseline vs clearly labeled hypothetical
                naive retry counterfactual
              </caption>
              <thead>
                <tr>
                  <th scope="col">Model</th>
                  <th scope="col">Funded</th>
                  <th scope="col">Spent</th>
                  <th scope="col">Refunded</th>
                  <th scope="col">Spend Delta vs Vault</th>
                  <th scope="col">Containment &amp; Classification</th>
                </tr>
              </thead>
              <tbody>
                {[
                  baselines.missionVaultV2,
                  baselines.strongIdempotentBaseline,
                  baselines.hypotheticalNaiveRetry,
                ].map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.label}</strong>
                      {row.hypotheticalCounterfactual ? (
                        <div style={{ marginTop: "0.25rem" }}>
                          <span className={`${s.badge} ${s.badgeWarn}`}>
                            HYPOTHETICAL COUNTERFACTUAL ONLY
                          </span>
                        </div>
                      ) : null}
                    </td>
                    <td className={s.mono}>{usdc(row.fundedStroops)}</td>
                    <td className={s.mono}>{usdc(row.spentStroops)}</td>
                    <td className={s.mono}>{usdc(row.refundedStroops)}</td>
                    <td className={s.mono}>+{usdc(row.deltaSpendVsMissionVaultStroops)}</td>
                    <td style={{ fontSize: "0.8rem" }}>{row.onChainContainment}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* ISOLATED TESTNET PLAN & EXPORTS */}
        <section className={s.sectionCard} aria-labelledby="plan-heading">
          <div className={s.bandHeader}>
            <h2 id="plan-heading" className={s.bandTitle}>
              Isolated Testnet Instance Plan &amp; Verified Exports
            </h2>
            <span className={s.bandMeta}>
              WASM {testnetPlan.frozenWasmSha256.slice(0, 12)}... · Historical v2 untouched
            </span>
          </div>

          <div className={s.actionsRow}>
            <button
              type="button"
              className={`${s.btn} ${s.btnPrimary}`}
              onClick={handleCopyReport}
            >
              Copy Rescue Report JSON
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnOutline}`}
              onClick={handleDownloadReport}
            >
              Download Rescue Report JSON
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnOutline}`}
              onClick={() => handleDownloadManifest(1)}
            >
              Download Phase 1 Manifest
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnOutline}`}
              onClick={() => handleDownloadManifest(2)}
            >
              Download Phase 2 Manifest
            </button>
          </div>

          {copyFeedback ? (
            <p role="status" style={{ marginTop: "0.65rem", fontSize: "0.84rem", fontWeight: 700 }}>
              {copyFeedback}
            </p>
          ) : null}

          <details className={s.detailsPanel}>
            <summary className={s.detailsSummary}>
              Inspect Offline Template Plan (Example Contract Not Deployed · Zero Live Execution Authority)
            </summary>
            <p style={{ fontSize: "0.84rem", color: "var(--text-2)" }}>
              <strong>Offline Template Planning Only:</strong> Example target contract{" "}
              <span className={s.mono}>{testnetPlan.plannedContractId}</span> is NOT deployed
              on-chain and grants zero live execution authority. Running Phase 2 standalone against
              a fresh/empty vault returns <span className={s.mono}>ok: false</span> — Phase 2
              requires the exact Stage 6 keystone (0.22 spent / 0.58 unlocked / 0.20 secondary
              remaining, primary revoked + pair disabled, Invoices A &amp; B paid). Reuses frozen
              WASM SHA-256 <span className={s.mono}>{testnetPlan.frozenWasmSha256}</span> with zero
              Rust changes; closed historical v2{" "}
              <span className={s.mono}>{testnetPlan.historicalV2ContractId}</span> stays untouched
              (see <span className={s.mono}>docs/R9-TESTNET-CHECKLIST.md</span>).
            </p>
            <pre className={s.codeBlock} tabIndex={0}>
              <code>{`# Phase 1 offline preflight (exits 0 with ok: true):\nnpm run --silent sdk:plan -- --manifest float402-r9-phase1-allocation-manifest.json --offline --json\n\n# Standalone Phase 2 against empty vault returns ok: false until Stage 6 keystone state is active`}</code>
            </pre>
          </details>
        </section>

        <footer className={s.footer}>
          <span>
            {BRAND.name} {BRAND.product} · R9 Local MissionVault v2 Simulation · Historical 0.30/0.70
            CFO receipt preserved separately · Mainnet NO-GO
          </span>
          <nav className={s.actionsRow} aria-label="Secondary footer navigation">
            <Link className={`${s.btn} ${s.btnOutline}`} href="/panel#cfo-receipt">
              CFO Receipt (0.30/0.70)
            </Link>
            <Link className={`${s.btn} ${s.btnOutline}`} href="/checkout">
              Checkout Demo
            </Link>
            <Link className={`${s.btn} ${s.btnOutline}`} href="/sandbox">
              Policy Sandbox
            </Link>
          </nav>
        </footer>
      </main>
    </div>
  );
}
