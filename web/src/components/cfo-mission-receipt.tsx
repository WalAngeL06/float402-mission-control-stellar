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
import { useUiPreferences } from "@/lib/ui-preferences";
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

function fmtStroopsLabel(stroopsStr: string, lang: "en" | "tr"): string {
  const val = BigInt(stroopsStr);
  return lang === "tr"
    ? `${val.toLocaleString("tr-TR")} stroop`
    : `${val.toLocaleString("en-US")} stroops`;
}

function localizeVendor(name: string, lang: "en" | "tr"): string {
  if (lang !== "tr") return name;
  if (name === "Research Vendor") return "Araştırma Tedarikçisi";
  if (name === "Vision Vendor") return "Görsel Tedarikçisi";
  if (name === "Research Data API") return "Araştırma Veri API";
  if (name === "Vision Inference API") return "Görsel Çıkarım API";
  return name;
}

const ATTEMPT_LABEL_TR: Record<string, string> = {
  pay_over_cap: "Görsel Ajan yalnızca 0.20 USDC kalan bakiye ile 0.25 USDC ödemeyi dener",
  pay_wrong_vendor: "Görsel Ajan onaysız Araştırma Tedarikçisine 0.05 USDC ödemeyi dener",
  unauthorized_close: "Yönetici hazine fonlarını çekmek için close() çağırmayı dener",
  grant_unapproved_pair:
    "Yönetici onaysız (Araştırma Ajanı, Görsel Tedarikçisi) eşleşmesine 0.10 USDC tahsis etmeyi dener",
  unauthorized_approve_pair:
    "Yönetici Şirket Sahibi izin listesini aşmak için approve_pair() çağırmayı dener",
};

const PROBE_LABEL_TR: Record<string, string> = {
  post_close_pay_unsigned_probe: "Kapalı v2 sözleşmesine karşı imzasız ödeme simülasyonu",
  post_close_grant_unsigned_probe: "Kapalı v2 sözleşmesine karşı imzasız tahsis simülasyonu",
};

