"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { tx, type Lang } from "@/lib/i18n";
import { useUiPreferences } from "@/lib/ui-preferences";
import { BRAND } from "@/components/brand";
import { MissionShell } from "@/components/mission-shell";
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

function formatGrantHeading(grantId: string, lang: Lang): string {
  if (grantId === "primary_research") {
    return tx(lang, "Primary Research", "Birincil Araştırma");
  }
  if (grantId === "secondary_vision") {
    return tx(lang, "Secondary Vision", "İkincil Görsel");
  }
  if (grantId === "backup_rescue") {
    return tx(lang, "Backup Rescue", "Yedek Kurtarma");
  }
  return grantId;
}

const STAGE_SHORT_TITLE_TR: Record<number, string> = {
  1: "Kasayı Fonla ve Tahsisleri Aç",
  2: "Ödeme A (0.12) Tamamlandı",
  3: "Ödeme B (0.10) Teslim Edildi",
  4: "Aynı Fatura Engellendi",
  5: "Şirket Sahibi Birincil Çifti Duraklatır",
  6: "Şirket Sahibi Birincil Tahsisi İptal Eder",
  7: "Şirket Sahibi Yedek Çifti Onaylar",
  8: "Yedek Ödeme C (0.10) Teslim",
  9: "Şirket Sahibi Görevi Kapatır",
};

const RADAR_LEVEL_TR: Record<string, string> = {
  READY: "HAZIR",
  DELIVERY_UNKNOWN: "TESLİMAT BELİRSİZ",
  CONTAINED_PAUSED: "DURAKLATILDI",
  UNLOCKED_RECOVERED: "KİLİT AÇILDI",
  BACKUP_APPROVED: "YEDEK ONAYLANDI",
  FAILOVER_DELIVERED: "YEDEK TESLİM EDİLDİ",
  CLOSED_RECLAIMED: "KAPATILDI · İADE EDİLDİ",
};

function localizeRadar(
  lang: Lang,
  radar: ReturnType<typeof computeRiskRadar>,
): { headline: string; detail: string; levelLabel: string } {
  if (lang !== "tr") {
    return {
      headline: radar.headline,
      detail: radar.detail,
      levelLabel: radar.level,
    };
  }
  const levelLabel = RADAR_LEVEL_TR[radar.level] ?? radar.level;
  if (radar.level === "CLOSED_RECLAIMED") {
    return {
      levelLabel,
      headline: "Görev kapatıldı — 0.68 USDC güvenle Şirket Sahibine iade edildi",
      detail:
        "1.00 fonlandı = 0.32 toplam harcama (2 doğrulanmış yerel şablon SVG çıktısı + 0.12 Ödendi·Teslimat Belirsiz) + Şirket Sahibine 0.68 gerçekleşen kapanış iadesi.",
    };
  }
  if (radar.level === "CONTAINED_PAUSED") {
    return {
      levelLabel,
      headline: `Birincil çift duraklatıldı — ${formatStroopsToDecimal(BigInt(radar.pausedReservedStroops))} USDC bloke tutuluyor (İADE EDİLMEDİ)`,
      detail:
        "revoke_pair, #21 PairNotApproved ile yeni Birincil harcamaları durdurur; Şirket Sahibi revoke() veya close() çağırana kadar 0.58 USDC tahsis bakiyesinde ayrılmış kalır.",
    };
  }
  if (radar.level === "FAILOVER_DELIVERED") {
    return {
      levelLabel,
      headline: "Yedek tedarikçi teslimatı tamamlandı — Çıktı #2 doğrulandı (0.10 USDC; kapanış bekliyor)",
      detail:
        "Aşama 8'de gerçekleşen iade 0.00 USDC'dir; Aşama 9'da Şirket Sahibi close() çağırdığında 0.68 USDC (0.48 kilidi açılmış + 0.20 İkincil) geri alınabilir.",
    };
  }
  if (radar.level === "BACKUP_APPROVED") {
    return {
      levelLabel,
      headline: "Şirket Sahibi yedek çifti onayladı ve Yönetici 0.10 Yedek Kurtarma tahsisi tanımladı",
      detail:
        "Şirket Sahibi approve_pair() ile (f402-research, f402-vendor-vision) çiftini yetkilendirdi; Yönetici kilidi açılmış rezervden 0.10 USDC tahsis ayırarak 0.48 USDC rezerv bıraktı.",
    };
  }
  if (radar.level === "UNLOCKED_RECOVERED") {
    return {
      levelLabel,
      headline: `Birincil tahsis iptal edildi — ${formatStroopsToDecimal(BigInt(radar.unlockedStroops))} USDC kasa rezervine açıldı`,
      detail:
        "Harcanmamış 0.58 USDC kilidi açılmış rezerve döndü; Şirket Sahibi approve_pair() çalıştırmadan Yönetici yedek çift atayamaz.",
    };
  }
  if (radar.level === "DELIVERY_UNKNOWN") {
    return {
      levelLabel,
      headline:
        radar.verifiedArtifactCount > 0
          ? "Ödeme A (0.12) teslimatı doğrulanmadı; Ödeme B (0.10) Çıktı #1'i teslim etti"
          : "Ödeme A (0.12) simüle defterde tamamlandı; teslimat doğrulanmadı",
      detail:
        "Yukarı akış teslimat hatası 0.12 USDC'yi Ödendi · Teslimat Belirsiz olarak bırakır; Aynı Fatura uzlaştırması 0.00 ek çekimle #16 döndürür.",
    };
  }
  return {
    levelLabel,
    headline: "Görev temiz şekilde fonlandı (2 çift arasında 1.00 USDC ayrıldı)",
    detail:
      "Birincil (0.70) ve İkincil (0.30), Şirket Sahibi çift izin listesi altında etkin; şu ana kadar 0.00 USDC harcandı.",
  };
}

