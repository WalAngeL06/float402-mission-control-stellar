"use client";

import { useMemo, useRef, useState } from "react";
import {
  buildCfoMissionReceipt,
  serializeCfoReceiptJson,
} from "@/lib/stellar/cfo-receipt";
import type {
  BadgeTone,
  LiveMissionPayload,
  StaticEvidenceBundle,
} from "@/lib/stellar/evidence";
import { formatAssetAmount, shortAddress } from "@/lib/stellar/format";
import r from "./cfo-mission-receipt.module.css";

export type CfoMissionReceiptProps = {
  staticEvidence: StaticEvidenceBundle;
  livePayload: LiveMissionPayload;
  explorerBase?: string;
};

type FeedbackState = {
  text: string;
  isError: boolean;
};

function badgeClassForTone(tone: BadgeTone): string {
  if (tone === "teal") return r.badgeTeal;
  if (tone === "crimson") return r.badgeCrimson;
  return r.badgeAmber;
}

export default function CfoMissionReceipt({
  staticEvidence,
  livePayload,
  explorerBase,
}: CfoMissionReceiptProps) {
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const probesRef = useRef<HTMLDetailsElement>(null);
  const lastFeedbackRef = useRef<string>("");

  const receipt = useMemo(
    () => buildCfoMissionReceipt(staticEvidence, livePayload, explorerBase),
    [explorerBase, livePayload, staticEvidence],
  );

  const serializedPreview = useMemo(() => {
    try {
      return { ok: true as const, json: serializeCfoReceiptJson(receipt) };
    } catch (err) {
      return {
        ok: false as const,
        error:
          err instanceof Error
            ? err.message
            : "Blocked CFO receipt export due to validation failure.",
      };
    }
  }, [receipt]);

  const announceFeedback = (message: string, isError: boolean) => {
    const deduped =
      message === lastFeedbackRef.current ? `${message}\u00A0` : message;
    lastFeedbackRef.current = message;
    setFeedback({ text: deduped, isError });
  };

  const handlePrint = () => {
    if (typeof window !== "undefined" && typeof window.print === "function") {
      const root = document.documentElement;
      root.setAttribute("data-print-scope", "cfo-receipt");
      const probes = probesRef.current;
      const wasOpen = probes?.open;
      if (probes) probes.open = true;
      let restored = false;
      const cleanup = () => {
        if (restored) return;
        restored = true;
        if (probes) probes.open = Boolean(wasOpen);
        window.removeEventListener("afterprint", cleanup);
        root.removeAttribute("data-print-scope");
      };
      window.addEventListener("afterprint", cleanup, { once: true });
      try {
        window.print();
      } finally {
        setTimeout(cleanup, 1000);
      }
    }
  };

  const handleCopyJson = async () => {
    let jsonText: string;
    try {
      jsonText = serializeCfoReceiptJson(receipt);
    } catch (err) {
      announceFeedback(
        err instanceof Error ? err.message : "Export blocked by secret guard.",
        true,
      );
      return;
    }

    try {
      await navigator.clipboard.writeText(jsonText);
      announceFeedback("Copied verified CFO receipt JSON to clipboard.", false);
    } catch {
      announceFeedback(
        "Clipboard unavailable — use Download Receipt JSON instead.",
        true,
      );
    }
  };

  const handleDownloadJson = () => {
    let jsonText: string;
    try {
      jsonText = serializeCfoReceiptJson(receipt);
    } catch (err) {
      announceFeedback(
        err instanceof Error ? err.message : "Export blocked by secret guard.",
        true,
      );
      return;
    }

    const blob = new Blob([jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "float402-cfo-mission-receipt.json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    announceFeedback("Downloaded float402-cfo-mission-receipt.json.", false);
  };

  const { provenance, companyTotals, ownerDeposit, unallocatedReserve } = receipt;
  const partition = receipt.grantRemainingPartition;

  return (
    <section
      id="cfo-receipt"
      className={r.receiptSection}
      aria-labelledby="cfo-receipt-heading"
    >
      <div className={r.headerRow}>
        <div className={r.headerText}>
          <p className={r.eyebrow}>
            Executive Treasury Reconciliation · Stellar Testnet MissionVault v2
          </p>
          <h2 id="cfo-receipt-heading" className={r.title}>
            3. CFO Mission Receipt &amp; Audit Export
          </h2>
          <p className={r.subtitle}>
            Contract{" "}
            <a
              className={`${r.txLink} ${r.mono}`}
              href={receipt.contractExplorerUrl}
              target="_blank"
              rel="noreferrer"
            >
              {shortAddress(receipt.contractId)} ↗
            </a>{" "}
            · {receipt.networkPassphrase} · Observed{" "}
            <span className={r.mono}>{provenance.observedAtUtc}</span> · Ledger{" "}
            <span className={r.mono}>{provenance.ledgerRangeLabel}</span>
          </p>
        </div>

        <div className={r.headerMeta}>
          <div className={r.badgeGroup}>
            <span className={`${r.badge} ${badgeClassForTone(provenance.tone)}`}>
              {provenance.statusLabel}
            </span>
            <span className={`${r.badge} ${badgeClassForTone(provenance.wasmBadgeTone)}`}>
              {provenance.wasmBadgeLabel}
            </span>
            <span className={`${r.badge} ${r.badgeMuted}`}>
              Origin: {receipt.evidenceOrigin}
            </span>
          </div>
        </div>
      </div>

      <div className={`${r.actionToolbar} ${r.noPrint}`}>
        <button type="button" className={r.primaryBtn} onClick={handlePrint}>
          Print CFO Receipt
        </button>
        <button
          type="button"
          className={r.secondaryBtn}
          onClick={() => void handleCopyJson()}
        >
          Copy Receipt JSON
        </button>
        <button
          type="button"
          className={r.secondaryBtn}
          onClick={handleDownloadJson}
        >
          Download Receipt JSON
        </button>
      </div>

      <div
        role="status"
        aria-live="polite"
        className={`${r.feedbackNote} ${r.noPrint} ${
          feedback?.isError ? r.feedbackError : r.feedbackOk
        }`}
      >
        {feedback ? feedback.text : ""}
      </div>

      <div className={r.bannerStack}>
        <div className={r.isolationBanner} role="note">
          <strong>[LOCAL CHECKOUT EXCLUDED] Testnet Evidence Only:</strong>{" "}
          {receipt.localCheckoutIsolationNote} (
          <span className={r.mono}>localCheckoutExcluded: true</span> ·{" "}
          <span className={r.mono}>evidenceOrigin: &quot;{receipt.evidenceOrigin}&quot;</span>)
        </div>

        {provenance.isVerificationFailed && (
          <div className={r.provenanceDangerBanner} role="alert">
            <strong>[VERIFICATION FAILED] Live RPC Provenance Check Failed:</strong>{" "}
            {provenance.error ??
              "Live Soroban RPC data failed strict fail-closed verification. Do not treat live RPC state as verified."}
            {provenance.verificationErrors.length > 0 && (
              <ul>
                {provenance.verificationErrors.map((err, idx) => (
                  <li key={`${idx}-${err}`} className={r.mono}>
                    {err}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {provenance.isSnapshotFallback && (
          <div className={r.provenanceWarnBanner} role="status">
            <strong>[SNAPSHOT FALLBACK] Displaying Verified Static Testnet Snapshot:</strong>{" "}
            {provenance.error ??
              "Live Soroban Testnet RPC was unreachable; receipt displays the cryptographically verified static snapshot."}
          </div>
        )}
      </div>

      {/* Company Totals */}
      <div className={r.subSection}>
        <h3 className={r.subHeading}>Company Totals (7-Decimal Integer Stroops)</h3>
        <div className={r.kpiGrid}>
          <div className={r.kpiCard}>
            <div className={r.kpiLabel}>Funded (Owner Deposit)</div>
            <div className={`${r.kpiValue} ${r.mono}`}>
              {companyTotals.formattedFunded}
            </div>
            <div className={`${r.kpiSub} ${r.mono}`}>
              {companyTotals.fundedStroops} stroops ·{" "}
              <a
                className={r.kpiLink}
                href={ownerDeposit.explorerUrl}
                target="_blank"
                rel="noreferrer"
              >
                tx {ownerDeposit.txHash.slice(0, 8)}… ↗
              </a>
            </div>
          </div>

          <div className={r.kpiCard}>
            <div className={r.kpiLabel}>Realized Operating Spend</div>
            <div className={`${r.kpiValue} ${r.kpiValueOk} ${r.mono}`}>
              {companyTotals.formattedRealizedOperatingSpend}
            </div>
            <div className={`${r.kpiSub} ${r.mono}`}>
              {companyTotals.realizedOperatingSpendStroops} stroops · 2 workers / 3 settled pays
            </div>
          </div>

          <div className={r.kpiCard}>
            <div className={r.kpiLabel}>Returned to Company Treasury</div>
            <div className={`${r.kpiValue} ${r.kpiValueWarn} ${r.mono}`}>
              {companyTotals.formattedReturnedToTreasury}
            </div>
            <div className={`${r.kpiSub} ${r.mono}`}>
              {companyTotals.returnedToTreasuryStroops} stroops ·{" "}
              <a
                className={r.kpiLink}
                href={unallocatedReserve.closeExplorerUrl}
                target="_blank"
                rel="noreferrer"
              >
                close {unallocatedReserve.closeTxHash.slice(0, 8)}… ↗
              </a>
            </div>
          </div>

          <div className={r.kpiCard}>
            <div className={r.kpiLabel}>Grant Remaining Partition</div>
            {partition ? (
              <>
                <div className={`${r.kpiValue} ${r.mono}`}>
                  {partition.formattedSpendable}
                </div>
                <div className={`${r.kpiSub} ${r.mono}`}>
                  Spendable: {partition.formattedSpendable} · Paused:{" "}
                  {partition.formattedPausedReserved}
                  {[
                    ["Expired", partition.expiredReservedStroops],
                    ["Closed", partition.closedReclaimedStroops],
                    ["Unverified-time", partition.unknownTimeReservedStroops],
                    ["Revoked", partition.revokedRemainingStroops],
                  ].map(([label, raw]) => BigInt(raw) > 0n && (
                    <span key={label}> · {label} {formatAssetAmount(BigInt(raw), staticEvidence.asset.symbol)} ({raw} stroops)</span>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className={`${r.kpiValue} ${r.kpiValueDanger} ${r.mono}`}>
                  UNVERIFIED
                </div>
                <div className={r.kpiSub}>
                  Live grant state rejected during RPC verification (fail-closed)
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Per-Worker, Vendor & Treasury Settlement Ledger */}
      <div className={r.subSection}>
        <h3 id="cfo-ledger-heading" className={r.subHeading}>
          Per-Worker, Vendor &amp; Treasury Settlement Ledger
        </h3>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="cfo-ledger-heading"
          className={r.tableWrap}
        >
          <table className={r.ledgerTable}>
            <caption className={r.tableCaption}>
              Verified Stellar Testnet settlement breakdown —{" "}
              <span className={r.mono}>{companyTotals.accountingInvariantEquation}</span>
            </caption>
            <thead>
              <tr>
                <th scope="col">Line Item / Role</th>
                <th scope="col">Counterparty / Destination</th>
                <th scope="col">Grant Cap / Allocation</th>
                <th scope="col">Realized / Settled</th>
                <th scope="col">Stellar Expert Proof</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">
                  <div className={r.rowTitle}>Owner Deposit (Treasury Funding)</div>
                  <div className={`${r.rowMeta} ${r.mono}`}>
                    {ownerDeposit.actorAlias} · {shortAddress(ownerDeposit.actorAddress)}
                  </div>
                </th>
                <td data-label="Counterparty / Destination">
                  <div>MissionVault v2 Escrow</div>
                  <div className={`${r.rowMeta} ${r.mono}`}>
                    {shortAddress(receipt.contractId)}
                  </div>
                </td>
                <td data-label="Grant Cap / Allocation" className={r.mono}>
                  1.00 USDC Budget
                </td>
                <td data-label="Realized / Settled" className={r.mono}>
                  <strong>+{ownerDeposit.formattedAmount}</strong>
                  <div className={r.rowMeta}>{ownerDeposit.amountStroops} stroops</div>
                </td>
                <td data-label="Stellar Expert Proof">
                  <ul className={r.txList}>
                    <li className={`${r.txItem} ${r.mono}`}>
                      <span>Ledger {ownerDeposit.ledger}:</span>
                      <a
                        className={r.txLink}
                        href={ownerDeposit.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {ownerDeposit.txHash.slice(0, 8)}… ↗
                      </a>
                    </li>
                  </ul>
                </td>
              </tr>

              {receipt.workerVendorBreakdown.map((item) => (
                <tr key={item.grantId}>
                  <th scope="row">
                    <div className={r.rowTitle}>
                      {item.grantId === "research" ? "Research Worker" : "Vision Worker"}
                    </div>
                    <div className={`${r.rowMeta} ${r.mono}`}>
                      <a
                        className={r.txLink}
                        href={item.workerExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {shortAddress(item.workerAddress)} ↗
                      </a>{" "}
                      · {item.workerAlias}
                    </div>
                  </th>
                  <td data-label="Counterparty / Destination">
                    <div>{item.vendorName}</div>
                    <div className={`${r.rowMeta} ${r.mono}`}>
                      <a
                        className={r.txLink}
                        href={item.vendorExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {shortAddress(item.vendorAddress)} ↗
                      </a>{" "}
                      · {item.vendorAlias}
                    </div>
                  </td>
                  <td data-label="Grant Cap / Allocation" className={r.mono}>
                    <div>{item.formattedCap} cap</div>
                    <div className={r.rowMeta}>
                      Max/tx {item.formattedMaxPerPayment} ·{" "}
                      <a
                        className={r.txLink}
                        href={item.grantExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        grant {item.grantTxHash.slice(0, 8)}… ↗
                      </a>
                    </div>
                  </td>
                  <td data-label="Realized / Settled" className={r.mono}>
                    <strong>
                      {item.formattedSpent} / {item.formattedCap}
                    </strong>
                    <div className={r.rowMeta}>
                      {item.spentStroops} stroops spent ·{" "}
                      {item.formattedUnusedReclaimedOnClose} reclaimed on close
                    </div>
                  </td>
                  <td data-label="Stellar Expert Proof">
                    <ul className={r.txList}>
                      {item.paymentTxs.map((tx) => (
                        <li key={tx.txHash} className={`${r.txItem} ${r.mono}`}>
                          <span>
                            {tx.formattedAmount} (L{tx.ledger}):
                          </span>
                          <a
                            className={r.txLink}
                            href={tx.explorerUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {tx.txHash.slice(0, 8)}… ↗
                          </a>
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}

              <tr>
                <th scope="row">
                  <div className={r.rowTitle}>Unallocated Reserve &amp; Close Sweep</div>
                  <div className={r.rowMeta}>
                    {unallocatedReserve.formattedAmount} never delegated +{" "}
                    {unallocatedReserve.formattedUnusedGrantRemainder} unused grants
                  </div>
                </th>
                <td data-label="Counterparty / Destination">
                  <div>Company Treasury (Owner)</div>
                  <div className={`${r.rowMeta} ${r.mono}`}>
                    {shortAddress(ownerDeposit.actorAddress)}
                  </div>
                </td>
                <td data-label="Grant Cap / Allocation" className={r.mono}>
                  {unallocatedReserve.formattedAmount} Unallocated
                </td>
                <td data-label="Realized / Settled" className={r.mono}>
                  <strong>{unallocatedReserve.formattedTotalReturnedOnClose} Returned</strong>
                  <div className={r.rowMeta}>
                    {unallocatedReserve.totalReturnedOnCloseStroops} stroops reclaimed
                  </div>
                </td>
                <td data-label="Stellar Expert Proof">
                  <ul className={r.txList}>
                    <li className={`${r.txItem} ${r.mono}`}>
                      <span>Close (L{unallocatedReserve.closeLedger}):</span>
                      <a
                        className={r.txLink}
                        href={unallocatedReserve.closeExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {unallocatedReserve.closeTxHash.slice(0, 8)}… ↗
                      </a>
                    </li>
                  </ul>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Separated Non-Expense 2.00 USDC Movement Note & Blocked Control Log */}
      <div className={r.splitGrid}>
        <section
          className={r.nonExpenseCard}
          aria-labelledby="non-expense-movement-heading"
        >
          <div className={r.cardHeader}>
            <h3 id="non-expense-movement-heading" className={r.cardTitle}>
              Non-Expense Gross Transfer Volume Note
            </h3>
            <span className={`${r.badge} ${r.badgeAmber}`}>
              NOT Operating Expense
            </span>
          </div>
          <div className={`${r.bigFigure} ${r.mono}`}>
            {receipt.nonExpenseMovement.formattedVolume} (
            {receipt.nonExpenseMovementVolumeStroops} stroops)
          </div>
          <code className={`${r.codeClassification} ${r.mono}`}>
            {receipt.nonExpenseMovementClassification}
          </code>
          <p className={r.cardBody}>
            <strong>Informational Gross SAC Movement Only:</strong>{" "}
            <span className={r.mono}>
              {receipt.nonExpenseMovement.breakdownFormula}
            </span>
            . Gross movement counts the same corporate USDC entering the vault and returning
            on close; realized operating expense remains strictly{" "}
            <strong className={r.mono}>
              {companyTotals.formattedRealizedOperatingSpend}
            </strong>
            .
          </p>
        </section>

        <section
          className={r.blockedCard}
          aria-labelledby="blocked-control-log-heading"
        >
          <div className={r.cardHeader}>
            <h3 id="blocked-control-log-heading" className={r.cardTitle}>
              Blocked Control Log ({receipt.blockedControlLog.totalAttempts} Attempts)
            </h3>
            <span className={`${r.badge} ${r.badgeCrimson}`}>
              Not Spend · Not Proven Savings
            </span>
          </div>
          <p className={r.cardBody}>
            <strong>
              {receipt.blockedControlLog.contractSimulationRejectionsCount} contract
              simulation rejections +{" "}
              {receipt.blockedControlLog.cliSignerFailuresCount} CLI signer failures:
            </strong>{" "}
            {receipt.blockedControlLog.note} (
            <span className={r.mono}>countedAsRealizedSpend: false</span> ·{" "}
            <span className={r.mono}>countedAsProvenSavings: false</span>)
          </p>

          <ul className={r.blockedList}>
            {receipt.blockedControlLog.attempts.map((attempt) => (
              <li key={attempt.action} className={r.blockedAttemptRow}>
                <div className={r.attemptHead}>{attempt.label}</div>
                <div className={`${r.attemptMeta} ${r.mono}`}>
                  {attempt.classificationLabel} · {attempt.errorCode} ·{" "}
                  {attempt.formattedAttemptedAmount
                    ? `Attempted ${attempt.formattedAttemptedAmount} · `
                    : ""}
                  txHash: null · Not realized spend · Not proven savings
                </div>
              </li>
            ))}
          </ul>

          {receipt.blockedControlLog.postCloseUnsignedProbes.length > 0 && (
            <details ref={probesRef} className={r.probeDetails}>
              <summary className={r.probeSummary}>
                Dated Post-Close Unsigned Simulation Logs (
                {receipt.blockedControlLog.postCloseUnsignedProbes.length} probes · Not spend or
                savings)
              </summary>
              <ul className={r.blockedList}>
                {receipt.blockedControlLog.postCloseUnsignedProbes.map((probe) => (
                  <li key={probe.action} className={r.blockedAttemptRow}>
                    <div className={r.attemptHead}>{probe.label}</div>
                    <div className={`${r.attemptMeta} ${r.mono}`}>
                      {probe.errorCode} · Ledger {probe.ledger} ({probe.capturedAtUtc}) ·
                      txHash: null · Not spend · Not proven savings
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      </div>

      <details className={`${r.jsonDetails} ${r.noPrint}`}>
        <summary className={r.jsonSummary}>
          Inspect Secret-Guarded CFO Receipt JSON ({receipt.schemaVersion})
        </summary>
        {serializedPreview.ok ? (
          <pre className={`${r.jsonPreview} ${r.mono}`}>
            {serializedPreview.json}
          </pre>
        ) : (
          <div className={r.provenanceDangerBanner} role="alert">
            {serializedPreview.error}
          </div>
        )}
      </details>
    </section>
  );
}