export default function CfoMissionReceipt({
  staticEvidence,
  livePayload,
  explorerBase,
}: CfoMissionReceiptProps) {
  const { lang, t } = useUiPreferences();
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
            : t(
                "Blocked CFO receipt export due to validation failure.",
                "Doğrulama hatası nedeniyle CFO makbuzu dışa aktarma engellendi.",
              ),
      };
    }
  }, [receipt, t]);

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
        err instanceof Error
          ? err.message
          : t("Export blocked by secret guard.", "Dışa aktarma gizlilik koruması tarafından engellendi."),
        true,
      );
      return;
    }

    try {
      await navigator.clipboard.writeText(jsonText);
      announceFeedback(
        t(
          "Copied verified CFO receipt JSON to clipboard.",
          "Doğrulanmış CFO makbuzu JSON panoya kopyalandı.",
        ),
        false,
      );
    } catch {
      announceFeedback(
        t(
          "Clipboard unavailable — use Download Receipt JSON instead.",
          "Pano kullanılamıyor — bunun yerine Makbuz JSON İndir düğmesini kullanın.",
        ),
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
        err instanceof Error
          ? err.message
          : t("Export blocked by secret guard.", "Dışa aktarma gizlilik koruması tarafından engellendi."),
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
    announceFeedback(
      t(
        "Downloaded float402-cfo-mission-receipt.json.",
        "float402-cfo-mission-receipt.json indirildi.",
      ),
      false,
    );
  };

  const { provenance, companyTotals, ownerDeposit, unallocatedReserve } = receipt;
  const partition = receipt.grantRemainingPartition;

  const displayLedgerRange =
    lang === "tr"
      ? provenance.ledgerRangeLabel
          .replace(" (historical snapshot, non-atomic)", " (tarihsel anlık görüntü, atomik değil)")
          .replace(" (historical snapshot)", " (tarihsel anlık görüntü)")
          .replace(" (non-atomic reads)", " (atomik olmayan okumalar)")
          .replace("Unavailable", "Kullanılamıyor")
      : provenance.ledgerRangeLabel;

  const displayStatusLabel =
    lang === "tr"
      ? provenance.isSnapshotFallback
        ? "ÖNBELLEK ANLIK GÖRÜNTÜSÜ"
        : provenance.isVerificationFailed
          ? "DOĞRULAMA BAŞARISIZ"
          : provenance.statusLabel.startsWith("CACHED VERIFIED")
            ? provenance.statusLabel
                .replace("CACHED VERIFIED", "ÖNBELLEKTEN DOĞRULANDI")
                .replace("· age ", "· yaş ")
            : provenance.statusLabel === "LIVE VERIFIED"
              ? "CANLI DOĞRULANDI"
              : provenance.statusLabel
      : provenance.statusLabel;

  const displayWasmLabel =
    lang === "tr"
      ? provenance.wasmBadgeLabel
          .replace("SNAPSHOT WASM", "ANLIK GÖRÜNTÜ WASM")
          .replace("WASM HASH OK · PAYLOAD UNVERIFIED", "WASM HASH TAMAM · VERİ DOĞRULANMADI")
          .replace("WASM HASH MISMATCH", "WASM HASH UYUŞMAZLIĞI")
          .replace("WASM SHA-256 MATCH", "WASM SHA-256 EŞLEŞTİ")
      : provenance.wasmBadgeLabel;

  const colCounterparty = t("Counterparty / Destination", "Karşı Taraf / Hedef");
  const colGrantCap = t("Grant Cap / Allocation", "Tahsis Limiti / Dağıtım");
  const colRealized = t("Realized / Settled", "Gerçekleşen / Tamamlanan");
  const colProof = t("Stellar Expert Proof", "Stellar Expert Kanıtı");

  return (
    <section
      id="cfo-receipt"
      className={r.receiptSection}
      aria-labelledby="cfo-receipt-heading"
    >
      <div className={r.headerRow}>
        <div className={r.headerText}>
          <p className={r.eyebrow}>
            {t(
              "Executive Treasury Reconciliation · Stellar Testnet MissionVault v2",
              "Yönetici Hazine Mutabakatı · Stellar Testnet MissionVault v2",
            )}
          </p>
          <h2 id="cfo-receipt-heading" className={r.title}>
            {t("4. CFO Mission Receipt & Audit Export", "4. CFO Görev Makbuzu ve Denetim Çıktısı")}
          </h2>
          <p className={r.subtitle}>
            {t("Contract", "Sözleşme")}{" "}
            <a
              className={`${r.txLink} ${r.mono}`}
              href={receipt.contractExplorerUrl}
              target="_blank"
              rel="noreferrer"
            >
              {shortAddress(receipt.contractId)} ↗
            </a>{" "}
            · {receipt.networkPassphrase} · {t("Observed", "Gözlem")}{" "}
            <span className={r.mono}>{provenance.observedAtUtc}</span> ·{" "}
            {t("Ledger", "Defter")}{" "}
            <span className={r.mono}>{displayLedgerRange}</span>
          </p>
        </div>

        <div className={r.headerMeta}>
          <div className={r.badgeGroup}>
            <span className={`${r.badge} ${badgeClassForTone(provenance.tone)}`}>
              {displayStatusLabel}
            </span>
            <span className={`${r.badge} ${badgeClassForTone(provenance.wasmBadgeTone)}`}>
              {displayWasmLabel}
            </span>
            <span className={`${r.badge} ${r.badgeMuted}`}>
              {t("Origin: On-chain Testnet evidence", "Kaynak: Zincir üstü Testnet kanıtı")}
            </span>
          </div>
        </div>
      </div>

      <div className={`${r.actionToolbar} ${r.noPrint}`}>
        <button type="button" className={r.primaryBtn} onClick={handlePrint}>
          {t("Print CFO Receipt", "CFO Makbuzunu Yazdır")}
        </button>
        <button
          type="button"
          className={r.secondaryBtn}
          onClick={() => void handleCopyJson()}
        >
          {t("Copy Receipt JSON", "Makbuz JSON Kopyala")}
        </button>
        <button
          type="button"
          className={r.secondaryBtn}
          onClick={handleDownloadJson}
        >
          {t("Download Receipt JSON", "Makbuz JSON İndir")}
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
          <strong>
            {t(
              "[LOCAL CHECKOUT EXCLUDED] Testnet Evidence Only:",
              "[YEREL ÖDEME HARİÇ] Yalnızca Testnet Kanıtı:",
            )}
          </strong>{" "}
          {t(
            receipt.localCheckoutIsolationNote,
            "Yerel ödeme simülasyonu bu makbuzun tamamen dışındadır; yalnızca zincir üstü Stellar Testnet MissionVault kanıtları yer alır.",
          )}
        </div>

        {provenance.isVerificationFailed && (
          <div className={r.provenanceDangerBanner} role="alert">
            <strong>
              {t(
                "[VERIFICATION FAILED] Live RPC Provenance Check Failed:",
                "[DOĞRULAMA BAŞARISIZ] Canlı RPC Kaynak Kontrolü Başarısız:",
              )}
            </strong>{" "}
            {lang === "tr"
              ? "Canlı Soroban RPC verisi sıkı Otomatik Güvenli Durdurma doğrulamasından geçemedi. Canlı RPC durumunu doğrulanmış kabul etmeyin."
              : provenance.error ??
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
            <strong>
              {t(
                "[SNAPSHOT FALLBACK] Displaying Verified Static Testnet Snapshot:",
                "[ANLIK GÖRÜNTÜ YEDEĞİ] Doğrulanmış Statik Testnet Kaydı Gösteriliyor:",
              )}
            </strong>{" "}
            {lang === "tr"
              ? "Canlı Soroban Testnet RPC erişilemedi; makbuz kriptografik olarak doğrulanmış statik anlık görüntüyü gösterir."
              : provenance.error ??
                "Live Soroban Testnet RPC was unreachable; receipt displays the cryptographically verified static snapshot."}
          </div>
        )}
      </div>

      {/* Company Totals */}
      <div className={r.subSection}>
        <h3 className={r.subHeading}>
          {t(
            "Company Totals (7-Decimal Integer Stroops)",
            "Şirket Toplamları (7 Ondalıklı Tam Sayı Stroop)",
          )}
        </h3>
        <div className={r.kpiGrid}>
          <div className={r.kpiCard}>
            <div className={r.kpiLabel}>
              {t("Funded (Owner Deposit)", "Fonlanan (Şirket Sahibi Yatırımı)")}
            </div>
            <div className={`${r.kpiValue} ${r.mono}`}>
              {companyTotals.formattedFunded}
            </div>
            <div className={`${r.kpiSub} ${r.mono}`}>
              {fmtStroopsLabel(companyTotals.fundedStroops, lang)} ·{" "}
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
            <div className={r.kpiLabel}>
              {t("Realized Operating Spend", "Gerçekleşen Operasyon Harcaması")}
            </div>
            <div className={`${r.kpiValue} ${r.kpiValueOk} ${r.mono}`}>
              {companyTotals.formattedRealizedOperatingSpend}
            </div>
            <div className={`${r.kpiSub} ${r.mono}`}>
              {fmtStroopsLabel(companyTotals.realizedOperatingSpendStroops, lang)} ·{" "}
              {t("2 workers / 3 settled pays", "2 çalışan / 3 tamamlanan ödeme")}
            </div>
          </div>

          <div className={r.kpiCard}>
            <div className={r.kpiLabel}>
              {t("Returned to Company Treasury", "Şirket Hazinesine İade Edilen")}
            </div>
            <div className={`${r.kpiValue} ${r.kpiValueWarn} ${r.mono}`}>
              {companyTotals.formattedReturnedToTreasury}
            </div>
            <div className={`${r.kpiSub} ${r.mono}`}>
              {fmtStroopsLabel(companyTotals.returnedToTreasuryStroops, lang)} ·{" "}
              <a
                className={r.kpiLink}
                href={unallocatedReserve.closeExplorerUrl}
                target="_blank"
                rel="noreferrer"
              >
                {t("close", "kapanış")} {unallocatedReserve.closeTxHash.slice(0, 8)}… ↗
              </a>
            </div>
          </div>

          <div className={r.kpiCard}>
            <div className={r.kpiLabel}>
              {t("Grant Remaining Partition", "Kalan Tahsis Dağılımı")}
            </div>
            {partition ? (
              <>
                <div className={`${r.kpiValue} ${r.mono}`}>
                  {partition.formattedSpendable}
                </div>
                <div className={`${r.kpiSub} ${r.mono}`}>
                  {t("Spendable:", "Harcanabilir:")} {partition.formattedSpendable} ·{" "}
                  {t("Paused:", "Duraklatılmış:")} {partition.formattedPausedReserved}
                  {[
                    [t("Expired", "Süresi dolmuş"), partition.expiredReservedStroops],
                    [t("Closed", "Kapalı"), partition.closedReclaimedStroops],
                    [t("Unverified-time", "Doğrulanmamış-zaman"), partition.unknownTimeReservedStroops],
                    [t("Revoked", "İptal edilmiş"), partition.revokedRemainingStroops],
                  ].map(([label, raw]) => BigInt(raw) > 0n && (
                    <span key={label}> · {label} {formatAssetAmount(BigInt(raw), staticEvidence.asset.symbol)} ({fmtStroopsLabel(raw, lang)})</span>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className={`${r.kpiValue} ${r.kpiValueDanger} ${r.mono}`}>
                  {t("UNVERIFIED", "DOĞRULANMADI")}
                </div>
                <div className={r.kpiSub}>
                  {t(
                    "Live grant state rejected during RPC verification (fail-closed)",
                    "Canlı tahsis durumu RPC doğrulaması sırasında reddedildi (Otomatik Güvenli Durdurma)",
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Per-Worker, Vendor & Treasury Settlement Ledger */}
      <div className={r.subSection}>
        <h3 id="cfo-ledger-heading" className={r.subHeading}>
          {t(
            "Per-Worker, Vendor & Treasury Settlement Ledger",
            "Çalışan, Tedarikçi ve Hazine Mutabakat Defteri",
          )}
        </h3>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="cfo-ledger-heading"
          className={r.tableWrap}
        >
          <table className={r.ledgerTable}>
            <caption className={r.tableCaption}>
              {t(
                `Verified Stellar Testnet settlement breakdown — Funded ${companyTotals.formattedFunded} = Spent ${companyTotals.formattedRealizedOperatingSpend} + Returned ${companyTotals.formattedReturnedToTreasury}`,
                `Doğrulanmış Stellar Testnet mutabakat dökümü — Fonlanan ${companyTotals.formattedFunded} = Harcanan ${companyTotals.formattedRealizedOperatingSpend} + İade Edilen ${companyTotals.formattedReturnedToTreasury}`,
              )}
            </caption>
            <thead>
              <tr>
                <th scope="col">{t("Line Item / Role", "Kalem / Rol")}</th>
                <th scope="col">{colCounterparty}</th>
                <th scope="col">{colGrantCap}</th>
                <th scope="col">{colRealized}</th>
                <th scope="col">{colProof}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">
                  <div className={r.rowTitle}>
                    {t("Owner Deposit (Treasury Funding)", "Şirket Sahibi Yatırımı (Hazine Fonlaması)")}
                  </div>
                  <div className={`${r.rowMeta} ${r.mono}`}>
                    {ownerDeposit.actorAlias} · {shortAddress(ownerDeposit.actorAddress)}
                  </div>
                </th>
                <td data-label={colCounterparty}>
                  <div>{t("MissionVault v2 Escrow", "MissionVault v2 Emanet Kasası")}</div>
                  <div className={`${r.rowMeta} ${r.mono}`}>
                    {shortAddress(receipt.contractId)}
                  </div>
                </td>
                <td data-label={colGrantCap} className={r.mono}>
                  {t("1.00 USDC Budget", "1.00 USDC Bütçe")}
                </td>
                <td data-label={colRealized} className={r.mono}>
                  <strong>+{ownerDeposit.formattedAmount}</strong>
                  <div className={r.rowMeta}>{fmtStroopsLabel(ownerDeposit.amountStroops, lang)}</div>
                </td>
                <td data-label={colProof}>
                  <ul className={r.txList}>
                    <li className={`${r.txItem} ${r.mono}`}>
                      <span>
                        {t("Ledger", "Defter")} {ownerDeposit.ledger}:
                      </span>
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
                      {item.grantId === "research"
                        ? t("Research Worker", "Araştırma Ajanı")
                        : t("Vision Worker", "Görsel Ajan")}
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
                  <td data-label={colCounterparty}>
                    <div>{localizeVendor(item.vendorName, lang)}</div>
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
                  <td data-label={colGrantCap} className={r.mono}>
                    <div>
                      {item.formattedCap} {t("cap", "limit")}
                    </div>
                    <div className={r.rowMeta}>
                      {t("Max/tx", "Maks/işlem")} {item.formattedMaxPerPayment} ·{" "}
                      <a
                        className={r.txLink}
                        href={item.grantExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {t("grant", "tahsis")} {item.grantTxHash.slice(0, 8)}… ↗
                      </a>
                    </div>
                  </td>
                  <td data-label={colRealized} className={r.mono}>
                    <strong>
                      {item.formattedSpent} / {item.formattedCap}
                    </strong>
                    <div className={r.rowMeta}>
                      {fmtStroopsLabel(item.spentStroops, lang)} {t("spent", "harcandı")} ·{" "}
                      {item.formattedUnusedReclaimedOnClose}{" "}
                      {t("reclaimed on close", "kapanışta geri alındı")}
                    </div>
                  </td>
                  <td data-label={colProof}>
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
                  <div className={r.rowTitle}>
                    {t("Unallocated Reserve & Close Sweep", "Tahsis Edilmemiş Rezerv ve Kapanış İadesi")}
                  </div>
                  <div className={r.rowMeta}>
                    {unallocatedReserve.formattedAmount}{" "}
                    {t("never delegated", "hiç devredilmedi")} +{" "}
                    {unallocatedReserve.formattedUnusedGrantRemainder}{" "}
                    {t("unused grants", "kullanılmayan tahsis")}
                  </div>
                </th>
                <td data-label={colCounterparty}>
                  <div>{t("Company Treasury (Owner)", "Şirket Hazinesi (Şirket Sahibi)")}</div>
                  <div className={`${r.rowMeta} ${r.mono}`}>
                    {shortAddress(ownerDeposit.actorAddress)}
                  </div>
                </td>
                <td data-label={colGrantCap} className={r.mono}>
                  {unallocatedReserve.formattedAmount} {t("Unallocated", "Tahsis Edilmemiş")}
                </td>
                <td data-label={colRealized} className={r.mono}>
                  <strong>
                    {unallocatedReserve.formattedTotalReturnedOnClose}{" "}
                    {t("Returned", "İade Edildi")}
                  </strong>
                  <div className={r.rowMeta}>
                    {fmtStroopsLabel(unallocatedReserve.totalReturnedOnCloseStroops, lang)}{" "}
                    {t("reclaimed", "geri alındı")}
                  </div>
                </td>
                <td data-label={colProof}>
                  <ul className={r.txList}>
                    <li className={`${r.txItem} ${r.mono}`}>
                      <span>
                        {t("Close", "Kapanış")} (L{unallocatedReserve.closeLedger}):
                      </span>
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
              {t(
                "Non-Expense Gross Transfer Volume Note",
                "Gider Dışı Brüt Transfer Hacmi Notu",
              )}
            </h3>
            <span className={`${r.badge} ${r.badgeAmber}`}>
              {t("NOT Operating Expense", "Operasyon Gideri DEĞİL")}
            </span>
          </div>
          <div className={`${r.bigFigure} ${r.mono}`}>
            {receipt.nonExpenseMovement.formattedVolume} (
            {fmtStroopsLabel(receipt.nonExpenseMovementVolumeStroops, lang)})
          </div>
          <div className={r.codeClassification}>
            {t(
              "Informational gross USDC transfer volume — not operating expense",
              "Bilgilendirici brüt USDC transfer hacmi — operasyon gideri değildir",
            )}
          </div>
          <p className={r.cardBody}>
            <strong>
              {t("Informational Gross SAC Movement Only:", "Yalnızca Bilgilendirici Brüt SAC Hareketi:")}
            </strong>{" "}
            {lang === "tr"
              ? `Kasaya giren ${companyTotals.formattedFunded} + harcanan ${companyTotals.formattedRealizedOperatingSpend} + iade edilen ${companyTotals.formattedReturnedToTreasury} = toplam ${receipt.nonExpenseMovement.formattedVolume} brüt SAC transfer hacmi. Brüt hareket, aynı şirket USDC tutarının kasaya girişini ve kapanışta iadesini birlikte sayar; gerçekleşen operasyon gideri kesin olarak `
              : `${receipt.nonExpenseMovement.breakdownFormula}. Gross movement counts the same corporate USDC entering the vault and returning on close; realized operating expense remains strictly `}
            <strong className={r.mono}>
              {companyTotals.formattedRealizedOperatingSpend}
            </strong>
            {t(".", " olarak kalır.")}
          </p>
        </section>

        <section
          className={r.blockedCard}
          aria-labelledby="blocked-control-log-heading"
        >
          <div className={r.cardHeader}>
            <h3 id="blocked-control-log-heading" className={r.cardTitle}>
              {t(
                `Blocked Control Log (${receipt.blockedControlLog.totalAttempts} Attempts)`,
                `Engellenen Kontrol Kaydı (${receipt.blockedControlLog.totalAttempts} Deneme)`,
              )}
            </h3>
            <span className={`${r.badge} ${r.badgeCrimson}`}>
              {t("Not Spend · Not Proven Savings", "Harcama Değil · Kanıtlı Tasarruf Değil")}
            </span>
          </div>
          <p className={r.cardBody}>
            <strong>
              {t(
                `${receipt.blockedControlLog.contractSimulationRejectionsCount} contract simulation rejections + ${receipt.blockedControlLog.cliSignerFailuresCount} CLI signer failures:`,
                `${receipt.blockedControlLog.contractSimulationRejectionsCount} sözleşme simülasyonu reddi + ${receipt.blockedControlLog.cliSignerFailuresCount} CLI imzalayıcı hatası:`,
              )}
            </strong>{" "}
            {t(
              "Blocked and rejected attempts had zero on-chain settlement and no transaction hash; they are never counted as realized operating spend or proven savings.",
              "Reddedilen denemeler fon hareketi oluşturmaz ve işlem hash'i üretmez; asla gerçekleşen harcama veya kanıtlı tasarruf olarak sayılmaz.",
            )}
          </p>

          <ul className={r.blockedList}>
            {receipt.blockedControlLog.attempts.map((attempt) => (
              <li key={attempt.action} className={r.blockedAttemptRow}>
                <div className={r.attemptHead}>
                  {lang === "tr" ? (ATTEMPT_LABEL_TR[attempt.action] ?? attempt.label) : attempt.label}
                </div>
                <div className={`${r.attemptMeta} ${r.mono}`}>
                  {attempt.rejectionKind === "contract_simulation"
                    ? t(attempt.classificationLabel, "Sözleşme Simülasyonu Reddi")
                    : t(attempt.classificationLabel, "Yerel CLI İmzalayıcı Hatası")}{" "}
                  · {attempt.errorCode} ·{" "}
                  {attempt.formattedAttemptedAmount
                    ? `${t("Attempted", "Denenen")} ${attempt.formattedAttemptedAmount} · `
                    : ""}
                  {t("No transaction hash", "İşlem hash'i yok")} ·{" "}
                  {t(
                    "Not realized spend · Not proven savings",
                    "Gerçekleşen harcama değil · Kanıtlı tasarruf değil",
                  )}
                </div>
              </li>
            ))}
          </ul>

          {receipt.blockedControlLog.postCloseUnsignedProbes.length > 0 && (
            <details ref={probesRef} className={r.probeDetails}>
              <summary className={r.probeSummary}>
                {t(
                  `Dated Post-Close Unsigned Simulation Logs (${receipt.blockedControlLog.postCloseUnsignedProbes.length} probes · Not spend or savings)`,
                  `Kapanış Sonrası Tarihli İmzasız Simülasyon Kayıtları (${receipt.blockedControlLog.postCloseUnsignedProbes.length} deneme · Harcama veya tasarruf değil)`,
                )}
              </summary>
              <ul className={r.blockedList}>
                {receipt.blockedControlLog.postCloseUnsignedProbes.map((probe) => (
                  <li key={probe.action} className={r.blockedAttemptRow}>
                    <div className={r.attemptHead}>
                      {lang === "tr" ? (PROBE_LABEL_TR[probe.action] ?? probe.label) : probe.label}
                    </div>
                    <div className={`${r.attemptMeta} ${r.mono}`}>
                      {probe.errorCode} · {t("Ledger", "Defter")} {probe.ledger} (
                      {probe.capturedAtUtc}) · {t("No transaction hash", "İşlem hash'i yok")} ·{" "}
                      {t("Not spend · Not proven savings", "Harcama değil · Kanıtlı tasarruf değil")}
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
          {t(
            `Inspect Secret-Guarded CFO Receipt JSON (${receipt.schemaVersion})`,
            `Gizlilik Korumalı CFO Makbuzu JSON İncele (${receipt.schemaVersion})`,
          )}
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