const LEDGER_OP_TR: Record<string, { title: string; note?: string }> = {
  r9_approve_primary: {
    title: "Birincil çift onaylandı (f402-research -> f402-vendor-research)",
    note: "Şirket Sahibi, Birincil ajan-tedarikçi çiftini izin listesine ekledi.",
  },
  r9_approve_secondary: {
    title: "İkincil çift onaylandı (f402-vision -> f402-vendor-vision)",
    note: "Şirket Sahibi, İkincil ajan-tedarikçi çiftini izin listesine ekledi.",
  },
  r9_fund_1_00: {
    title: "Şirket Sahibi hazine kasasını 1.00 USDC ile fonladı",
    note: "MissionVault v2 kasasına 1.00 USDC (10.000.000 stroop) aktarıldı.",
  },
  r9_grant_primary: {
    title: "Yönetici Birincil Araştırma için 0.70 USDC ayırdı (işlem başı maks. 0.20)",
    note: "Birincil Araştırma harcama tahsisi 0.70 USDC tavan ve 0.20 USDC/işlem sınırıyla açıldı.",
  },
  r9_grant_secondary: {
    title: "Yönetici İkincil Görsel için 0.30 USDC ayırdı (işlem başı maks. 0.20)",
    note: "İkincil Görsel harcama tahsisi 0.30 USDC tavan ve 0.20 USDC/işlem sınırıyla açıldı.",
  },
  r9_pay_a_primary: {
    title: "Ödeme A: Birincil 0.12 USDC ödedi (yanıt/teslimat düştü)",
    note: "Birincil Araştırma tahsisinden 0.12 USDC tamamlandı; tedarikçi çıktısı hiç ulaşmadı (Ödendi · Teslimat Belirsiz olarak işaretlendi; kayıp veya teslim edildi sayılmaz).",
  },
  r9_pay_b_secondary: {
    title: "Ödeme B: İkincil 0.10 USDC ödedi ve Çıktı #1 teslim edildi",
    note: "İkincil Görsel üzerinden 0.10 USDC tamamlandı; Çıktı #1 yerel şablon SHA-256 ile doğrulandı.",
  },
  r9_reconcile_a_same_invoice: {
    title: "Aynı Fatura A ile uzlaştırma denemesi -> #16 InvoiceAlreadyPaid (0.00 çekim)",
    note: "Zincir üstü fatura tekilliği, Sözleşme #16 ile mükerrer 0.12 USDC çekimini engelledi; Ödeme A durumu Ödendi · Teslimat Belirsiz olarak kaldı.",
  },
  r9_pause_primary_pair: {
    title: "Şirket Sahibi revoke_pair ile birincil çifti duraklattı (0.58 bloke, İADE EDİLMEDİ)",
    note: "Çift onayı kapalıyken 0.58 USDC Birincil Araştırma üzerinde ayrılmış kalır; Birincil harcama yapamaz, kilidi açılmış/iade edilen 0.00 kalır.",
  },
  r9_revoke_primary_grant: {
    title: "Şirket Sahibi Birincil Araştırma tahsisini kalıcı iptal etti (0.58 -> kilidi açılmış)",
    note: "Harcanmamış 0.58 USDC, kilidi açılmış görev rezervine iade edildi.",
  },
  r9_unapproved_backup_probe: {
    title: "Onay öncesi Yedek Kurtarma tahsisi engellendi (#21 PairNotApproved)",
    note: "Yöneticinin, Şirket Sahibi approve_pair() olmadan kilidi açılmış 0.58 USDC'yi yeni bir (ajan, tedarikçi) çiftine yönlendiremeyeceğini kanıtlar.",
  },
  r9_approve_backup_pair: {
    title: "Şirket Sahibi yedek çifti onayladı (f402-research -> f402-vendor-vision)",
    note: "Şirket Sahibi, yedek tedarikçiye geçiş için (f402-research, f402-vendor-vision) çiftini onayladı.",
  },
  r9_grant_backup_rescue: {
    title: "Yönetici kilidi açılmış rezervden 0.10 USDC Yedek Kurtarma ayırdı (0.48 kaldı)",
    note: "Yedek Kurtarma tahsisi 0.10 USDC tavanla oluşturuldu; 0.48 USDC kilidi açılmış rezervde kaldı.",
  },
  r9_pay_backup_c: {
    title: "Yedek Ödeme C: 0.10 USDC tamamlandı ve Çıktı #2 teslim edildi",
    note: "Yedek Kurtarma tahsisiyle 0.10 USDC ödendi, Çıktı #2 doğrulandı ve tahsis bakiyesi tükendi.",
  },
  r9_owner_close: {
    title: "Şirket Sahibi close() çağırdı -> 0.68 USDC geri alındı (1.00 = 0.32 harcandı + 0.68 iade)",
    note: "0.48 kilidi açılmış rezerv + 0.20 harcanmamış İkincil bakiye = 0.68 USDC Şirket Sahibine iade edildi.",
  },
};

const BASELINE_TR: Record<string, { label: string; containment: string }> = {
  missionvault_v2: {
    label: "Float402 MissionVault v2 (Yerel Simülasyon)",
    containment:
      "Şirket Sahibi revoke_pair() duraklatma + revoke() kilit açma + çift izin listesi (#21) + Şirket Sahibi close()",
  },
  strong_idempotent_baseline: {
    label: "Güçlü Mükerrer İşlem Korumalı Uygulama Baz Çizgisi (Zincir Dışı Anahtarlı)",
    containment:
      "Yalnızca zincir dışı sunucu denetimi; ajan süreci sızarsa ortak cüzdan anahtarları açıkta kalır",
  },
  hypothetical_naive_retry: {
    label: "Varsayımsal Saf Yeniden Deneme (Zaman Aşımında Yeni Fatura)",
    containment:
      "YALNIZCA VARSAYIMSAL KARŞI-OLGU — istemci bağlantısı koptuğunda yeni fatura keserek mükerrer işlem korumasını ihlal ederse oluşacak +0.12 USDC mükerrer kaybı gösterir",
  },
};

