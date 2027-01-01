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
import { MissionShell } from "@/components/mission-shell";
import CfoMissionReceipt from "@/components/cfo-mission-receipt";
import type { Lang } from "@/lib/i18n";
import { useUiPreferences } from "@/lib/ui-preferences";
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

function localizeMissionStatus(label: string, lang: Lang): string {
  if (lang !== "tr") return label;
  if (label === "ACTIVE") return "AKTİF";
  if (label === "CLOSED") return "KAPALI";
  if (label === "EXPIRED") return "SÜRESİ DOLDU";
  if (label === "UNVERIFIED") return "DOĞRULANMADI";
  return label;
}

function localizeGrantStatus(label: string, lang: Lang): string {
  if (lang !== "tr") return label;
  if (label === "ACTIVE") return "AKTİF";
  if (label === "REVOKED") return "İPTAL EDİLDİ";
  if (label === "EXPIRED") return "SÜRESİ DOLDU";
  if (label === "EXHAUSTED") return "TÜKENDİ";
  if (label === "RECLAIMED ON CLOSE") return "KAPANIŞTA GERİ ALINDI";
  if (label === "ISOLATED & SAFE") return "İZOLASYONLU VE GÜVENLİ";
  if (label === "SIMULATION REJECTED") return "SİMÜLASYON REDDEDİLDİ";
  if (label === "UNKNOWN") return "BİLİNMİYOR";
  return label;
}

function localizeLedgerDisplay(display: string, lang: Lang): string {
  if (lang !== "tr") return display;
  if (display === "Unavailable") return "Kullanılamıyor";
  return display
    .replace(" (historical snapshot, non-atomic)", " (tarihsel anlık görüntü, atomik değil)")
    .replace(" (historical snapshot)", " (tarihsel anlık görüntü)")
    .replace(" (non-atomic reads)", " (atomik olmayan okumalar)");
}

function formatStroopsCaption(stroopsStr: string, lang: Lang): string {
  const val = BigInt(stroopsStr);
  if (lang === "tr") {
    return `${val.toLocaleString("tr-TR")} stroop`;
  }
  return `${val.toLocaleString("en-US")} stroops`;
}

function localizeVendorName(name: string, lang: Lang): string {
  if (lang !== "tr") return name;
  if (name === "Research Data API") return "Araştırma Veri API";
  if (name === "Vision Inference API") return "Görsel Çıkarım API";
  if (name === "Research Vendor") return "Araştırma Tedarikçisi";
  if (name === "Vision Vendor") return "Görsel Tedarikçisi";
  return name;
}

function localizeActorName(actor: string, lang: Lang): string {
  if (lang !== "tr") return actor;
  if (actor === "owner") return "Şirket Sahibi";
  if (actor === "manager") return "Yönetici";
  if (actor === "research") return "Araştırma Ajanı";
  if (actor === "vision") return "Görsel Ajan";
  return actor;
}

const TX_LABEL_TR: Record<string, string> = {
  "Upload MissionVault v2 WASM (19,235 bytes)": "MissionVault v2 WASM yükleme (19.235 bayt)",
  "Deploy MissionVault v2 contract instance": "MissionVault v2 sözleşme örneğini dağıtma",
  "Owner approves (research, vendor_research) whitelist pair":
    "Şirket Sahibi (Araştırma Ajanı, Araştırma Tedarikçisi) izin listesi eşleşmesini onaylar",
  "Owner approves (vision, vendor_vision) whitelist pair":
    "Şirket Sahibi (Görsel Ajan, Görsel Tedarikçisi) izin listesi eşleşmesini onaylar",
  "Owner funds MissionVault v2 with 1.00 USDC":
    "Şirket Sahibi MissionVault v2 kasasına 1.00 USDC fonlar",
  "Manager delegates 0.40 USDC cap to approved Research pair (0.20 max/tx)":
    "Yönetici onaylı Araştırma eşleşmesine 0.40 USDC tahsis eder (işlem başına en fazla 0.20)",
  "Manager delegates 0.30 USDC cap to approved Vision pair (0.25 max/tx)":
    "Yönetici onaylı Görsel eşleşmesine 0.30 USDC tahsis eder (işlem başına en fazla 0.25)",
  "Research pays 0.12 USDC to Research Vendor":
    "Araştırma Ajanı, Araştırma Tedarikçisine 0.12 USDC öder",
  "Vision pays 0.10 USDC to Vision Vendor":
    "Görsel Ajan, Görsel Tedarikçisine 0.10 USDC öder",
  "Research pays 0.08 USDC after Stage 3 rejections":
    "Araştırma Ajanı, 3. aşama redlerinden sonra 0.08 USDC öder",
  "Owner closes mission and reclaims 0.70 USDC":
    "Şirket Sahibi görevi kapatır ve 0.70 USDC iade alır",
};

const REJ_LABEL_TR: Record<string, string> = {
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

function localizeRejectionNote(rej: RejectedSimulationRecord, lang: Lang): string {
  if (lang !== "tr") return rej.closedContractNote;
  if (rej.rejectionKind === "missing_owner_signature") {
    return "Görev AKTİF iken yakalanan tarihsel 3. Aşama CLI kaydıdır; Yönetici hesabı Şirket Sahibi imza anahtarına sahip olmadığı için işlem yerelde durduruldu.";
  }
  return "Görev AKTİF iken yakalanan tarihsel 3. Aşama CLI kaydıdır; Soroban simülasyonu sırasında durduruldu. Artık KAPALI olan sözleşmede imzasız ödeme veya tahsis denemeleri Görev Aktif Değil (#4) hatası döndürür.";
}

function localizeStageCopy(
  stage: StageTimelineSnapshot,
  assetSymbol: string,
  lang: Lang,
): { title: string; narrative: string; highlightAction: string } {
  if (lang !== "tr") {
    return {
      title: stage.title,
      narrative: stage.narrative,
      highlightAction: stage.highlightAction,
    };
  }
  switch (stage.stage) {
    case 1:
      return {
        title: "İzinli Liste, Fonlama ve Yetki Devri",
        narrative: `Şirket Sahibi, (Araştırma Ajanı, Araştırma Tedarikçisi) ve (Görsel Ajan, Görsel Tedarikçisi) çiftlerini zincir üstünde izinli listeye ekler ve ${stroopsToDecimal(stage.funded)} ${assetSymbol} fonlar. Yönetici, Araştırma Ajanına ${stroopsToDecimal(stage.research.cap)} ${assetSymbol} (işlem başına en fazla ${stroopsToDecimal(stage.research.maxPerTx)}) ve Görsel Ajana ${stroopsToDecimal(stage.vision.cap)} ${assetSymbol} (işlem başına en fazla ${stroopsToDecimal(stage.vision.maxPerTx)}) tahsis eder; ${stroopsToDecimal(stage.unlocked)} ${assetSymbol} rezervde kalır.`,
        highlightAction: `${stage.txHashes.length} onaylı Testnet işlemi (2 izinli eşleşme + fonlama + 2 tahsis)`,
      };
    case 2:
      return {
        title: "Yetkili Ödemeler",
        narrative: `Araştırma Ajanı kendi anahtarıyla imzalayarak Araştırma Tedarikçisine ${stroopsToDecimal(stage.research.spent)} ${assetSymbol} öder. Görsel Ajan kendi anahtarıyla imzalayarak Görsel Tedarikçisine ${stroopsToDecimal(stage.vision.spent)} ${assetSymbol} öder. Hiçbir çalışan şirket hazinesini doğrudan elinde tutmaz.`,
        highlightAction: `MissionVault kasasından tedarikçilere ${stage.txHashes.length} gerçek ${assetSymbol} SAC transferi gerçekleşti`,
      };
    case 3:
      return {
        title: "Sözleşme ve Yetki Koruması",
        narrative: `Tüm arayüz kontrolleri Stellar CLI ile atlanarak denenir: 3 sözleşme simülasyonu reddi (Görsel Ajan limit aşımı #15, yanlış tedarikçi #13, Yönetici çapraz eşleşme #21 PairNotApproved) ve eksik Şirket Sahibi imzası nedeniyle 2 yetkilendirme reddi (Yönetici kapanış ve izin listesi denemeleri). Sıfır fon sızıntısı.`,
        highlightAction: `${stage.blockedAlerts.length} reddedilen deneme · ${stroopsToDecimal(0n)} ${assetSymbol} sızıntı · 0 sahte hash`,
      };
    case 4:
      return {
        title: "Hata İzolasyonu",
        narrative: `3. aşamadaki redler görevi durdurmaz veya uyumlu çalışanları dondurmaz. Araştırma Ajanı yeni bir ${assetSymbol} ödemesini tamamlar (toplam Araştırma harcaması: ${stroopsToDecimal(stage.research.spent)} ${assetSymbol}; toplam görev harcaması: ${stroopsToDecimal(stage.spent)} ${assetSymbol}).`,
        highlightAction: `Araştırma Ajanı ek ${assetSymbol} ödemesini zincir üstünde tamamladı`,
      };
    case 5:
    default:
      return {
        title: "Kapanış ve İade",
        narrative: `Şirket Sahibi kapanış çağrısı yaparak kullanılmayan ${stroopsToDecimal(stage.refunded)} ${assetSymbol} rezerv ve tahsis kalanını doğrudan hazineye geri alır. Kasa bakiyesi ${stroopsToDecimal(stage.vaultBalance)} ${assetSymbol} olarak kapanır.`,
        highlightAction: `${stroopsToDecimal(stage.refunded)} ${assetSymbol} Şirket Sahibine iade edildi · Görev kalıcı olarak KAPALI`,
      };
  }
}

function WorkerCard({
  grant,
  assetSymbol,
  agentAddress,
  vendorAddress,
  explorerBase,
  stage,
  lang,
  t,
}: {
  grant: StageGrantSnapshot;
  assetSymbol: string;
  agentAddress: string;
  vendorAddress: string;
  explorerBase: string;
  stage: number;
  lang: Lang;
  t: (en: string, tr: string) => string;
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
              {grant.grantId === "research"
                ? t("Research Agent", "Araştırma Ajanı")
                : t("Vision Agent", "Görsel Ajan")}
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
          {isPausedPair
            ? t("PAUSED (pair revoked)", "DURAKLATILDI (eşleşme iptal)")
            : localizeGrantStatus(grant.statusLabel, lang)}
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
            {t("Spent:", "Harcanan:")}{" "}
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
          <small>{t("Grant Cap", "Tahsis Limiti")}</small>
          <b className={s.mono}>{stroopsToDecimal(grant.cap)} {assetSymbol}</b>
        </div>
        <div>
          <small>{t("Max / Payment", "Ödeme Başına Üst Sınır")}</small>
          <b className={s.mono}>{stroopsToDecimal(grant.maxPerTx)} {assetSymbol}</b>
        </div>
        <div>
          <small>
            {isPausedPair
              ? t("Paused-Reserved (Not Spendable)", "Duraklatılmış-Ayrılmış (Harcanamaz)")
              : t("Remaining", "Kalan")}
          </small>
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
              ? t("Owner-Approved Pair (Whitelisted)", "Şirket Sahibi Onaylı Eşleşme (İzinli Liste)")
              : t(
                  "PAUSED (pair revoked) — reserved, not spendable",
                  "DURAKLATILDI (eşleşme iptal) — ayrılmış, harcanamaz",
                )}
          </div>
          <div style={{ fontWeight: 700 }}>{localizeVendorName(grant.vendorName, lang)}</div>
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
          <strong>
            {t("Contract Simulation Rejections (3A, 3B):", "Sözleşme Simülasyonu Redleri (3A, 3B):")}
          </strong>
          <br />•{" "}
          {t("Attempted", "Denenen:")}{" "}
          <span className={s.mono}>0.25 USDC</span>{" "}
          {t("with", "— kalan bakiye:")}{" "}
          <span className={s.mono}>0.20 USDC</span>{" "}
          {t("remaining →", "→")}{" "}
          <span className={s.mono}>Error(Contract, #15)</span>
          <br />•{" "}
          {t(
            "Attempted paying unapproved Research Vendor →",
            "Onaysız Araştırma Tedarikçisine ödeme denendi →",
          )}{" "}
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
  const { lang, mode, t } = useUiPreferences();
  const basic = mode === "basic";
  const [techOpen, setTechOpen] = useState(false);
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

  // Deep links such as /panel#denials point inside the folded technical section.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!["tree", "ledger", "denials"].includes(id)) return;
    setTechOpen(true);
    const frame = window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const fundTx = confirmedTxs.find((tx) => tx.actor === "owner" && tx.amountStroops === "10000000");
  const firstPayTx = confirmedTxs.find((tx) => tx.stage.startsWith("2"));
  const closeTx = confirmedTxs.find((tx) => tx.stage.startsWith("5"));
  const plainSteps: { title: string; body: string; txHash?: string }[] = [
    {
      title: t("The Owner sets the rules", "Şirket Sahibi kuralları koyar"),
      body: t(
        "Approves which AI agent may pay which vendor, then locks 1.00 USDC in the vault.",
        "Hangi AI ajanın hangi tedarikçiye ödeyebileceğini onaylar ve kasaya 1.00 USDC kilitler.",
      ),
      txHash: fundTx?.txHash,
    },
    {
      title: t("The Manager hands out budgets", "Yönetici bütçe dağıtır"),
      body: t(
        "0.40 USDC for Research and 0.30 USDC for Vision. The Manager cannot withdraw anything.",
        "Araştırma ajanına 0.40, Görsel ajana 0.30 USDC. Yönetici hiçbir tutarı çekemez.",
      ),
    },
    {
      title: t("Agents pay approved vendors", "Ajanlar onaylı tedarikçilere öder"),
      body: t(
        "Three payments, 0.30 USDC in total.",
        "Üç ödeme, toplam 0.30 USDC.",
      ),
      txHash: firstPayTx?.txHash,
    },
    {
      title: t("Rule-breaking attempts are stopped", "Kural dışı denemeler durdurulur"),
      body: t(
        "Overspending, a wrong vendor and an unapproved pair were refused. No money moved.",
        "Limit aşımı, yanlış tedarikçi ve onaysız eşleşme reddedildi. Para hareket etmedi.",
      ),
    },
    {
      title: t("The Owner closes the vault", "Şirket Sahibi kasayı kapatır"),
      body: t(
        "The unused 0.70 USDC returns to the company.",
        "Kullanılmayan 0.70 USDC şirkete döner.",
      ),
      txHash: closeTx?.txHash,
    },
  ];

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

  const ledgerDisplay = localizeLedgerDisplay(
    formatLedgerRangeLabel(
      live.ledgerRange,
      live.atomicLedgerRead,
      live.latestLedger,
    ),
    lang,
  );

  const displayStateBadge =
    lang === "tr"
      ? isSnapshotFallback
        ? "ÖNBELLEK ANLIK GÖRÜNTÜSÜ"
        : isVerificationFailed
          ? "DOĞRULAMA BAŞARISIZ"
          : isCachedVerified
            ? `ÖNBELLEKTEN DOĞRULANDI (TTL) · ${live.observedAtUtc} · yaş ${formatCacheAge(live.cacheAgeMs)}`
            : "CANLI DOĞRULANDI"
      : stateBadgeLabel;

  const displayWasmBadge =
    lang === "tr"
      ? isSnapshotFallback
        ? `ANLIK GÖRÜNTÜ WASM (${live.wasmByteLength} B)`
        : isVerificationFailed
          ? live.wasmHashMatches
            ? "WASM HASH TAMAM · VERİ DOĞRULANMADI"
            : "WASM HASH UYUŞMAZLIĞI"
          : `WASM SHA-256 EŞLEŞTİ (${live.wasmByteLength} B)`
      : wasmBadgeLabel;

  const displayInvariantBadge =
    lang === "tr"
      ? isSnapshotFallback
        ? "ANLIK GÖRÜNTÜ MUHASEBE DENGESİ"
        : isVerificationFailed || !live.invariantOk
          ? "DOĞRULAMA BAŞARISIZ"
          : isCachedVerified
            ? "✓ ÖNBELLEKTEN DOĞRULANMIŞ MUHASEBE DENGESİ"
            : "✓ CANLI MUHASEBE DENGESİ GEÇTİ"
      : invariantBadgeLabel;

  const localizedStage = localizeStageCopy(stage, assetSymbol, lang);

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
      <MissionShell
        active="panel"
        rightSlot={
          <>
            <span className={s.netPill}>
              <span className={dotClass} />
              STELLAR TESTNET · {t("Protocol", "Protokol")} {live.protocolVersion || "?"} ·{" "}
              {t("Ledger", "Defter")}{" "}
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
              {assetSymbol} SAC · {t("7 dec", "7 ond.")}
            </a>
          </>
        }
      />

      <main className={s.shell}>
      <section className={s.hero}>
        <div className={s.heroCopy}>
          <p className={s.eyebrow}>
            {t(
              "Stellar Hacks: Full Orbit 2026 · Owner-Whitelisted AI Treasury",
              "Stellar Hacks: Full Orbit 2026 · Şirket Sahibi İzin Listeli AI Hazine",
            )}
          </p>
          {basic ? (
            <>
              <h1 className={s.heroH1}>
                {t(
                  "1.00 USDC went in, 0.30 was spent, 0.70 came back",
                  "1.00 USDC girdi, 0.30 harcandı, 0.70 geri döndü",
                )}
              </h1>
              <p className={s.heroLede}>
                {t(
                  "A completed run on Stellar Testnet: AI agents paid only approved vendors within their limits. The payments can be checked on a public explorer.",
                  "Stellar Testnet üzerinde tamamlanmış bir çalıştırma: AI ajanlar yalnız onaylı tedarikçilere, kendi limitleri içinde ödedi. Ödemeler herkese açık gezginden denetlenebilir.",
                )}
              </p>
            </>
          ) : (
            <>
          <h1 className={s.heroH1}>
            {t(
              "Scoped spending authority for autonomous AI teams — enforced on Soroban",
              "Otonom AI ekipleri için sınırlandırılmış harcama yetkisi — Soroban üzerinde zorunlu kılınır",
            )}
          </h1>
          <p className={s.heroLede}>
            {t("Corporate funds stay inside ", "Şirket fonları ")}
            <span className={s.mono}>MissionVault</span>
            {t(
              ". The Owner curates an on-chain ",
              " içinde kalır. Şirket Sahibi, zincir üstü bir ",
            )}
            <span className={s.mono}>{t("(worker, vendor)", "(ajan, tedarikçi)")}</span>{" "}
            {t(
              "allowlist; the Manager allocates capped grants only to approved pairs without withdrawal rights; workers sign directly with isolated Testnet keys.",
              "izin listesini yönetir; Yönetici, çekim yetkisi olmadan yalnızca onaylı çiftlere limitli tahsisler yapar; çalışanlar izole Testnet anahtarlarıyla doğrudan imzalar.",
            )}
          </p>
            </>
          )}
        </div>

        <div className={s.rpcBox}>
          <button
            type="button"
            className={s.rpcBtn}
            onClick={() => void refreshFromRpc()}
            disabled={loadingRpc}
          >
            {loadingRpc
              ? t("Querying Soroban RPC…", "Soroban RPC sorgulanıyor…")
              : basic
                ? t("Check live again", "Yeniden canlı kontrol et")
                : t("Refresh Live Soroban RPC", "Canlı Soroban RPC'yi Yenile")}
          </button>
          {basic && (
            <div className={s.rpcMeta} data-testid="panel-plain-status">
              {loadingRpc
                ? t("Checking Stellar Testnet…", "Stellar Testnet kontrol ediliyor…")
                : isLiveVerified
                  ? t("Checked live on Stellar Testnet just now.", "Az önce Stellar Testnet üzerinde canlı kontrol edildi.")
                  : isCachedVerified
                    ? t("Checked on Stellar Testnet moments ago.", "Kısa süre önce Stellar Testnet üzerinde kontrol edildi.")
                    : isVerificationFailed
                      ? t("The live check failed; do not rely on these figures.", "Canlı kontrol başarısız; bu rakamlara güvenmeyin.")
                      : t("Live check unavailable; showing the recorded run.", "Canlı kontrol yapılamadı; kayıtlı çalıştırma gösteriliyor.")}
            </div>
          )}
          <div className={`${s.rpcMeta} ${s.mono}`} hidden={basic}>
            {t("Read-Only RPC", "Salt Okunur RPC")} ·{" "}
            {isLiveVerified
              ? t(
                  `LIVE VERIFIED · ${live.observedAtUtc} · ${live.upstreamCallsThisRequest} calls`,
                  `CANLI DOĞRULANDI · ${live.observedAtUtc} · ${live.upstreamCallsThisRequest} çağrı`,
                )
              : isCachedVerified
                ? t(
                    `CACHED VERIFIED (TTL) · ${live.observedAtUtc} · age ${formatCacheAge(live.cacheAgeMs)}`,
                    `ÖNBELLEKTEN DOĞRULANDI (TTL) · ${live.observedAtUtc} · yaş ${formatCacheAge(live.cacheAgeMs)}`,
                  )
                : isVerificationFailed
                  ? t(
                      `VERIFICATION FAILED · ${live.observedAtUtc}`,
                      `DOĞRULAMA BAŞARISIZ · ${live.observedAtUtc}`,
                    )
                  : t(
                      `CACHED SNAPSHOT · ${live.observedAtUtc}`,
                      `ÖNBELLEK ANLIK GÖRÜNTÜSÜ · ${live.observedAtUtc}`,
                    )}
          </div>
        </div>
      </section>

      {isVerificationFailed && (
        <div className={s.dangerBanner} role="alert">
          <strong>
            {t(
              "VERIFICATION FAILED (Live RPC Data Rejected — Fail-Closed):",
              "DOĞRULAMA BAŞARISIZ (Canlı RPC Verisi Reddedildi — Otomatik Güvenli Durdurma):",
            )}
          </strong>{" "}
          {lang === "tr"
            ? "Canlı Soroban RPC doğrulaması başarısız oldu; doğrulanmamış veri gösterilmiyor."
            : typeof live.error === "string" && live.error.length > 0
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
          <strong>
            {t(
              "Snapshot Fallback Notice (Static Snapshot — RPC Unreachable):",
              "Anlık Görüntü Yedek Bildirimi (Statik Kayıt — RPC Erişilemez):",
            )}
          </strong>{" "}
          {lang === "tr"
            ? loadingRpc
              ? "Stellar Testnet RPC sorgulanırken doğrulanmış statik anlık görüntü gösteriliyor…"
              : "Canlı Testnet RPC yanıtı alınamadı; doğrulanmış statik anlık görüntü gösteriliyor."
            : typeof live.error === "string" && live.error.length > 0
              ? live.error
              : loadingRpc
                ? "Initial server render shows the static recorded snapshot while querying Stellar Testnet RPC…"
                : "Displaying static fallback snapshot while Testnet RPC is unreachable."}
        </div>
      )}

      {basic && (
        <section className={s.plainSummary} data-testid="panel-plain-summary" aria-label={t("Plain summary", "Sade özet")}>
          <div className={s.plainTotals}>
            {[
              { label: t("Locked", "Kilitlenen"), value: cs?.funded },
              { label: t("Spent by agents", "Ajanların harcadığı"), value: cs?.spent },
              { label: t("Returned to company", "Şirkete dönen"), value: cs?.refunded },
            ].map(({ label, value }) => (
              <div key={label} className={s.plainTotal}>
                <span>{label}</span>
                <strong>
                  {value === undefined
                    ? t("Not verified", "Doğrulanmadı")
                    : `${stroopsToDecimal(BigInt(value))} ${assetSymbol}`}
                </strong>
              </div>
            ))}
          </div>
          <ol className={s.plainSteps}>
            {plainSteps.map((step) => (
              <li key={step.title}>
                <strong>{step.title}</strong>
                <span>{step.body}</span>
                {step.txHash && (
                  <a className={s.txLink} href={`${explorerBase}/tx/${step.txHash}`} target="_blank" rel="noreferrer">
                    {t("See it on the explorer ↗", "Gezginde gör ↗")}
                  </a>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      <details
        className={basic ? s.techDetails : s.techOpen}
        open={!basic || techOpen}
        onToggle={(event) => {
          if (basic) setTechOpen(event.currentTarget.open);
        }}
        data-testid="panel-technical"
      >
        <summary hidden={!basic}>
          {t("Technical proof: contract, transactions and rejected attempts", "Teknik kanıt: sözleşme, işlemler ve reddedilen denemeler")}
        </summary>
      {/* SECTION 1: RPC VERIFICATION */}
      <section className={s.provenanceBand} aria-label={t("RPC Verification", "RPC Doğrulama")}>
        <div className={s.bandHeader}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <h2 className={s.bandTitle}>
              {t("1. RPC Verification Status", "1. RPC Doğrulama Durumu")}
            </h2>
            <span className={`${s.roleTag} ${statePillClass}`}>
              {displayStateBadge}
            </span>
            <span className={`${s.roleTag} ${wasmPillClass}`}>
              {displayWasmBadge}
            </span>
          </div>
          <span className={`${s.bandMeta} ${s.mono}`}>
            {t("Ledger", "Defter")} {ledgerDisplay} ·{" "}
            {t("Zero signers · Per-instance TTL cache", "Sıfır imzalayıcı · Örnek başına TTL önbellek")}
          </span>
        </div>

        <div className={s.kpiGrid}>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{t("On-Chain Funded", "Zincir Üstü Fonlanan")}</div>
            <div className={`${s.kpiValue} ${cs ? "" : s.kpiValueCrimson} ${s.mono}`}>
              {cs ? `${stroopsToDecimal(BigInt(cs.funded))} ${assetSymbol}` : t("INVALID", "GEÇERSİZ")}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {cs ? formatStroopsCaption(cs.funded, lang) : t("Failed strict validation", "Sıkı doğrulama başarısız")}
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{t("Verified Spent", "Doğrulanan Harcama")}</div>
            <div className={`${s.kpiValue} ${cs ? s.kpiValueTeal : s.kpiValueCrimson} ${s.mono}`}>
              {cs ? `${stroopsToDecimal(BigInt(cs.spent))} ${assetSymbol}` : t("INVALID", "GEÇERSİZ")}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {cs ? formatStroopsCaption(cs.spent, lang) : t("Failed strict validation", "Sıkı doğrulama başarısız")}
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{t("Returned to Owner", "Şirket Sahibine İade Edilen")}</div>
            <div className={`${s.kpiValue} ${cs ? s.kpiValueAmber : s.kpiValueCrimson} ${s.mono}`}>
              {cs ? `${stroopsToDecimal(BigInt(cs.refunded))} ${assetSymbol}` : t("INVALID", "GEÇERSİZ")}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {cs ? formatStroopsCaption(cs.refunded, lang) : t("Failed strict validation", "Sıkı doğrulama başarısız")}
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>
              {isLiveVerified
                ? t("Live Vault Balance", "Canlı Kasa Bakiyesi")
                : t("Vault Balance", "Kasa Bakiyesi")}
            </div>
            <div className={`${s.kpiValue} ${cs ? "" : s.kpiValueCrimson} ${s.mono}`}>
              {cs ? `${stroopsToDecimal(BigInt(cs.actual_token_balance))} ${assetSymbol}` : t("INVALID", "GEÇERSİZ")}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {cs
                ? `${t("Untracked surplus:", "İzlenmeyen fazlalık:")} ${stroopsToDecimal(BigInt(cs.untracked_surplus))}`
                : t("Failed strict validation", "Sıkı doğrulama başarısız")}
            </div>
          </div>
          <div className={s.kpiCard}>
            <div className={s.kpiLabel}>{t("Contract Status", "Sözleşme Durumu")}</div>
            <div className={`${s.kpiValue} ${cs ? "" : s.kpiValueCrimson} ${s.mono}`}>
              {localizeMissionStatus(liveMissionState, lang)}
            </div>
            <div className={`${s.kpiSub} ${s.mono}`}>
              {cs && live.approvedPairs
                ? t(
                    `${cs.grant_count} grants · ${live.approvedPairs.length} approved pairs`,
                    `${cs.grant_count} tahsis · ${live.approvedPairs.length} onaylı çift`,
                  )
                : t("Unverified contract state", "Doğrulanmamış sözleşme durumu")}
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
            {displayInvariantBadge}
          </span>
          <span className={`${s.invariantEq} ${s.mono}`}>
            {cs
              ? lang === "tr"
                ? `Fonlanan ${stroopsToDecimal(BigInt(cs.funded))} ${assetSymbol} = Harcanan ${stroopsToDecimal(
                    BigInt(cs.spent),
                  )} + Rezerv ${stroopsToDecimal(BigInt(cs.unlocked))} + Aktif ${stroopsToDecimal(
                    BigInt(cs.active_allocated),
                  )} + İade ${stroopsToDecimal(BigInt(cs.refunded))} ${assetSymbol}`
                : `Funded ${stroopsToDecimal(BigInt(cs.funded))} ${assetSymbol} = Spent ${stroopsToDecimal(
                    BigInt(cs.spent),
                  )} + Unlocked ${stroopsToDecimal(BigInt(cs.unlocked))} + Active ${stroopsToDecimal(
                    BigInt(cs.active_allocated),
                  )} + Refunded ${stroopsToDecimal(BigInt(cs.refunded))} ${assetSymbol}`
              : t(
                  "Malformed contract status rejected (fail-closed)",
                  "Hatalı sözleşme durumu reddedildi (Otomatik Güvenli Durdurma)",
                )}
          </span>
        </div>

        <div className={s.whitelistBar}>
          <div>
            <strong>
              {t("On-Chain Owner Whitelist:", "Zincir Üstü Şirket Sahibi İzin Listesi:")}
            </strong>{" "}
            <span className={s.mono} style={{ color: "var(--muted)", fontSize: "11px" }}>
              WASM{" "}
              {live.onChainWasmHash
                ? `${live.onChainWasmHash.slice(0, 14)}…`
                : t("unavailable", "erişilemiyor")}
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
                {t("Approved pairs invalid / unverified", "Onaylı eşleşmeler geçersiz / doğrulanmadı")}
              </span>
            )}
          </div>
        </div>

        {grantPartition && grantPartition.pausedReserved > 0n && (
          <div className={s.warnBanner} style={{ marginTop: "12px", marginBottom: 0 }}>
            <strong>
              {t(
                "Paused Grant Budget Detected (Pair Revoked):",
                "Duraklatılmış Tahsis Bütçesi Saptandı (Eşleşme İptal):",
              )}
            </strong>{" "}
            {t("Spendable active budget is", "Harcanabilir aktif bütçe:")}{" "}
            <span className={s.mono}>{stroopsToDecimal(grantPartition.spendable)} {assetSymbol}</span>{" "}
            · {t("Paused-reserved (not spendable):", "Duraklatılmış-ayrılmış (harcanamaz):")}{" "}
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
              <strong>{t("Non-Spendable Grant Balances:", "Harcanamayan Tahsis Bakiyeleri:")}</strong>{" "}
              {t("Spendable active budget is", "Harcanabilir aktif bütçe:")}{" "}
              <span className={s.mono}>{stroopsToDecimal(grantPartition.spendable)} {assetSymbol}</span>{" "}
              · {t("Expired:", "Süresi dolmuş:")}{" "}
              <span className={s.mono}>{stroopsToDecimal(grantPartition.expiredReserved)} {assetSymbol}</span>{" "}
              · {t("Closed reclaimed:", "Kapanışta geri alınan:")}{" "}
              <span className={s.mono}>{stroopsToDecimal(grantPartition.closedReclaimed)} {assetSymbol}</span>{" "}
              · {t("Unknown time:", "Bilinmeyen zaman:")}{" "}
              <span className={s.mono}>{stroopsToDecimal(grantPartition.unknownTimeReserved)} {assetSymbol}</span>{" "}
              · {t("Revoked:", "İptal edilen:")}{" "}
              <span className={s.mono}>{stroopsToDecimal(grantPartition.revokedRemaining)} {assetSymbol}</span>
            </div>
          )}

        <div
          className={s.balancesGrid}
          aria-label={
            isLiveVerified
              ? t("Live Testnet SAC balances", "Canlı Testnet SAC bakiyeleri")
              : t("Testnet SAC balances", "Testnet SAC bakiyeleri")
          }
        >
          {live.sacBalancesStroops && live.sacBalanceDeltasStroops ? (
            <>
              <div className={s.balanceCard}>
                <div className={s.kpiLabel}>{t("Vault v2 SAC Balance", "Vault v2 SAC Bakiyesi")}</div>
                <div className={s.mono} style={{ fontSize: "18px", fontWeight: 700, marginTop: "6px" }}>
                  {stroopsToDecimal(BigInt(live.sacBalancesStroops.vault))} {assetSymbol}
                </div>
                <div className={`${s.kpiSub} ${s.mono}`}>
                  {t("Historical net:", "Tarihsel net:")}{" "}
                  {signedDeltaLabel(historicalTransferDeltasStroops.vault, assetSymbol)}
                </div>
              </div>
              <div className={s.balanceCard}>
                <div className={s.kpiLabel}>
                  {t("Research Vendor SAC Balance", "Araştırma Tedarikçisi SAC Bakiyesi")}
                </div>
                <div
                  className={s.mono}
                  style={{ fontSize: "18px", fontWeight: 700, marginTop: "6px", color: "var(--teal)" }}
                >
                  {stroopsToDecimal(BigInt(live.sacBalancesStroops.vendor_research))} {assetSymbol}
                </div>
                <div className={`${s.kpiSub} ${s.mono}`}>
                  {t("Historical net:", "Tarihsel net:")}{" "}
                  {signedDeltaLabel(historicalTransferDeltasStroops.vendor_research, assetSymbol)}
                </div>
              </div>
              <div className={s.balanceCard}>
                <div className={s.kpiLabel}>
                  {t("Vision Vendor SAC Balance", "Görsel Tedarikçisi SAC Bakiyesi")}
                </div>
                <div
                  className={s.mono}
                  style={{ fontSize: "18px", fontWeight: 700, marginTop: "6px", color: "var(--teal)" }}
                >
                  {stroopsToDecimal(BigInt(live.sacBalancesStroops.vendor_vision))} {assetSymbol}
                </div>
                <div className={`${s.kpiSub} ${s.mono}`}>
                  {t("Historical net:", "Tarihsel net:")}{" "}
                  {signedDeltaLabel(historicalTransferDeltasStroops.vendor_vision, assetSymbol)}
                </div>
              </div>
              <div className={s.balanceCard}>
                <div className={s.kpiLabel}>
                  {t("Owner Treasury SAC Balance", "Şirket Sahibi Hazine SAC Bakiyesi")}
                </div>
                <div className={s.mono} style={{ fontSize: "18px", fontWeight: 700, marginTop: "6px" }}>
                  {stroopsToDecimal(BigInt(live.sacBalancesStroops.owner))} {assetSymbol}
                </div>
                <div className={`${s.kpiSub} ${s.mono}`}>
                  {t("Historical net:", "Tarihsel net:")}{" "}
                  {signedDeltaLabel(historicalTransferDeltasStroops.owner, assetSymbol)} ·{" "}
                  {t("Total moved:", "Toplam hareket:")}{" "}
                  {stroopsToDecimal(BigInt(historicalTransferTotalStroops))} {assetSymbol}
                </div>
              </div>
            </>
          ) : (
            <div className={s.dangerBanner} style={{ gridColumn: "1 / -1", marginBottom: 0 }}>
              {t(
                "Malformed SAC balance response rejected (fail-closed; never defaulted to zero).",
                "Hatalı SAC bakiye yanıtı reddedildi (Otomatik Güvenli Durdurma; asla sıfıra varsayılmaz).",
              )}
            </div>
          )}
        </div>
      </section>

      {/* SECTION 2: RECORDED TESTNET RUN (5-STAGE WALKTHROUGH) */}
      <section id="tree" className={s.treeSection} aria-label={t("Recorded Testnet Run", "Kayıtlı Testnet Çalıştırması")}>
        <div className={s.bandHeader}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <h2 className={s.bandTitle}>
              {t(
                "2. Recorded Testnet Run (5-Stage Walkthrough)",
                "2. Kayıtlı Testnet Çalıştırması (5 Aşamalı Akış)",
              )}
            </h2>
            <span className={`${s.roleTag} ${s.roleTagMuted}`}>
              {t("Recorded Evidence · Ledgers 6494323–6494335", "Kayıtlı Kanıt · Defterler 6494323–6494335")}
            </span>
          </div>
          <span className={`${s.bandMeta} ${s.mono}`}>
            {t(
              "11 Confirmed Txs · 5 Simulation/Auth Rejections",
              "11 Onaylı İşlem · 5 Simülasyon/Yetki Reddi",
            )}
          </span>
        </div>

        <div className={s.stageHeader}>
          <h3 className={s.stageTitle}>
            {t("Stage", "Aşama")} {stage.stage}: {localizedStage.title}
          </h3>
          <div
            className={s.stagePills}
            role="tablist"
            aria-label={t("Mission execution stages", "Görev yürütme aşamaları")}
          >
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
              const stTitle = localizeStageCopy(st, assetSymbol, lang).title;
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
                  {st.stage}. {stTitle}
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
            <div className={s.narrativeText}>{localizedStage.narrative}</div>
            <span className={s.narrativeBadge}>{localizedStage.highlightAction}</span>
          </div>

          <div className={s.treeCanvas}>
            {/* Tier 1: Owner */}
            <div className={`${s.tierNode} ${s.tierNodeOwner}`}>
              <div className={s.nodeTop}>
                <div>
                  <div className={s.nodeRole}>
                    {t("1. Corporate Treasury (Owner)", "1. Şirket Hazinesi (Şirket Sahibi)")}
                  </div>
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
                  {localizeMissionStatus(stage.missionStatusLabel, lang)}
                </span>
              </div>
              <div className={s.nodeMetrics}>
                <div>
                  <small><span lang="en">MissionVault</span> {t("Balance", "Bakiyesi")}</small>
                  <b className={s.mono}>{formatAssetAmount(stage.vaultBalance, assetSymbol)}</b>
                </div>
                <div>
                  <small>{t("Unallocated Reserve", "Tahsis Edilmemiş Rezerv")}</small>
                  <b className={s.mono} style={{ color: "var(--amber)" }}>
                    {formatAssetAmount(stage.unlocked, assetSymbol)}
                  </b>
                </div>
                <div>
                  <small>{t("Reclaimed on Close", "Kapanışta Geri Alınan")}</small>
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
                  <div className={s.nodeRole}>
                    {t("2. Mission Manager (Scoped Delegator)", "2. Görev Yöneticisi (Sınırlı Yetki)")}
                  </div>
                  <div className={`${s.nodeAddr} ${s.mono}`}>
                    <a
                      href={`${explorerBase}/account/${actors.manager.address}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {shortAddress(actors.manager.address)}
                    </a>{" "}
                    · {t("grant() only to Owner-approved pairs", "yalnızca Şirket Sahibi onaylı eşleşmelere tahsis")}
                  </div>
                </div>
                <span className={`${s.roleTag} ${s.roleTagCrimson}`}>
                  {t("0 Withdraw · 0 Whitelist Control", "0 Çekim · 0 İzin Listesi Yetkisi")}
                </span>
              </div>
              <div className={s.nodeMetrics}>
                <div>
                  <small>{t("Active Allocated", "Aktif Tahsis")}</small>
                  <b className={s.mono}>{formatAssetAmount(stage.activeAllocated, assetSymbol)}</b>
                </div>
                <div>
                  <small>{t("Cumulative Spent", "Toplam Harcanan")}</small>
                  <b className={s.mono}>{formatAssetAmount(stage.spent, assetSymbol)}</b>
                </div>
                <div>
                  <small>{t("Sybil / Cross-Pair / Close", "Sybil / Çapraz Çift / Kapanış")}</small>
                  <b style={{ color: "var(--crimson)" }}>
                    {t("Rejected (Sim & Auth)", "Reddedildi (Simülasyon ve Yetki)")}
                  </b>
                </div>
              </div>
              {stage.stage === 3 && (
                <div className={s.blockedBox} style={{ marginTop: "12px" }}>
                  <strong>
                    {t(
                      "Manager Boundary Probes Rejected (Stages 3C, 3D, 3E):",
                      "Yönetici Sınır Denemeleri Reddedildi (Aşama 3C, 3D, 3E):",
                    )}
                  </strong>
                  <br />• <span className={s.mono}>close()</span> →{" "}
                  <strong>
                    {t(
                      "Authorization Rejection — Missing Owner Signature",
                      "Yetkilendirme Reddi — Eksik Şirket Sahibi İmzası",
                    )}
                  </strong>
                  <br />• <span className={s.mono}>grant(sybil, research, vendor_vision)</span> →{" "}
                  <strong>
                    {t("Contract Simulation Rejection", "Sözleşme Simülasyonu Reddi")}
                  </strong>{" "}
                  (<span className={s.mono}>Error(Contract, #21) PairNotApproved</span>)
                  <br />• <span className={s.mono}>approve_pair(...)</span> →{" "}
                  <strong>
                    {t(
                      "Authorization Rejection — Missing Owner Signature",
                      "Yetkilendirme Reddi — Eksik Şirket Sahibi İmzası",
                    )}
                  </strong>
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
                lang={lang}
                t={t}
              />
              <WorkerCard
                grant={stage.vision}
                assetSymbol={assetSymbol}
                agentAddress={actors.vision.address}
                vendorAddress={actors.vendor_vision.address}
                explorerBase={explorerBase}
                stage={stage.stage}
                lang={lang}
                t={t}
              />
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 3: RECORDED TRANSACTIONS & BLOCKED ATTEMPTS */}
      <section aria-label={t("Recorded Transactions and Blocked Attempts", "Kayıtlı İşlemler ve Engellenen Denemeler")}>
        <div className={s.bandHeader} style={{ marginTop: "1.6rem", marginBottom: "14px" }}>
          <h2 className={s.bandTitle}>
            {t(
              "3. Recorded Transactions & Blocked Attempts",
              "3. Kayıtlı İşlemler ve Engellenen Denemeler",
            )}
          </h2>
          <span className={`${s.bandMeta} ${s.mono}`}>
            {t(
              `${confirmedTxs.length} Confirmed · ${rejectedSimulations.length} Rejected`,
              `${confirmedTxs.length} Onaylı · ${rejectedSimulations.length} Reddedilen`,
            )}
          </span>
        </div>
      <div className={s.evidenceGrid}>
        <div id="ledger" className={s.panelCard}>
          <div className={s.panelHead}>
            <h3>
              {t(
                `Recorded Testnet Transactions (${confirmedTxs.length})`,
                `Kayıtlı Testnet İşlemleri (${confirmedTxs.length})`,
              )}
            </h3>
            <span className={`${s.roleTag} ${s.roleTagTeal}`}>
              {t("All Confirmed · RPC Checked", "Tümü Onaylı · RPC Kontrollü")}
            </span>
          </div>
          <div className={s.txTableWrap}>
            <table className={s.txTable}>
              <thead>
                <tr>
                  <th>{t("Stage", "Aşama")}</th>
                  <th>{t("Action & Signer", "İşlem ve İmzalayıcı")}</th>
                  <th>{t("Amount", "Tutar")}</th>
                  <th>{t("Ledger", "Defter")}</th>
                  <th>{t("Explorer", "Gezgin")}</th>
                </tr>
              </thead>
              <tbody>
                {confirmedTxs.map((tx) => (
                  <tr key={tx.txHash}>
                    <td className={s.mono}>S{tx.stage}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {lang === "tr" ? (TX_LABEL_TR[tx.label] ?? tx.label) : tx.label}
                      </div>
                      <div style={{ fontSize: "11px", color: "var(--muted)" }}>
                        {t("Signer:", "İmzalayıcı:")}{" "}
                        <span className={s.mono}>{localizeActorName(tx.actor, lang)}</span>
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
            <h3>
              {t(
                `Stage 3 Simulation & Auth Rejections (${rejectedSimulations.length})`,
                `3. Aşama Simülasyon ve Yetki Redleri (${rejectedSimulations.length})`,
              )}
            </h3>
            <span className={`${s.roleTag} ${s.roleTagCrimson}`}>
              {t("No Tx Hash", "İşlem Hash'i Yok")}
            </span>
          </div>
          <div className={s.rejList}>
            {rejectedSimulations.map((rej) => (
              <div key={rej.action} className={s.rejCard}>
                <div className={s.rejTitle}>
                  {lang === "tr" ? (REJ_LABEL_TR[rej.action] ?? rej.label) : rej.label}
                </div>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginTop: "6px" }}>
                  <span className={s.rejStatus} style={{ marginTop: 0 }}>
                    {rej.rejectionKind === "contract_simulation"
                      ? t("Contract Simulation Rejection", "Sözleşme Simülasyonu Reddi")
                      : t(
                          "Local CLI Signer Failure — Missing Owner Key",
                          "Yerel CLI İmzalayıcı Hatası — Eksik Şirket Sahibi Anahtarı",
                        )}
                  </span>
                  <span className={`${s.roleTag} ${s.roleTagMuted}`}>
                    {rej.rejectionKind === "contract_simulation"
                      ? t("Rejected during simulation", "Simülasyon sırasında reddedildi")
                      : t(
                          "Aborted locally before submission (not a contract simulation)",
                          "Gönderim öncesi yerelde durduruldu (sözleşme simülasyonu değil)",
                        )}
                  </span>
                </div>
                <div style={{ marginTop: "7px", fontSize: "12px", color: "var(--text-dim)" }}>
                  {t("Error:", "Hata:")} <strong className={s.mono}>{rej.errorCode}</strong>
                </div>
                <div className={`${s.rejRaw} ${s.mono}`}>{rej.rawError}</div>
                <div className={`${s.rejCmd} ${s.mono}`}>
                  {t(
                    "Historical CLI Log (while mission was ACTIVE, without --send=no):",
                    "Tarihsel CLI Kaydı (görev AKTİF iken, --send=no olmadan):",
                  )}{" "}
                  {rej.historicalCommand}
                </div>
                <div className={s.rejNote}>{localizeRejectionNote(rej, lang)}</div>
              </div>
            ))}
          </div>

          {postCloseUnsignedProbes.length > 0 && (
            <div style={{ marginTop: "16px", paddingTop: "14px", borderTop: "1px solid var(--border)" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "8px", color: "var(--accent)" }}>
                {t(
                  "Dated Post-Close Simulation Logs (--send=no · #4 MissionNotActive · Not Live Tx Proof)",
                  "Kapanış Sonrası Tarihli Simülasyon Kayıtları (--send=no · #4 MissionNotActive · Canlı İşlem Kanıtı Değil)",
                )}
              </div>
              <div className={s.rejList}>
                {postCloseUnsignedProbes.map((probe) => (
                  <div key={probe.action} className={s.rejCard}>
                    <div className={s.rejTitle}>
                      {lang === "tr" ? (PROBE_LABEL_TR[probe.action] ?? probe.label) : probe.label}
                    </div>
                    <div style={{ fontSize: "11px", color: "var(--text-dim)", marginTop: "4px" }}>
                      {t("Rejected during simulation", "Simülasyon sırasında reddedildi")} ·{" "}
                      <strong className={s.mono}>{probe.errorCode}</strong> ·{" "}
                      {t("Ledger", "Defter")} <span className={s.mono}>{probe.ledger}</span> (
                      {probe.capturedAtUtc})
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
                ? t("Live RPC Grant State", "Canlı RPC Tahsis Durumu")
                : isCachedVerified
                  ? t("Cached RPC Grant State", "Önbellekli RPC Tahsis Durumu")
                  : isVerificationFailed
                    ? t("Unverified RPC Grant State", "Doğrulanmamış RPC Tahsis Durumu")
                    : t("Snapshot Grant State", "Anlık Görüntü Tahsis Durumu")}{" "}
              (
              {live.grants
                ? t(`${live.grants.length} records`, `${live.grants.length} kayıt`)
                : t("unverified", "doğrulanmadı")}
              )
            </div>
            {grantPartition && (
              <div className={`${s.grantBreakout} ${s.mono}`}>
                <span>
                  {t("Spendable:", "Harcanabilir:")}{" "}
                  <strong style={{ color: "var(--teal)" }}>{stroopsToDecimal(grantPartition.spendable)} {assetSymbol}</strong>
                </span>
                <span>
                  {t("Paused-reserved:", "Duraklatılmış-ayrılmış:")}{" "}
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
                      {g.grant_id} (
                      {localizeGrantStatus(
                        grantStatusLabel(g.computed_status, cs?.status ?? 2, g.revoked),
                        lang,
                      )}{" "}
                      ·{" "}
                      {isPausedRevokedPair ? (
                        <strong style={{ color: "var(--amber)" }}>
                          {t(
                            "PAUSED (pair revoked) — reserved, not spendable",
                            "DURAKLATILDI (eşleşme iptal) — ayrılmış, harcanamaz",
                          )}
                        </strong>
                      ) : g.pair_approved ? (
                        t("pair: ok", "eşleşme: onaylı")
                      ) : (
                        t("pair: revoked", "eşleşme: iptal")
                      )}
                      )
                    </span>
                    <span className={s.mono}>
                      {stroopsToDecimal(BigInt(g.spent))} / {stroopsToDecimal(BigInt(g.cap))}{" "}
                      {assetSymbol}
                      {isPausedRevokedPair && remainingBig > 0n
                        ? ` · ${t("reserved", "ayrılmış")} ${stroopsToDecimal(remainingBig)} ${assetSymbol}`
                        : ""}
                    </span>
                  </div>
                );
              })
            ) : (
              <div className={s.dangerBanner} style={{ marginBottom: 0 }}>
                {t(
                  "Malformed grant records rejected (fail-closed).",
                  "Hatalı tahsis kayıtları reddedildi (Otomatik Güvenli Durdurma).",
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      </section>
      </details>

      <CfoMissionReceipt
        staticEvidence={staticEvidence}
        livePayload={live}
        explorerBase={explorerBase}
      />

      </main>

      <footer className={s.footer}>
        <div>
          <strong>{t("Strictly Read-Only Dashboard:", "Kesinlikle Salt Okunur Panel:")}</strong>{" "}
          {t(
            "Zero private keys, zero owner signers, and zero fund-moving public endpoints exist in this app. Contract enforcement uses Soroban ",
            "Bu uygulamada sıfır gizli anahtar, sıfır şirket sahibi imzalayıcı ve fon hareketi yapan hiçbir açık uç nokta yoktur. Sözleşme denetimi Soroban ",
          )}
          <span className={s.mono}>require_auth()</span>{" "}
          {t(
            "+ Owner pair whitelist + SAC transfers.",
            "+ Şirket Sahibi izin listesi + SAC transferleriyle sağlanır.",
          )}
        </div>
        <div className={s.mono}>
          WASM {wasmHash.slice(0, 12)}… ·{" "}
          {t(
            `v1 fallback (${shortAddress(previousV1ContractId)}) at tag v1-trusted-manager · MIT License`,
            `v1 yedek (${shortAddress(previousV1ContractId)}) etiket v1-trusted-manager · MIT Lisansı`,
          )}
        </div>
      </footer>
    </>
  );
}