function localizeProbeResult(
  lang: Lang,
  probe: RescueProbeResult,
  stage: number,
): { label: string; precondition: string | null; message: string; expectedRule: string } {
  if (lang !== "tr") {
    return {
      label: probe.label,
      precondition: probe.preconditionUnmet,
      message: probe.message,
      expectedRule: probe.expectedRuleAtCurrentStage,
    };
  }

  const labelMap: Record<RescueProbeId, string> = {
    duplicate_invoice_a: "Ödeme A Aynı Fatura Yoklaması (Öncelik Doğrulamalı)",
    paused_primary_pay: "Duraklatılmış Birincil Çiftten Harcama (0.05 USDC)",
    unapproved_backup_grant: "Yönetici Onaysız Yedek Çifte Tahsis Verir (0.10 USDC)",
    manager_close_attempt: "Yönetici Yetkisiz close() Dener",
  };

  let precondition: string | null = null;
  if (probe.preconditionUnmet) {
    if (probe.probeId === "duplicate_invoice_a") {
      precondition =
        "Aşama 1 ön koşulu: mükerrer fatura (#16) yoklaması için önce Aşama 2+ ile Fatura A'yı tamamlayın.";
    } else if (probe.probeId === "paused_primary_pay") {
      precondition =
        stage === 9
          ? "Görev Aşama 9'da zaten KAPALI; duraklatma sırasında #21 PairNotApproved yoklaması için Aşama 5'e geçin."
          : "#21 PairNotApproved yoklaması için Aşama 5'e (Birincil çift duraklatılmış, tahsis henüz kalıcı iptal edilmemiş) geçin.";
    } else if (probe.probeId === "unapproved_backup_grant") {
      precondition =
        stage === 9
          ? "Görev KAPALI; #21 PairNotApproved yoklaması için Aşama 6'ya (iptal sonrası, yedek onay öncesi) geçin."
          : "Yedek çift Aşama 7+'da zaten Şirket Sahibi tarafından onaylı; #21 PairNotApproved testi için Aşama 6'ya geçin.";
    } else if (probe.probeId === "manager_close_attempt") {
      precondition =
        "Görev Aşama 9'da zaten KAPALI; Yönetici close() yetki reddini yoklamak için Aşama 1–8'e geçin.";
    }
  }

  let expectedRule = probe.expectedRuleAtCurrentStage;
  if (precondition) {
    expectedRule = precondition;
  } else if (probe.probeId === "duplicate_invoice_a") {
    if (stage === 9) {
      expectedRule =
        "Aşama 9 Kapalı Görev kural önceliği: Sözleşme #4 MissionNotActive, #10 GrantRevoked ve #16 InvoiceAlreadyPaid öncesinde tetiklenir.";
    } else if (stage >= 6) {
      expectedRule =
        "Aşama 6–8 İptal Edilmiş Tahsis kural önceliği: Sözleşme #10 GrantRevoked, #16 InvoiceAlreadyPaid öncesinde tetiklenir.";
    } else if (stage === 5) {
      expectedRule =
        "Aşama 5 Duraklatılmış Çift kural önceliği: Sözleşme #21 PairNotApproved, #16 InvoiceAlreadyPaid öncesinde tetiklenir.";
    } else {
      expectedRule =
        "Aşama 2–4 Etkin Tahsis ve Çift: Sözleşme #16 InvoiceAlreadyPaid, 32 baytlık mükerrer Fatura A'yı 0.00 çekimle engeller.";
    }
  } else if (probe.probeId === "paused_primary_pay") {
    expectedRule = "Birincil çift duraklatılmışken beklenen hata: Sözleşme #21 PairNotApproved.";
  } else if (probe.probeId === "unapproved_backup_grant") {
    expectedRule = "Şirket Sahibi approve_pair() öncesinde beklenen hata: Sözleşme #21 PairNotApproved.";
  } else if (probe.probeId === "manager_close_attempt") {
    expectedRule = "Beklenen hata: LOCAL_WRONG_ACTOR (close() yalnızca Şirket Sahibi anahtarıyla çalışır).";
  }

  let message = precondition ?? probe.message;
  if (!precondition) {
    if (probe.contractErrorCode === 16) {
      message = "Fatura zaten ödendi (#16 InvoiceAlreadyPaid); 0.00 USDC ek çekim yapıldı.";
    } else if (probe.contractErrorCode === 21) {
      message = "Ajan-tedarikçi çifti Şirket Sahibi izin listesinde onaylı değil (#21 PairNotApproved).";
    } else if (probe.contractErrorCode === 10) {
      message = "Harcama tahsisi Şirket Sahibi tarafından kalıcı olarak iptal edildi (#10 GrantRevoked).";
    } else if (probe.contractErrorCode === 4) {
      message = "Görev kasası kapalı ve artık etkin değil (#4 MissionNotActive).";
    } else if (probe.localErrorCode === "LOCAL_WRONG_ACTOR") {
      message = "Yetkisiz imzalayan: close() işlemi yalnızca Şirket Sahibi hesabı tarafından çağrılabilir.";
    }
  }

  return {
    label: labelMap[probe.probeId] ?? probe.label,
    precondition,
    message,
    expectedRule,
  };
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
  const { lang, t } = useUiPreferences();
  const [session, setSession] = useState(() => createInitialRescueSession());
  const [probeResult, setProbeResult] = useState<RescueProbeResult | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [copyFeedbackState, setCopyFeedbackState] = useState<
    { kind: "copied"; stage: number; total: number } | { kind: "unavailable" } | null
  >(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  function setTransientCopyFeedback(
    next: { kind: "copied"; stage: number; total: number } | { kind: "unavailable" },
  ) {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    setCopyFeedbackState(next);
    copyTimerRef.current = setTimeout(() => {
      setCopyFeedbackState(null);
      copyTimerRef.current = null;
    }, 3000);
  }

  const radar = useMemo(() => computeRiskRadar(session), [session]);
  const radarView = useMemo(() => localizeRadar(lang, radar), [lang, radar]);
  const baselines = useMemo(() => computeRescueBaselineComparison(), []);
  const testnetPlan = useMemo(() => buildIsolatedTestnetRescuePlan(), []);

  function handleStageJump(stage: number) {
    setSession(runRescueToStage(stage));
    setProbeResult(null);
    setBrokenImages({});
    setCopyFeedbackState(null);
  }

  function handleAdvance() {
    setSession((prev) => advanceRescueStage(prev));
    setProbeResult(null);
    setBrokenImages({});
    setCopyFeedbackState(null);
  }

  function handleRunFull() {
    setSession(runRescueToStage(TOTAL_RESCUE_STAGES));
    setProbeResult(null);
    setBrokenImages({});
    setCopyFeedbackState(null);
  }

  function handleReset() {
    setSession(createInitialRescueSession());
    setProbeResult(null);
    setBrokenImages({});
    setCopyFeedbackState(null);
  }

  function handleProbe(probeId: RescueProbeId) {
    setProbeResult(runRescueGuardrailProbe(session, probeId));
  }

  async function handleCopyReport() {
    try {
      const json = serializeRescueReportJson(session);
      await navigator.clipboard.writeText(json);
      setTransientCopyFeedback({
        kind: "copied",
        stage: session.currentStage,
        total: session.totalStages,
      });
    } catch {
      setTransientCopyFeedback({ kind: "unavailable" });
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
  const localizedProbe = probeResult
    ? localizeProbeResult(lang, probeResult, session.currentStage)
    : null;
  const copyFeedback = copyFeedbackState
    ? copyFeedbackState.kind === "copied"
      ? t(
          `Copied Stage ${copyFeedbackState.stage}/${copyFeedbackState.total} Rescue JSON to clipboard.`,
          `Aşama ${copyFeedbackState.stage}/${copyFeedbackState.total} Kurtarma JSON raporu panoya kopyalandı.`,
        )
      : t(
          "Clipboard copy unavailable in this browser context; use Download Report JSON.",
          "Bu tarayıcı bağlamında pano kopyalama kullanılamıyor; Rapor JSON İndir düğmesini kullanın.",
        )
    : "";

  return (
    <div id="mission-rescue-root">
      <MissionShell
        active="rescue"
        rightSlot={
          <>
            <span className={s.simPill}>
              <span className={s.dot} aria-hidden="true" />
              {t(
                `LOCAL MISSIONVAULT V2 SIMULATION · STAGE ${session.currentStage}/${session.totalStages}`,
                `YEREL MISSIONVAULT V2 SİMÜLASYONU · AŞAMA ${session.currentStage}/${session.totalStages}`,
              )}
            </span>
            <Link className={s.contractChip} href="/panel#cfo-receipt">
              {t(
                "Historical 0.30/0.70 CFO Receipt →",
                "Geçmiş 0.30/0.70 CFO Makbuzu →",
              )}
            </Link>
          </>
        }
      />

      <main className={s.shell} id="main-content">
        <section
          className={s.simBanner}
          aria-label={t(
            "Simulation isolation and safety notice",
            "Simülasyon izolasyonu ve güvenlik bildirimi",
          )}
        >
          <div className={s.simBannerHead}>
            <p className={s.simBannerTitle}>
              {t(
                "Isolated Local Rescue Simulation (0.32 / 0.68) — Historical 0.30 / 0.70 Testnet Proof Unchanged",
                "İzole Yerel Kurtarma Simülasyonu (0.32 / 0.68) — Geçmiş 0.30 / 0.70 Testnet Kanıtı Değişmedi",
              )}
            </p>
            <span className={s.simLayerPill}>
              {t(
                "NO ON-CHAIN SPEND · MAINNET NO-GO",
                "ZİNCİR ÜSTÜ HARCAMA YOK · MAINNET KAPALI",
              )}
            </span>
          </div>
          <details className={s.detailsPanel} style={{ marginTop: "0.45rem" }}>
            <summary className={s.detailsSummary}>
              {t("Technical Scope & Isolation Details", "Teknik Kapsam ve İzolasyon Ayrıntıları")}
            </summary>
            <p className={s.simBannerBody} style={{ marginTop: "0.4rem" }}>
              {lang === "tr" ? (
                <>
                  Bu konsol, ortak <span className={s.mono}>policy-engine.mjs</span> MissionVault v2
                  modeli üzerinden yerel olarak deterministik bir{" "}
                  <span className={s.mono}>1.00 USDC</span> hazine kurtarma akışı çalıştırır (
                  <span className={s.mono}>0.32 / 0.68</span> yedek tedarikçiye geçiş senaryosu).
                  Kapanmış Testnet sözleşmesi (
                  <span className={s.mono}>
                    {RESCUE_CONTRACTS.HISTORICAL_V2_CONTRACT_ID.slice(0, 10)}...
                  </span>
                  ) ve doğrulanmış <span className={s.mono}>0.30 / 0.70</span> CFO makbuzu tamamen
                  ayrı tutulur. Bu senaryoyu Stellar Testnet üzerinde çalıştırmak için izole bir
                  kasa örneği dağıtımı ve açık Şirket Sahibi onayı gerekir.
                </>
              ) : (
                <>
                  This console runs a deterministic <span className={s.mono}>1.00 USDC</span>{" "}
                  treasury rescue sequence locally via the shared{" "}
                  <span className={s.mono}>policy-engine.mjs</span> MissionVault v2 model. The
                  closed Testnet contract (
                  <span className={s.mono}>
                    {RESCUE_CONTRACTS.HISTORICAL_V2_CONTRACT_ID.slice(0, 10)}...
                  </span>
                  ) and verified <span className={s.mono}>0.30 / 0.70</span> CFO receipt remain
                  completely separate. Launching this scenario on Stellar Testnet requires deploying
                  an isolated vault instance and explicit Owner approval.
                </>
              )}
            </p>
          </details>
        </section>

        <section
          className={s.hero}
          aria-label={t("Mission Rescue overview", "Görev Kurtarma genel bakış")}
        >
          <div className={s.heroCopy}>
            <p className={s.eyebrow}>
              {t(
                "Float402 Mission Rescue & Risk Radar · Vendor Failover",
                "Float402 Görev Kurtarma ve Risk Radarı · Yedek Tedarikçiye Geçiş",
              )}
            </p>
            <h1 className={s.heroTitle}>
              {t("Mission Rescue & Risk Radar", "Görev Kurtarma ve Risk Radarı")}
            </h1>
            <p className={s.heroSub}>
              {lang === "tr" ? (
                <>
                  Doğrulanmamış teslimat yolunu{" "}
                  <strong>tedarikçi / teslimat yolu yedeklemesi</strong> ile sınırlandırın (aynı{" "}
                  <span className={s.mono}>f402-research</span> çalışan imzalayıcısını Şirket Sahibi
                  onaylı <span className={s.mono}>f402-vendor-vision</span> tedarikçisine yönlendirir
                  — çalışan anahtarının çevrimdışı kaybını kapsamaz). Şirket Sahibi{" "}
                  <span className={s.mono}>approve_pair()</span> yalnızca çift ilişkisini
                  yetkilendirir; Yönetici <span className={s.mono}>grant()</span> ise{" "}
                  <span className={s.mono}>0.10 USDC</span> tavanını belirler; kapanışta{" "}
                  <strong>0.68 USDC</strong> geri alınır.
                </>
              ) : (
                <>
                  Contain an unconfirmed delivery path via{" "}
                  <strong>vendor / delivery-path failover</strong> (re-routing the same{" "}
                  <span className={s.mono}>f402-research</span> worker signer to Owner-approved{" "}
                  <span className={s.mono}>f402-vendor-vision</span> — does not cover worker-key
                  offline loss). Owner <span className={s.mono}>approve_pair()</span> authorizes the
                  pair relationship only while Manager <span className={s.mono}>grant()</span> sets
                  the <span className={s.mono}>0.10 USDC</span> cap; close reclaims{" "}
                  <strong>0.68 USDC</strong>.
                </>
              )}
            </p>
          </div>
          <div className={s.actionsRow}>
            <button
              type="button"
              className={`${s.btn} ${s.btnPrimary}`}
              onClick={handleAdvance}
              disabled={session.currentStage >= TOTAL_RESCUE_STAGES}
            >
              {t(
                `Next Stage (${Math.min(TOTAL_RESCUE_STAGES, session.currentStage + 1)}/9)`,
                `Sonraki Aşama (${Math.min(TOTAL_RESCUE_STAGES, session.currentStage + 1)}/9)`,
              )}
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnLime}`}
              onClick={handleRunFull}
              disabled={session.currentStage === TOTAL_RESCUE_STAGES}
            >
              {t("Run Full 9-Stage Rescue", "9 Aşamayı Tam Çalıştır")}
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnOutline}`}
              onClick={handleReset}
            >
              {t("Reset to Stage 1", "Aşama 1'e Sıfırla")}
            </button>
          </div>
        </section>

        {/* STEPPER + RISK RADAR */}
        <section className={s.sectionCard} aria-labelledby="radar-heading">
          <div className={s.bandHeader}>
            <h2 id="radar-heading" className={s.bandTitle}>
              {t(
                "9-Stage Rescue Progression & Risk Radar",
                "9 Aşamalı Kurtarma Akışı ve Risk Radarı",
              )}
            </h2>
            <span className={s.bandMeta}>
              {radar.invariantOk
                ? t(
                    "Invariant: EXACT (funded == spent + unlocked + allocated + refunded)",
                    "Muhasebe Dengesi: TAM EŞİT (fonlanan == harcanan + kilidi açılmış + ayrılmış + iade)",
                  )
                : t("Invariant: VIOLATED", "Muhasebe Dengesi: İHLAL EDİLDİ")}
            </span>
          </div>

          <ol
            className={s.stepperList}
            aria-label={t("Mission rescue 9 stages", "Görev kurtarma 9 aşaması")}
          >
            {RESCUE_STAGE_DEFINITIONS.map((def) => {
              const isCurrent = def.stage === session.currentStage;
              const isDone = def.stage < session.currentStage;
              const cls = isCurrent
                ? `${s.stepBtn} ${s.stepBtnCurrent}`
                : isDone
                  ? `${s.stepBtn} ${s.stepBtnDone}`
                  : s.stepBtn;
              const shortTitle =
                lang === "tr"
                  ? (STAGE_SHORT_TITLE_TR[def.stage] ?? def.title)
                  : def.title.split("—")[0].split("(")[0].trim();
              return (
                <li key={def.stage}>
                  <button
                    type="button"
                    className={cls}
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => handleStageJump(def.stage)}
                  >
                    <span>{t(`Stage ${def.stage}`, `Aşama ${def.stage}`)}</span>
                    <span>{shortTitle}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className={s.liveStatusBanner} role="status" aria-live="polite">
            <div>
              <p className={s.liveStatusHeadline}>
                {t(`Stage ${session.currentStage}/9`, `Aşama ${session.currentStage}/9`)} ·{" "}
                {radarView.headline}
              </p>
              <p className={s.liveStatusText}>{radarView.detail}</p>
            </div>
            <div>
              <span className={s.badge} style={{ background: "#17435A", color: "#C9F158" }}>
                {t(`Radar: ${radarView.levelLabel}`, `Radar: ${radarView.levelLabel}`)}
              </span>
            </div>
          </div>

          <div className={s.kpiGrid} style={{ marginTop: "1rem" }}>
            <div className={s.kpiCard}>
              <div className={s.kpiLabel}>{t("Funded Treasury", "Fonlanan Hazine")}</div>
              <div className={s.kpiValue} data-testid="kpi-funded">{usdc(radar.fundedStroops)}</div>
              <div className={s.kpiHint}>{radar.fundedStroops} stroops</div>
            </div>
            <div className={s.kpiCard}>
              <div className={s.kpiLabel}>{t("Total Settled Spend", "Tamamlanan Toplam Harcama")}</div>
              <div className={s.kpiValue} data-testid="kpi-spent">{usdc(radar.spentStroops)}</div>
              <div className={s.kpiHint} data-testid="kpi-payment-counts">
                {t(
                  `${session.paymentStats.settledPaymentCount} settled · ${session.paymentStats.attemptedPaymentCount} attempted · ${radar.verifiedArtifactCount} SVG`,
                  `${session.paymentStats.settledPaymentCount} tamamlandı · ${session.paymentStats.attemptedPaymentCount} denendi · ${radar.verifiedArtifactCount} SVG`,
                )}
              </div>
            </div>
            <div className={BigInt(radar.pausedReservedStroops) > 0n ? `${s.kpiCard} ${s.kpiCardWarn}` : s.kpiCard}>
              <div className={s.kpiLabel}>
                {t("Paused (Blocked, Not Refunded)", "Duraklatıldı (Bloke, İade Edilmedi)")}
              </div>
              <div className={s.kpiValue} data-testid="kpi-paused-reserved">{usdc(radar.pausedReservedStroops)}</div>
              <div className={s.kpiHint}>
                {BigInt(radar.pausedReservedStroops) > 0n
                  ? t("Pair revoked; awaits grant revoke()", "Çift iptal edildi; tahsis revoke() bekliyor")
                  : t("None paused", "Duraklatılan yok")}
              </div>
            </div>
            <div className={s.kpiCard}>
              <div className={s.kpiLabel}>
                {t("Cumulative Eligible Active", "Toplam Harcanabilir Etkin")}
              </div>
              <div className={s.kpiValue} data-testid="kpi-spendable">{usdc(radar.cumulativeEligibleStroops)}</div>
              <div className={s.kpiHint} data-testid="kpi-single-tx-ceiling">
                {t(
                  `Single-tx max ceiling: ${usdc(radar.maxSinglePaymentEligibleStroops)}`,
                  `Tek işlem tavanı: ${usdc(radar.maxSinglePaymentEligibleStroops)}`,
                )}
              </div>
            </div>
            <div className={s.kpiCard}>
              <div className={s.kpiLabel}>{t("Unlocked Vault Reserve", "Kilidi Açılmış Kasa Rezervi")}</div>
              <div className={s.kpiValue} data-testid="kpi-unlocked">{usdc(radar.unlockedStroops)}</div>
              <div className={s.kpiHint}>
                {t(
                  `Projected reclaimable at close: ${usdc(radar.projectedReclaimableStroops)}`,
                  `Kapanışta geri alınabilir: ${usdc(radar.projectedReclaimableStroops)}`,
                )}
              </div>
            </div>
            <div className={BigInt(radar.refundedStroops) > 0n ? `${s.kpiCard} ${s.kpiCardOk}` : s.kpiCard}>
              <div className={s.kpiLabel}>
                {t("Actual Refunded to Owner", "Şirket Sahibine Gerçekleşen İade")}
              </div>
              <div className={s.kpiValue} data-testid="kpi-refunded">{usdc(radar.refundedStroops)}</div>
              <div className={s.kpiHint}>
                {session.vault.status === 2
                  ? t(
                      `${radar.refundedStroops} stroops realized via close()`,
                      `close() ile ${radar.refundedStroops} stroop iade edildi`,
                    )
                  : t(
                      `Stage 9 close pending · Projected ${usdc(radar.projectedReclaimableStroops)}`,
                      `Aşama 9 kapanışı bekliyor · Öngörülen ${usdc(radar.projectedReclaimableStroops)}`,
                    )}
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
                  {t(
                    "Stage 9 Realized Simulated Close Report — 0.68 USDC Returned to Owner",
                    "Aşama 9 Gerçekleşen Simülasyon Kapanış Raporu — 0.68 USDC Şirket Sahibine İade Edildi",
                  )}
                </p>
                <p className={s.liveStatusText} style={{ color: "#0A2E40" }}>
                  {t(
                    "Actual close completed separately from Stage 8 Artifact #2 (whose template bytes and SHA-256 remain unchanged). Final simulated ledger: 1.00 funded = 0.32 spent + 0.68 refunded.",
                    "Gerçek kapanış, Aşama 8 Çıktı #2'den ayrı tamamlandı (şablon baytları ve SHA-256 özeti değişmedi). Nihai simüle defter: 1.00 fonlandı = 0.32 harcandı + 0.68 iade edildi.",
                  )}
                </p>
              </div>
            </div>
          ) : null}
        </section>

        {/* 3-GRANT CONTAINMENT */}
        <section className={s.sectionCard} aria-labelledby="grants-heading">
          <div className={s.bandHeader}>
            <h2 id="grants-heading" className={s.bandTitle}>
              {t(
                "Grant Containment & Backup Failover State",
                "Tahsis Sınırlandırma ve Yedek Tedarikçiye Geçiş Durumu",
              )}
            </h2>
            <span className={s.bandMeta}>
              {t(
                "Pair allowlist & per-grant caps enforced by MissionVault v2 model",
                "Çift izin listesi ve tahsis tavanları MissionVault v2 modeliyle uygulanır",
              )}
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

              let statusText = t("ACTIVE · SPENDABLE", "ETKİN · HARCANABİLİR");
              let badgeCls = `${s.badge} ${s.badgeOk}`;
              if (session.vault.status === 2) {
                statusText = isExhausted
                  ? t("EXHAUSTED (0.00)", "TÜKENDİ (0.00)")
                  : isRevoked
                    ? t("REVOKED", "İPTAL EDİLDİ")
                    : t("CLOSED · SWEPT", "KAPATILDI · İADE");
                badgeCls = `${s.badge} ${s.badgeInk}`;
              } else if (isPaused) {
                statusText = t("PAUSED · BLOCKED (NOT REFUNDED)", "DURAKLATILDI · ENGELLENDİ");
                badgeCls = `${s.badge} ${s.badgeWarn}`;
              } else if (isRevoked) {
                statusText = t("REVOKED -> UNLOCKED", "İPTAL -> KİLİT AÇILDI");
                badgeCls = `${s.badge} ${s.badgeBrake}`;
              } else if (isExhausted) {
                statusText = t("EXHAUSTED", "TÜKENDİ");
                badgeCls = `${s.badge} ${s.badgeOk}`;
              }

              return (
                <article key={grant.grantId} className={cardCls} data-testid={`grant-card-${grant.grantId}`}>
                  <div className={s.grantHeaderRow}>
                    <h3 className={s.grantName}>{formatGrantHeading(grant.grantId, lang)}</h3>
                    <span className={badgeCls}>{statusText}</span>
                  </div>
                  <div className={s.mono} style={{ fontSize: "0.78rem" }}>
                    {t("Agent", "Ajan")} {grant.agent.slice(0, 8)}... → {t("Vendor", "Tedarikçi")}{" "}
                    {grant.vendor.slice(0, 8)}...
                  </div>
                  <div style={{ fontSize: "0.85rem" }}>
                    {t("Cap:", "Tavan:")} <strong className={s.mono}>{usdc(grant.cap)}</strong> ·{" "}
                    {t("Spent:", "Harcanan:")}{" "}
                    <strong className={s.mono}>{usdc(grant.spent)}</strong> ·{" "}
                    {t("Remaining:", "Kalan:")}{" "}
                    <strong className={s.mono}>{usdc(grant.remaining)}</strong>
                  </div>
                  <div style={{ fontSize: "0.76rem", color: "var(--text-2)" }}>
                    {t("Pair Approved:", "Çift Onaylı:")}{" "}
                    <strong>
                      {grant.pairApproved
                        ? t("YES", "EVET")
                        : t("NO (#21 blocks pay/grant)", "HAYIR (#21 pay/grant engeller)")}
                    </strong>{" "}
                    · {t("Max/Tx:", "Maks./İşlem:")}{" "}
                    <span className={s.mono}>{usdc(grant.maxPerPayment)}</span>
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
              {t(
                "Deliverables & Evidence-Layer Separation",
                "Çıktılar ve Kanıt Katmanı Ayrımı",
              )}
            </h2>
            <span className={s.bandMeta}>
              {t(
                `Local Template SVGs: ${radar.verifiedArtifactCount} / 2 · External Vendor Delivery / On-Chain Receipt: Separate`,
                `Yerel Şablon SVG: ${radar.verifiedArtifactCount} / 2 · Harici Tedarikçi Teslimatı / Zincir Üstü Makbuz: Ayrı`,
              )}
            </span>
          </div>
          <p style={{ marginTop: 0, fontSize: "0.82rem", color: "var(--text-2)" }}>
            {lang === "tr" ? (
              <>
                Yerel olarak üretilen şablon SVG&apos;ler ve SHA-256 özetleri yalnızca bu simülasyon
                içindeki şablon bayt bütünlüğünü kanıtlar — tarayıcı{" "}
                <span className={s.mono}>&lt;img&gt;</span> çözümleme durumu, harici tedarikçi API
                teslimatı ve gerçek Stellar Testnet makbuzlarından ayrıdır.
              </>
            ) : (
              <>
                Local generated template SVGs and SHA-256 digests prove template byte integrity
                inside this simulation only — separate from browser{" "}
                <span className={s.mono}>&lt;img&gt;</span> decode status, external vendor API
                delivery, and real Stellar Testnet receipts.
              </>
            )}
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
                <h3 className={s.grantName}>
                  {t("Payment A · Primary Research", "Ödeme A · Birincil Araştırma")}
                </h3>
                <span className={payADeliverable ? `${s.badge} ${s.badgeWarn}` : s.badge}>
                  {payADeliverable
                    ? t("PAID · DELIVERY UNKNOWN", "ÖDENDİ · TESLİMAT BELİRSİZ")
                    : t("PENDING STAGE 2", "AŞAMA 2 BEKLENİYOR")}
                </span>
              </div>
              {payADeliverable ? (
                <>
                  <p style={{ margin: 0, fontSize: "0.84rem" }}>
                    {t("Settled:", "Tamamlandı:")}{" "}
                    <strong className={s.mono}>{usdc(payADeliverable.amountStroops)}</strong> ·{" "}
                    {t("Artifact:", "Çıktı:")}{" "}
                    <strong>{t("None received", "Alınmadı")}</strong>
                  </p>
                  <p style={{ margin: 0, fontSize: "0.8rem", color: "#5c3500" }}>
                    {t(
                      payADeliverable.truthNotice,
                      "0.12 USDC ödemesi defter geçmişinde tamamlandı; çıktı teslimatı tamamlanmadı. Teslim edildi olarak iddia edilmez ve çalındı/kayıp olarak yanlış sınıflandırılmaz.",
                    )}
                  </p>
                </>
              ) : (
                <p style={{ margin: 0, fontSize: "0.84rem", color: "var(--muted)" }}>
                  {t(
                    "Advance to Stage 2 to observe an unconfirmed upstream delivery on 0.12 USDC.",
                    "0.12 USDC üzerinde doğrulanmamış yukarı akış teslimatını gözlemlemek için Aşama 2'ye ilerleyin.",
                  )}
                </p>
              )}
            </article>

            {[
              {
                titleEn: "Payment B · Secondary Vision",
                titleTr: "Ödeme B · İkincil Görsel",
                record: payBDeliverable,
                stageLabelEn: "Stage 3",
                stageLabelTr: "Aşama 3",
                stageTargetTr: "Aşama 3'e",
              },
              {
                titleEn: "Payment C · Backup Rescue",
                titleTr: "Ödeme C · Yedek Kurtarma",
                record: payCDeliverable,
                stageLabelEn: "Stage 8",
                stageLabelTr: "Aşama 8",
                stageTargetTr: "Aşama 8'e",
              },
            ].map((slot) => {
              const art = slot.record?.artifact ?? null;
              const isBroken = art ? Boolean(brokenImages[art.artifactId]) : false;
              const slotTitle = tx(lang, slot.titleEn, slot.titleTr);
              return (
                <article
                  key={slot.titleEn}
                  className={
                    art && !isBroken
                      ? `${s.deliverableCard} ${s.deliverableVerified}`
                      : s.deliverableCard
                  }
                  data-testid={`deliverable-${slot.record?.id ?? slot.stageLabelEn}`}
                >
                  <div className={s.grantHeaderRow}>
                    <h3 className={s.grantName}>{slotTitle}</h3>
                    <span className={art ? `${s.badge} ${s.badgeOk}` : s.badge}>
                      {art
                        ? t("TEMPLATE HASH VERIFIED", "ŞABLON ÖZETİ DOĞRULANDI")
                        : t(
                            `PENDING ${slot.stageLabelEn.toUpperCase()}`,
                            `${slot.stageLabelTr.toUpperCase()} BEKLENİYOR`,
                          )}
                    </span>
                    {art ? (
                      <span
                        className={isBroken ? `${s.badge} ${s.badgeBrake}` : `${s.badge} ${s.badgeOk}`}
                        data-testid={`preview-status-${slot.record?.id ?? slot.stageLabelEn}`}
                      >
                        {isBroken
                          ? t("PREVIEW DECODE FAILED", "ÖNİZLEME ÇÖZÜLEMEDİ")
                          : t("PREVIEW DECODED", "ÖNİZLEME ÇÖZÜLDÜ")}
                      </span>
                    ) : null}
                  </div>
                  {art && slot.record ? (
                    <>
                      <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--text-2)" }}>
                        {t(
                          "Scope: Local template bytes/hash verified · External vendor delivery: NO · On-chain receipt: NO",
                          "Kapsam: Yerel şablon bayt/özeti doğrulandı · Harici tedarikçi teslimatı: HAYIR · Zincir üstü makbuz: HAYIR",
                        )}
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
                          {t(`Download SVG (${art.artifactId})`, `SVG İndir (${art.artifactId})`)}
                        </button>
                      </div>
                    </>
                  ) : (
                    <p style={{ margin: 0, fontSize: "0.84rem", color: "var(--muted)" }}>
                      {t(
                        `Advance to ${slot.stageLabelEn} to settle 0.10 USDC and verify this SVG artifact.`,
                        `0.10 USDC ödemeyi tamamlamak ve bu SVG çıktısını doğrulamak için ${slot.stageTargetTr} ilerleyin.`,
                      )}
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
              {t(
                "Non-Mutating Policy & Authorization Probes (0.00 USDC Debit)",
                "Durum Değiştirmeyen Kural ve Yetki Yoklamaları (0.00 USDC Çekim)",
              )}
            </h2>
            <span className={s.bandMeta}>
              {t(
                "Evaluated against current stage vault state",
                "Mevcut aşamadaki kasa durumuna göre değerlendirilir",
              )}
            </span>
          </div>

          <div className={s.probeGrid}>
            <button
              type="button"
              className={s.probeBtn}
              onClick={() => handleProbe("duplicate_invoice_a")}
            >
              {t(
                "1. Probe Duplicate Invoice A (#16 at Stages 2–4; #21/#10/#4 later)",
                "1. Mükerrer Fatura A Yoklaması (Aşama 2–4'te #16; sonra #21/#10/#4)",
              )}
            </button>
            <button
              type="button"
              className={s.probeBtn}
              onClick={() => handleProbe("paused_primary_pay")}
            >
              {t(
                "2. Spend While Primary Pair Paused → Contract #21 PairNotApproved",
                "2. Birincil Çift Duraklatılmışken Harca → Sözleşme #21 PairNotApproved",
              )}
            </button>
            <button
              type="button"
              className={s.probeBtn}
              onClick={() => handleProbe("unapproved_backup_grant")}
            >
              {t(
                "3. Grant Unapproved Backup Pair → Contract #21 PairNotApproved",
                "3. Onaysız Yedek Çifte Tahsis Ver → Sözleşme #21 PairNotApproved",
              )}
            </button>
            <button
              type="button"
              className={s.probeBtn}
              onClick={() => handleProbe("manager_close_attempt")}
            >
              {t(
                "4. Manager Attempts Unauthorized close() → LOCAL_WRONG_ACTOR",
                "4. Yönetici Yetkisiz close() Dener → LOCAL_WRONG_ACTOR",
              )}
            </button>
          </div>

          {probeResult && localizedProbe ? (
            <div
              className={probeResult.preconditionUnmet ? `${s.probeBox} ${s.probeBoxWarn}` : s.probeBox}
              role="status"
              data-testid="rescue-probe-result"
            >
              <strong>{localizedProbe.label}:</strong>{" "}
              {localizedProbe.precondition
                ? t(
                    `PRECONDITION NOTICE — ${localizedProbe.precondition}`,
                    `ÖN KOŞUL BİLDİRİMİ — ${localizedProbe.precondition}`,
                  )
                : probeResult.contractErrorCode !== null
                  ? t(
                      `BLOCKED (${probeResult.errorKind} #${probeResult.contractErrorCode} ${probeResult.contractErrorName}) · Debit ${usdc(probeResult.debitStroops)} — ${localizedProbe.message}`,
                      `ENGELLENDİ (${probeResult.errorKind} #${probeResult.contractErrorCode} ${probeResult.contractErrorName}) · Çekim ${usdc(probeResult.debitStroops)} — ${localizedProbe.message}`,
                    )
                  : t(
                      `BLOCKED (${probeResult.localErrorCode}) · Debit ${usdc(probeResult.debitStroops)} — ${localizedProbe.message}`,
                      `ENGELLENDİ (${probeResult.localErrorCode}) · Çekim ${usdc(probeResult.debitStroops)} — ${localizedProbe.message}`,
                    )}
              <div style={{ marginTop: "0.3rem", fontSize: "0.78rem" }}>
                {t(
                  `Rule at current stage: ${localizedProbe.expectedRule} · ObservedAt ${probeResult.observedAt}`,
                  `Mevcut aşamadaki kural: ${localizedProbe.expectedRule} · Zaman ${probeResult.observedAt}`,
                )}
              </div>
            </div>
          ) : null}
        </section>

        {/* AUDIT LEDGER TABLE */}
        <section className={s.sectionCard} aria-labelledby="ledger-heading">
          <div className={s.bandHeader}>
            <h2 id="ledger-heading" className={s.bandTitle}>
              {t(
                "Stage-by-Stage Treasury Invariant Ledger",
                "Aşama Aşama Hazine Muhasebe Defteri",
              )}
            </h2>
            <span className={s.bandMeta}>
              {t(
                `${session.ledger.length} recorded state transitions`,
                `${session.ledger.length} kayıtlı durum geçişi`,
              )}
            </span>
          </div>

          <div className={s.tableWrap}>
            <table className={s.dataTable}>
              <caption>
                {t(
                  "Every accepted and blocked transition with stroop-exact funded / spent / unlocked / allocated / refunded accounting",
                  "Stroop hassasiyetinde fonlanan / harcanan / kilidi açılmış / ayrılmış / iade muhasebesiyle kabul edilen ve engellenen tüm geçişler",
                )}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("Stage", "Aşama")}</th>
                  <th scope="col">{t("Operation", "İşlem")}</th>
                  <th scope="col">{t("Actor", "Aktör")}</th>
                  <th scope="col">{t("Outcome", "Sonuç")}</th>
                  <th scope="col">{t("Debit", "Çekim")}</th>
                  <th scope="col">{t("Spent", "Harcanan")}</th>
                  <th scope="col">{t("Unlocked", "Açık")}</th>
                  <th scope="col">{t("Allocated", "Ayrılan")}</th>
                  <th scope="col">{t("Refunded", "İade")}</th>
                </tr>
              </thead>
              <tbody>
                {session.ledger.map((row) => {
                  const localizedRow = lang === "tr" ? LEDGER_OP_TR[row.opId] : undefined;
                  return (
                    <tr key={row.opId}>
                      <td className={s.mono}>{row.stage}</td>
                      <td>
                        <strong>{localizedRow?.title ?? row.title}</strong>
                        <div style={{ fontSize: "0.75rem", color: "var(--text-2)" }}>
                          {localizedRow?.note ?? row.note}
                        </div>
                      </td>
                      <td className={s.mono}>{row.actorAlias}</td>
                      <td>
                        {row.outcome === "ACCEPTED" ? (
                          <span className={`${s.badge} ${s.badgeOk}`}>
                            {t("ACCEPTED", "KABUL EDİLDİ")}
                          </span>
                        ) : (
                          <span className={`${s.badge} ${s.badgeBrake}`}>
                            {t("BLOCKED", "ENGELLENDİ")}{" "}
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
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* HONEST BASELINE COMPARISON */}
        <section className={s.sectionCard} aria-labelledby="baselines-heading">
          <div className={s.bandHeader}>
            <h2 id="baselines-heading" className={s.bandTitle}>
              {t("Honest Baseline Comparison", "Dürüst Baz Çizgisi Karşılaştırması")}
            </h2>
            <span className={s.bandMeta}>
              {t("Zero inflated savings claim", "Şişirilmiş tasarruf iddiası yok")}
            </span>
          </div>
          <p style={{ marginTop: 0, fontSize: "0.86rem", color: "var(--text-2)" }}>
            {t(
              baselines.comparisonNote,
              "Dürüst karşılaştırma: doğru uygulanmış bir mükerrer işlem korumalı baz çizgisi zaten Fatura A'nın iki kez tahsil edilmesini önler (0.32 USDC harcama, MissionVault v2'ye göre 0.00 harcama farkı). MissionVault v2; zincir üstü sınırlandırma (revoke_pair duraklatma ve revoke kilit açma), Şirket Sahibi onaylı yedek tedarikçiye geçiş (#21) ve güven gerektirmeyen Şirket Sahibi close() saklaması ile ayrışır.",
            )}
          </p>

          <div className={s.tableWrap}>
            <table className={s.dataTable}>
              <caption>
                {t(
                  "MissionVault v2 vs strong idempotent app baseline vs clearly labeled hypothetical naive retry counterfactual",
                  "MissionVault v2, güçlü mükerrer işlem korumalı uygulama baz çizgisi ve açıkça etiketlenmiş varsayımsal saf yeniden deneme karşılaştırması",
                )}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("Model", "Model")}</th>
                  <th scope="col">{t("Funded", "Fonlanan")}</th>
                  <th scope="col">{t("Spent", "Harcanan")}</th>
                  <th scope="col">{t("Refunded", "İade")}</th>
                  <th scope="col">{t("Spend Delta vs Vault", "Kasaya Göre Fark")}</th>
                  <th scope="col">{t("Containment & Classification", "Sınırlandırma ve Sınıflandırma")}</th>
                </tr>
              </thead>
              <tbody>
                {[
                  baselines.missionVaultV2,
                  baselines.strongIdempotentBaseline,
                  baselines.hypotheticalNaiveRetry,
                ].map((row) => {
                  const localizedBaseline = lang === "tr" ? BASELINE_TR[row.id] : undefined;
                  return (
                    <tr key={row.id}>
                      <td>
                        <strong>{localizedBaseline?.label ?? row.label}</strong>
                        {row.hypotheticalCounterfactual ? (
                          <div style={{ marginTop: "0.25rem" }}>
                            <span className={`${s.badge} ${s.badgeWarn}`}>
                              {t(
                                "HYPOTHETICAL COUNTERFACTUAL ONLY",
                                "YALNIZCA VARSAYIMSAL KARŞI-OLGU",
                              )}
                            </span>
                          </div>
                        ) : null}
                      </td>
                      <td className={s.mono}>{usdc(row.fundedStroops)}</td>
                      <td className={s.mono}>{usdc(row.spentStroops)}</td>
                      <td className={s.mono}>{usdc(row.refundedStroops)}</td>
                      <td className={s.mono}>+{usdc(row.deltaSpendVsMissionVaultStroops)}</td>
                      <td style={{ fontSize: "0.8rem" }}>
                        {localizedBaseline?.containment ?? row.onChainContainment}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* ISOLATED TESTNET PLAN & EXPORTS */}
        <section className={s.sectionCard} aria-labelledby="plan-heading">
          <div className={s.bandHeader}>
            <h2 id="plan-heading" className={s.bandTitle}>
              {t(
                "Isolated Testnet Instance Plan & Verified Exports",
                "İzole Testnet Örnek Planı ve Doğrulanmış Dışa Aktarımlar",
              )}
            </h2>
            <span className={s.bandMeta}>
              {t(
                `WASM ${testnetPlan.frozenWasmSha256.slice(0, 12)}... · Historical v2 untouched`,
                `WASM ${testnetPlan.frozenWasmSha256.slice(0, 12)}... · Geçmiş v2 değişmedi`,
              )}
            </span>
          </div>

          <div className={s.actionsRow}>
            <button
              type="button"
              className={`${s.btn} ${s.btnPrimary}`}
              onClick={handleCopyReport}
            >
              {t("Copy Rescue Report JSON", "Kurtarma Raporu JSON Kopyala")}
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnOutline}`}
              onClick={handleDownloadReport}
            >
              {t("Download Rescue Report JSON", "Kurtarma Raporu JSON İndir")}
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnOutline}`}
              onClick={() => handleDownloadManifest(1)}
            >
              {t("Download Phase 1 Manifest", "Faz 1 Manifesti İndir")}
            </button>
            <button
              type="button"
              className={`${s.btn} ${s.btnOutline}`}
              onClick={() => handleDownloadManifest(2)}
            >
              {t("Download Phase 2 Manifest", "Faz 2 Manifesti İndir")}
            </button>
          </div>

          {copyFeedback ? (
            <p role="status" style={{ marginTop: "0.65rem", fontSize: "0.84rem", fontWeight: 700 }}>
              {copyFeedback}
            </p>
          ) : null}

          <details className={s.detailsPanel}>
            <summary className={s.detailsSummary}>
              {t(
                "Inspect Offline Template Plan (Example Contract Not Deployed · Zero Live Execution Authority)",
                "Çevrimdışı Şablon Planını İncele (Örnek Sözleşme Dağıtılmadı · Canlı Yürütme Yetkisi Yok)",
              )}
            </summary>
            <p style={{ fontSize: "0.84rem", color: "var(--text-2)" }}>
              {lang === "tr" ? (
                <>
                  <strong>Yalnızca Çevrimdışı Şablon Planlaması:</strong> Örnek hedef sözleşme{" "}
                  <span className={s.mono}>{testnetPlan.plannedContractId}</span> zincir üstünde
                  dağıtılmamıştır ve sıfır canlı yürütme yetkisi verir. Faz 2&apos;yi yeni/boş bir
                  kasaya karşı tek başına çalıştırmak <span className={s.mono}>ok: false</span>{" "}
                  döndürür — Faz 2, tam Aşama 6 temel durumunu gerektirir (0.22 harcanmış / 0.58
                  kilidi açılmış / 0.20 İkincil kalan, birincil iptal + çift devre dışı, Fatura A ve
                  B ödenmiş). Dondurulmuş WASM SHA-256{" "}
                  <span className={s.mono}>{testnetPlan.frozenWasmSha256}</span> sıfır Rust
                  değişikliğiyle yeniden kullanılır; kapanmış geçmiş v2{" "}
                  <span className={s.mono}>{testnetPlan.historicalV2ContractId}</span> dokunulmadan
                  kalır (bkz. <span className={s.mono}>docs/R9-TESTNET-CHECKLIST.md</span>).
                </>
              ) : (
                <>
                  <strong>Offline Template Planning Only:</strong> Example target contract{" "}
                  <span className={s.mono}>{testnetPlan.plannedContractId}</span> is NOT deployed
                  on-chain and grants zero live execution authority. Running Phase 2 standalone
                  against a fresh/empty vault returns <span className={s.mono}>ok: false</span> —
                  Phase 2 requires the exact Stage 6 keystone (0.22 spent / 0.58 unlocked / 0.20
                  secondary remaining, primary revoked + pair disabled, Invoices A &amp; B paid).
                  Reuses frozen WASM SHA-256{" "}
                  <span className={s.mono}>{testnetPlan.frozenWasmSha256}</span> with zero Rust
                  changes; closed historical v2{" "}
                  <span className={s.mono}>{testnetPlan.historicalV2ContractId}</span> stays
                  untouched (see <span className={s.mono}>docs/R9-TESTNET-CHECKLIST.md</span>).
                </>
              )}
            </p>
            <pre className={s.codeBlock} tabIndex={0}>
              <code>
                {t(
                  `# Phase 1 offline preflight (exits 0 with ok: true):\nnpm run --silent sdk:plan -- --manifest float402-r9-phase1-allocation-manifest.json --offline --json\n\n# Standalone Phase 2 against empty vault returns ok: false until Stage 6 keystone state is active`,
                  `# Faz 1 çevrimdışı ön kontrol (ok: true ile 0 döner):\nnpm run --silent sdk:plan -- --manifest float402-r9-phase1-allocation-manifest.json --offline --json\n\n# Boş kasaya karşı tek başına Faz 2, Aşama 6 temel durumu etkin olana kadar ok: false döner`,
                )}
              </code>
            </pre>
          </details>
        </section>

        <footer className={s.footer}>
          <span>
            {t(
              `${BRAND.name} ${BRAND.product} · Local MissionVault v2 Simulation · Historical 0.30/0.70 CFO receipt preserved separately · Mainnet NO-GO`,
              `${BRAND.name} ${BRAND.product} · Yerel MissionVault v2 Simülasyonu · Geçmiş 0.30/0.70 CFO makbuzu ayrı korunur · Mainnet KAPALI`,
            )}
          </span>
          <nav
            className={s.actionsRow}
            aria-label={t("Secondary footer navigation", "Alt bilgi ikincil gezinti")}
          >
            <Link className={`${s.btn} ${s.btnOutline}`} href="/panel#cfo-receipt">
              {t("CFO Receipt (0.30/0.70)", "CFO Makbuzu (0.30/0.70)")}
            </Link>
            <Link className={`${s.btn} ${s.btnOutline}`} href="/checkout">
              {t("Checkout Demo", "Ajan Ödeme Akışı")}
            </Link>
            <Link className={`${s.btn} ${s.btnOutline}`} href="/sandbox">
              {t("Policy Sandbox", "Kural Deneme Alanı")}
            </Link>
          </nav>
        </footer>
      </main>
    </div>
  );
}
