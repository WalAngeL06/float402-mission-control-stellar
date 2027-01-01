"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_DEFI_POLICY,
  describePoolData,
  describeSimulationOutcome,
  evaluatePoolGuardrails,
  parsePolicyInputs,
  type DeFiGuardPolicy,
  type GuardrailVerdict,
  type PoolSnapshot,
  type PoolTargetId,
} from "@/lib/sandbox/pool-guard";
import { localizeFormattedNumber, normalizeAmountInput, type Lang } from "@/lib/i18n";
import { useUiPreferences } from "@/lib/ui-preferences";
import s from "./defi-guard.module.css";

// Longer than the server's two 8s attempts; the button must never stay busy forever.
const CLIENT_TIMEOUT_MS = 20_000;
const STROOPS_PER_USDC = 10_000_000n;

const TARGET_OPTIONS: { id: PoolTargetId; labelEn: string; labelTr: string }[] = [
  {
    id: "blend-testnet-v2",
    labelEn: "Blend v2 Testnet (TestnetV2)",
    labelTr: "Blend v2 Testnet (TestnetV2)",
  },
  {
    id: "defindex-testnet",
    labelEn: "DeFindex Testnet Discovery",
    labelTr: "DeFindex Testnet Kasa Tarama",
  },
];

const CHECK_LABEL_TR: Record<string, string> = {
  "Emergency halt switch": "Acil durdurma anahtarı",
  "Safe deployable surplus": "Güvenle değerlendirilebilir fazlalık",
  "Protocol allocation cap": "Protokol tahsis üst sınırı",
  "Live Soroban RPC snapshot": "Canlı Soroban RPC anlık görüntüsü",
  "Snapshot freshness": "Anlık görüntü güncelliği",
  "Stellar Testnet passphrase": "Stellar Testnet ağ parolası",
  "Pool active status": "Havuz aktiflik durumu",
  "Protocol factory verification": "Protokol fabrika doğrulaması",
  "Reserve asset SAC exact match": "Rezerv varlık SAC birebir eşleşmesi",
  "7-decimal Stellar asset precision": "7 ondalıklı Stellar varlık hassasiyeti",
  "Pool utilization circuit breaker": "Havuz kullanım oranı devre kesicisi",
  "Withdrawable pool liquidity": "Çekilebilir havuz likiditesi",
  "Minimum liquidity coverage ratio": "Asgari likidite karşılama oranı",
};

const CHECK_CODE_TR: Record<string, string> = {
  EMERGENCY_HALT: "Acil durdurma",
  ZERO_SAFE_DEPLOYABLE: "Fazlalık yok",
  PROTOCOL_CAP_ZERO: "Limit sıfır",
  RPC_UNAVAILABLE: "Ağ erişilemiyor",
  STALE_SNAPSHOT: "Eski kayıt",
  WRONG_NETWORK: "Yanlış ağ",
  POOL_NOT_ACTIVE: "Havuz pasif",
  FACTORY_UNVERIFIED: "Fabrika onaysız",
  ASSET_MISMATCH: "Varlık uyumsuz",
  DECIMALS_MISMATCH: "Ondalık uyumsuz",
  UTILIZATION_CIRCUIT_BREAKER: "Kullanım limiti aşıldı",
  INSUFFICIENT_POOL_LIQUIDITY: "Yetersiz likidite",
  LIQUIDITY_COVERAGE_BELOW_MIN: "Karşılama düşük",
  UNKNOWN: "Bilinmiyor",
};

function localizeProbeError(msg: string, lang: "en" | "tr"): string {
  if (lang !== "tr") return msg;
  const rejected = /^All (\d+)\/\d+ sampled DeFindex Testnet vaults rejected during simulation \((.*)\)\.$/.exec(msg);
  if (rejected) {
    return `Taranan ${rejected[1]} DeFindex Testnet kasasının tamamı simülasyon sırasında reddedildi (${rejected[2]}).`;
  }
  const silent = /^No usable answer from (\d+)\/(\d+) sampled DeFindex Testnet vaults/.exec(msg);
  if (silent) {
    return `Taranan ${silent[2]} DeFindex Testnet kasasından ${silent[1]} tanesi yanıt vermedi.`;
  }
  if (/No official USDC/i.test(msg)) {
    return "Taranan DeFindex Testnet kasalarında resmi Circle Testnet USDC SAC varlığı bulunamadı.";
  }
  if (/timeout|aborted/i.test(msg)) {
    return "Soroban Testnet RPC sorgusu zaman aşımına uğradı.";
  }
  return `Soroban Testnet RPC denetim hatası: ${msg}`;
}

function localizeCheckDetail(
  item: GuardrailVerdict["checks"][number],
  lang: "en" | "tr",
  policy: DeFiGuardPolicy,
  snapshot: PoolSnapshot | null,
): string {
  if (lang !== "tr") return item.detail;
  const d = item.detail;
  switch (item.label) {
    case "Emergency halt switch":
      return item.passed
        ? "Acil durdurma anahtarı kapalı."
        : "Acil durdurma etkin; tüm DeFi değerlendirmeleri engellendi.";
    case "Safe deployable surplus": {
      const m = /is ([\d.,]+) USDC/.exec(d);
      return item.passed && m
        ? `Güvenle değerlendirilebilir fazlalık ${localizeFormattedNumber(m[1], "tr")} USDC.`
        : "Güvenle değerlendirilebilir fazlalık 0 USDC; hiçbir fon değerlendirilemez.";
    }
    case "Protocol allocation cap": {
      const m = /is ([\d.,]+) USDC/.exec(d);
      return item.passed && m
        ? `Aday tahsis tutarı ${localizeFormattedNumber(m[1], "tr")} USDC.`
        : "Etkin tahsis üst sınırı 0 USDC (protokol limiti veya tek protokol pay sınırı 0).";
    }
    case "Live Soroban RPC snapshot": {
      if (item.passed && snapshot) {
        return `Defter ${snapshot.latestLedger} üzerinde canlı anlık görüntü doğrulandı.`;
      }
      if (!snapshot) {
        return "Soroban RPC üzerinden henüz canlı havuz anlık görüntüsü alınmadı.";
      }
      if (snapshot.probeError) {
        return `RPC denetimi hata bildirdi: ${localizeProbeError(snapshot.probeError, "tr")}`;
      }
      if (d.includes("latestLedger")) {
        return `Geçersiz veya eksik son defter numarası (${String(snapshot.latestLedger)}).`;
      }
      return "Anlık görüntü geçersiz tam sayı olmayan stroop bakiye alanları içeriyor.";
    }
    case "Snapshot freshness": {
      if (item.code === "UNKNOWN") {
        return "Doğrulanmış havuz verisi yok; güncellik teyit edilemiyor.";
      }
      if (item.passed) {
        return `Anlık görüntü ${policy.maxSnapshotAgeSec} sn güncellik penceresi içinde.`;
      }
      if (d.includes("future")) {
        return "Anlık görüntü zaman damgası 60 saniyeden fazla ileride.";
      }
      if (d.includes("unparseable")) {
        return "Anlık görüntü zaman damgası okunamadı.";
      }
      return `Anlık görüntü eskidi (en fazla ${policy.maxSnapshotAgeSec} sn sınırını aştı).`;
    }
    case "Stellar Testnet passphrase":
      return item.passed
        ? "Ağ parolası Stellar Testnet ile eşleşiyor."
        : `Beklenmeyen ağ parolası: "${snapshot?.networkPassphrase ?? ""}".`;
    case "Pool active status":
      return item.passed
        ? "Havuz aktif (durum 0)."
        : snapshot?.poolStatus == null
          ? "Havuz durumu okunamadı; aktif olduğu doğrulanamıyor."
        : `Havuz aktif değil (aktif=${String(snapshot?.poolActive)}, durum=${String(snapshot?.poolStatus)}).`;
    case "Protocol factory verification":
      return item.passed
        ? policy.requireFactoryVerified
          ? `Havuz fabrika sözleşmesi tarafından doğrulandı (${snapshot?.factoryContractId ?? "bilinmiyor"}).`
          : "Politika gereği fabrika doğrulaması zorunlu değil."
        : "Havuz resmi protokol fabrika sözleşmesi tarafından doğrulanmadı.";
    case "Reserve asset SAC exact match":
      if (item.passed) {
        return `Rezerv varlık beklenen resmi USDC SAC sözleşmesi ile birebir eşleşiyor.`;
      }
      if (snapshot?.reserveAssetSymbol === "USDC") {
        return `Yalnızca "USDC" sembol eşleşmesi reddedildi: havuz rezerv SAC sözleşmesi beklenen resmi USDC SAC ile eşleşmiyor.`;
      }
      return "Havuz rezerv varlık SAC sözleşmesi beklenen resmi USDC SAC ile eşleşmiyor.";
    case "7-decimal Stellar asset precision":
      return item.passed
        ? "Rezerv varlık standart 7 ondalıklı Stellar hassasiyetini kullanıyor."
        : snapshot?.reserveDecimals == null
          ? "Rezerv varlığın ondalık bilgisi okunamadı; 7 ondalık doğrulanamıyor."
        : `Rezerv varlık ondalık sayısı (${String(snapshot?.reserveDecimals)}) 7 olmalıdır.`;
    case "Pool utilization circuit breaker": {
      if (item.code === "UNKNOWN") {
        return "Doğrulanmış havuz bakiyesi yok; kullanım oranı değerlendirilemiyor.";
      }
      if (d.includes("is invalid")) {
        return "Bildirilen havuz kullanım oranı geçersiz.";
      }
      const pcts = d.match(/\d+\.\d+%/g);
      if (item.passed && pcts && pcts.length >= 2) {
        return `Etkin kullanım oranı (${localizeFormattedNumber(pcts[0], "tr")}), ${localizeFormattedNumber(pcts[1], "tr")} üst sınırı içinde.`;
      }
      if (!item.passed && pcts && pcts.length >= 2) {
        return `Kullanım oranı devre kesicisi tetiklendi: ${localizeFormattedNumber(pcts[0], "tr")} oranı ${localizeFormattedNumber(pcts[pcts.length - 1], "tr")} sınırını aşıyor.`;
      }
      return "Havuz kullanım oranı kontrolü başarısız oldu.";
    }
    case "Withdrawable pool liquidity": {
      if (d.includes("skipped")) {
        return "Değerlendirme talebi yok; likidite kontrolü atlandı.";
      }
      const amounts = d.match(/[\d.,]+ USDC/g);
      if (item.passed && amounts && amounts.length >= 2) {
        return `Çekilebilir likidite (${localizeFormattedNumber(amounts[0], "tr")}), talep edilen ${localizeFormattedNumber(amounts[1], "tr")} tutarını karşılıyor.`;
      }
      if (!item.passed && amounts && amounts.length >= 2) {
        return `Çekilebilir likidite (${localizeFormattedNumber(amounts[0], "tr")}), talep edilen ${localizeFormattedNumber(amounts[1], "tr")} tutarının altında.`;
      }
      return "Çekilebilir havuz likiditesi okunamadı.";
    }
    case "Minimum liquidity coverage ratio": {
      if (d.includes("skipped")) {
        return "Değerlendirme talebi yok; karşılama oranı kontrolü atlandı.";
      }
      const mults = d.match(/\d+\.\d+x/g);
      if (item.passed && mults && mults.length >= 2) {
        return `Likidite karşılama oranı (${localizeFormattedNumber(mults[0], "tr")}), en az ${localizeFormattedNumber(mults[1], "tr")} hedefini karşılıyor.`;
      }
      if (!item.passed && mults && mults.length >= 2) {
        return `Likidite karşılama oranı (${localizeFormattedNumber(mults[0], "tr")}), en az ${localizeFormattedNumber(mults[1], "tr")} hedefinin altında.`;
      }
      return "Likidite karşılama oranı hesaplanamadı.";
    }
    default:
      return d;
  }
}

type RawPolicyState = {
  maxUtilPct: string;
  minCoverageMultiple: string;
  maxSharePct: string;
  protocolCapUsdc: string;
  emergencyHalt: boolean;
};

const INITIAL_POLICY_INPUTS: RawPolicyState = {
  maxUtilPct: "85",
  minCoverageMultiple: "2",
  maxSharePct: "50",
  protocolCapUsdc: "5000",
  emergencyHalt: false,
};

/** Short status for a failed check. "Unavailable" is only used when the network was asked and failed. */
function checkStatusLabel(
  item: GuardrailVerdict["checks"][number],
  snapshot: PoolSnapshot | null,
  fetchFailed: boolean,
  lang: Lang,
): string {
  if (item.code === "RPC_UNAVAILABLE") {
    if (!snapshot && !fetchFailed) return lang === "tr" ? "Bekleniyor" : "NOT CHECKED YET";
    if (snapshot?.probeFailure === "rejected") {
      return lang === "tr" ? "Havuz verisi yok" : "NO POOL DATA";
    }
  }
  return lang === "tr" ? (CHECK_CODE_TR[item.code] ?? item.code) : item.code;
}

function fmtUsdc7(stroops: bigint): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = (abs / STROOPS_PER_USDC)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (abs % STROOPS_PER_USDC).toString().padStart(7, "0");
  return `${neg ? "−" : ""}${whole}.${frac}`;
}

function parseStroopsSafe(raw: string | undefined): bigint {
  if (!raw || !/^\d+$/.test(raw)) return 0n;
  return BigInt(raw);
}

function fmtBpsPct(bps: number): string {
  const clamped = Math.max(0, Math.min(10_000, Math.trunc(bps)));
  const whole = Math.trunc(clamped / 100);
  const frac = String(clamped % 100).padStart(2, "0");
  return `${whole}.${frac}%`;
}

function fmtLedger(ledger: number): string {
  if (!Number.isInteger(ledger) || ledger <= 0) return "None";
  return ledger.toLocaleString("en-US");
}

export default function DefiGuardPanel({
  safeDeployableStroops,
  expectedAssetContractId,
  disabled,
}: {
  safeDeployableStroops: bigint;
  expectedAssetContractId: string;
  disabled: boolean;
}) {
  const { lang, t } = useUiPreferences();
  const usdc7 = (stroops: bigint) => localizeFormattedNumber(fmtUsdc7(stroops), lang);
  const bpspct = (bps: number) => localizeFormattedNumber(fmtBpsPct(bps), lang);
  const ledger = (value: number) => localizeFormattedNumber(fmtLedger(value), lang);
  const [target, setTarget] = useState<PoolTargetId>("blend-testnet-v2");
  const [policyInputs, setPolicyInputs] = useState<RawPolicyState>(INITIAL_POLICY_INPUTS);

  const [loading, setLoading] = useState(false);
  const [snapshot, setSnapshot] = useState<PoolSnapshot | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);

  // Abort any in-flight RPC call on unmount.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Tick every second while a snapshot is loaded so >60s snapshots visibly expire fail-closed.
  useEffect(() => {
    if (!snapshot) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [snapshot]);

  function handleTargetChange(nextTarget: PoolTargetId) {
    abortRef.current?.abort();
    abortRef.current = null;
    reqSeqRef.current += 1;
    setLoading(false);
    setTarget(nextTarget);
    setSnapshot(null);
    setFetchError(null);
  }

  async function inspectLivePool() {
    if (disabled) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++reqSeqRef.current;

    setLoading(true);
    setFetchError(null);
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_TIMEOUT_MS);

    try {
      const res = await fetch(
        `/api/treasury/pool-live?target=${encodeURIComponent(target)}&simulate=1`,
        {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        },
      );
      const data: unknown = await res.json().catch(() => null);
      if (reqSeqRef.current !== reqId) return;

      if (!res.ok || !data || typeof data !== "object") {
        const msg =
          data &&
          typeof data === "object" &&
          "error" in data &&
          typeof (data as { error?: unknown }).error === "string"
            ? (data as { error: string }).error
            : t(
                `Live pool inspection failed (HTTP ${res.status}).`,
                `Canlı havuz incelemesi başarısız (HTTP ${res.status}).`,
              );
        setSnapshot(null);
        setFetchError(msg);
        return;
      }

      setSnapshot(data as PoolSnapshot);
      setNowMs(Date.now());
    } catch (err) {
      if ((controller.signal.aborted && !timedOut) || reqSeqRef.current !== reqId) return;
      setSnapshot(null);
      setFetchError(
        timedOut
          ? t(
              "Stellar Testnet did not answer in time. Press the button again.",
              "Stellar Testnet zamanında yanıt vermedi. Düğmeye yeniden basın.",
            )
          : err instanceof Error && err.message
          ? err.message
          : t(
              "Soroban Testnet RPC inspection failed.",
              "Soroban Testnet RPC incelemesi başarısız oldu.",
            ),
      );
    } finally {
      window.clearTimeout(timer);
      if (reqSeqRef.current === reqId) {
        setLoading(false);
      }
    }
  }

  const parsedPolicy = useMemo<{ policy: DeFiGuardPolicy | null; error: string | null }>(() => {
    try {
      const policy = parsePolicyInputs({
        ...policyInputs,
        maxUtilPct: normalizeAmountInput(policyInputs.maxUtilPct, lang),
        minCoverageMultiple: normalizeAmountInput(policyInputs.minCoverageMultiple, lang),
        maxSharePct: normalizeAmountInput(policyInputs.maxSharePct, lang),
        protocolCapUsdc: normalizeAmountInput(policyInputs.protocolCapUsdc, lang),
        expectedAssetContractId,
      });
      return { policy, error: null };
    } catch (err) {
      return {
        policy: null,
        error:
          err instanceof Error && err.message
            ? err.message
            : t(
                "Invalid guardrail policy inputs. All deployments are blocked fail-closed.",
                "Geçersiz koruma politikası girişleri. Tüm değerlendirmeler Otomatik Güvenli Durdurma ile engellendi.",
              ),
      };
    }
  }, [policyInputs, expectedAssetContractId, lang, t]);

  const verdict = useMemo<GuardrailVerdict | null>(() => {
    if (disabled || !parsedPolicy.policy) return null;
    try {
      return evaluatePoolGuardrails({
        safeDeployableStroops,
        snapshot,
        policy: parsedPolicy.policy,
        nowMs,
      });
    } catch {
      return null;
    }
  }, [disabled, parsedPolicy.policy, safeDeployableStroops, snapshot, nowMs]);

  const effectivePolicy = parsedPolicy.policy ?? DEFAULT_DEFI_POLICY;
  const isEligible = !disabled && verdict !== null && verdict.status === "ELIGIBLE_UNSIGNED_ONLY";
  const isAwaitingInspection =
    !disabled &&
    snapshot === null &&
    !loading &&
    !fetchError &&
    !policyInputs.emergencyHalt &&
    parsedPolicy.error === null;
  const approvedStroops = isEligible && verdict ? verdict.approvedStroops : 0n;
  const requestedStroops = verdict ? verdict.requestedStroops : 0n;

  const snapshotAgeSec = useMemo(() => {
    if (!snapshot) return null;
    const parsed = Date.parse(snapshot.checkedAt);
    if (!Number.isFinite(parsed)) return null;
    return Math.max(0, Math.floor((nowMs - parsed) / 1000));
  }, [snapshot, nowMs]);

  const snapshotStale =
    snapshotAgeSec !== null && snapshotAgeSec > effectivePolicy.maxSnapshotAgeSec;

  const poolData = snapshot ? describePoolData(snapshot) : null;
  const simOutcome = snapshot ? describeSimulationOutcome(snapshot) : null;

  const assetMatches =
    snapshot !== null && snapshot.reserveAssetContractId === expectedAssetContractId;

  const utilTripped =
    snapshot !== null && snapshot.utilizationBps > effectivePolicy.maxUtilizationBps;

  const utilBarWidthPct = snapshot
    ? Math.min(100, Math.max(0, snapshot.utilizationBps / 100))
    : 0;
  const thresholdMarkerPct = Math.min(
    100,
    Math.max(0, effectivePolicy.maxUtilizationBps / 100),
  );

  return (
    <section className={s.card} data-testid="defi-guard-panel">
      <div className={s.head}>
        <h2>
          {t(
            "Controlled DeFi Guardrails & Live Testnet Pool Inspector",
            "Kontrollü DeFi Koruma Kuralları ve Canlı Testnet Havuz Denetçisi",
          )}
        </h2>
        <span className={s.pillDark}>
          {t("READ-ONLY SOROBAN RPC", "SALT OKUNUR SOROBAN RPC")}
        </span>
      </div>

      <p className={s.subtitle}>
        {t(
          "Inspect live Stellar Testnet pools with fail-closed circuit breakers.",
          "Canlı Stellar Testnet havuzlarını otomatik güvenli durdurma kurallarıyla denetleyin.",
        )}
      </p>

      <div className={s.readonlyNotice} data-testid="defi-readonly-notice">
        {t(
          "Read-only Soroban RPC only. Zero private keys, zero signing, zero fund movement.",
          "Yalnızca salt okunur Soroban RPC. Sıfır gizli anahtar, sıfır imzalama, sıfır fon hareketi.",
        )}
      </div>

      <div className={s.inspectorBar}>
        <label className={s.selectLabel}>
          {t("Live Stellar Testnet target", "Canlı Stellar Testnet hedefi")}
          <select
            className={s.selectInput}
            aria-label={t("Testnet DeFi pool target", "Testnet DeFi havuz hedefi")}
            data-testid="defi-target-select"
            value={target}
            disabled={disabled}
            onChange={(e) => handleTargetChange(e.target.value as PoolTargetId)}
          >
            {TARGET_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {lang === "tr" ? opt.labelTr : opt.labelEn}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className={s.inspectBtn}
          data-testid="defi-inspect-btn"
          disabled={disabled || loading}
          onClick={() => void inspectLivePool()}
        >
          {loading
            ? t("Inspecting Testnet RPC…", "Testnet RPC denetleniyor…")
            : t("Inspect Live Testnet Pool", "Canlı Testnet Havuzunu Denetle")}
        </button>
      </div>

      <div className={s.policyBox}>
        <div className={s.policyHeader}>
          <strong>
            {t(
              "Guardrail Policy Thresholds (Fail-Closed)",
              "Koruma Politikası Eşikleri (Otomatik Güvenli Durdurma)",
            )}
          </strong>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setPolicyInputs(INITIAL_POLICY_INPUTS)}
          >
            {t("Reset policy defaults", "Varsayılanları sıfırla")}
          </button>
        </div>

        <div className={s.policyGrid}>
          <label className={s.policyField}>
            {t("Max Pool Utilization (%)", "Maks. Havuz Kullanım Oranı (%)")}
            <input
              type="text"
              inputMode="decimal"
              aria-label={t("Max Pool Utilization (%)", "Maks. Havuz Kullanım Oranı (%)")}
              data-testid="policy-max-util"
              disabled={disabled}
              value={policyInputs.maxUtilPct}
              onChange={(e) =>
                setPolicyInputs((prev) => ({ ...prev, maxUtilPct: e.target.value }))
              }
            />
          </label>

          <label className={s.policyField}>
            {t("Min Liquidity Coverage (x)", "Asgari Likidite Karşılama (x)")}
            <input
              type="text"
              inputMode="decimal"
              aria-label={t("Min Liquidity Coverage (x)", "Asgari Likidite Karşılama (x)")}
              data-testid="policy-min-coverage"
              disabled={disabled}
              value={policyInputs.minCoverageMultiple}
              onChange={(e) =>
                setPolicyInputs((prev) => ({ ...prev, minCoverageMultiple: e.target.value }))
              }
            />
          </label>

          <label className={s.policyField}>
            {t("Max Share of Safe Deployable (%)", "Güvenle Değerlendirilebilir Maks. Pay (%)")}
            <input
              type="text"
              inputMode="decimal"
              aria-label={t("Max Share of Safe Deployable (%)", "Güvenle Değerlendirilebilir Maks. Pay (%)")}
              data-testid="policy-max-share"
              disabled={disabled}
              value={policyInputs.maxSharePct}
              onChange={(e) =>
                setPolicyInputs((prev) => ({ ...prev, maxSharePct: e.target.value }))
              }
            />
          </label>

          <label className={s.policyField}>
            {t("Per-Protocol Cap (USDC)", "Protokol Başına Üst Sınır (USDC)")}
            <input
              type="text"
              inputMode="decimal"
              aria-label={t("Per-Protocol Cap (USDC)", "Protokol Başına Üst Sınır (USDC)")}
              data-testid="policy-protocol-cap"
              disabled={disabled}
              value={policyInputs.protocolCapUsdc}
              onChange={(e) =>
                setPolicyInputs((prev) => ({ ...prev, protocolCapUsdc: e.target.value }))
              }
            />
          </label>
        </div>

        <label
          className={`${s.haltToggle} ${policyInputs.emergencyHalt ? s.haltToggleActive : ""}`}
        >
          <span className={s.haltToggleLeft}>
            <input
              type="checkbox"
              aria-label={t("Emergency Halt (Kill-Switch)", "Acil Durdurma (Kesici Anahtar)")}
              data-testid="policy-emergency-halt"
              disabled={disabled}
              checked={policyInputs.emergencyHalt}
              onChange={(e) =>
                setPolicyInputs((prev) => ({ ...prev, emergencyHalt: e.target.checked }))
              }
            />
            {t("Emergency Halt (Kill-Switch)", "Acil Durdurma (Kesici Anahtar)")}
          </span>
          <span className={policyInputs.emergencyHalt ? s.pillBad : s.pillOk}>
            {policyInputs.emergencyHalt
              ? t("HALT ACTIVE", "DURDURMA AKTİF")
              : t("OFF", "KAPALI")}
          </span>
        </label>
      </div>

      {parsedPolicy.error && (
        <div role="alert" className={s.alertBox} data-testid="defi-policy-error">
          {t("Policy validation failed (fail-closed):", "Politika doğrulaması başarısız (Otomatik Güvenli Durdurma):")}{" "}
          {parsedPolicy.error}
        </div>
      )}

      {fetchError && (
        <div role="alert" className={s.alertBox} data-testid="defi-fetch-error">
          {t("Live RPC inspection error (fail-closed):", "Canlı RPC inceleme hatası (Otomatik Güvenli Durdurma):")}{" "}
          {fetchError}
        </div>
      )}

      <div
        className={`${s.verdictBanner} ${
          isEligible
            ? s.verdictEligible
            : isAwaitingInspection
              ? s.verdictNeutral
              : s.verdictBlocked
        }`}
        data-testid="defi-verdict-banner"
        role="status"
      >
        <div className={s.verdictTop}>
          <span
            className={`${s.verdictBadge} ${
              isEligible
                ? s.verdictBadgeEligible
                : isAwaitingInspection
                  ? s.verdictBadgeNeutral
                  : s.verdictBadgeBlocked
            }`}
            data-testid="defi-verdict-badge"
          >
            {isEligible
              ? t(
                  `ELIGIBLE (UNSIGNED PREVIEW ONLY) — ${usdc7(approvedStroops)} USDC`,
                  `UYGUN (YALNIZCA İMZASIZ ÖNİZLEME) — ${usdc7(approvedStroops)} USDC`,
                )
              : isAwaitingInspection
                ? t(
                    `Awaiting Live Pool Inspection — ${usdc7(0n)} USDC`,
                    `Canlı Havuz Denetimi Bekleniyor — ${usdc7(0n)} USDC`,
                  )
                : t(
                    `BLOCKED — ${usdc7(0n)} USDC APPROVED`,
                    "İŞLEM ENGELLENDİ — 0,00 USDC onaylandı",
                  )}
          </span>

          {snapshotAgeSec !== null && (
            <span
              className={!poolData?.snapshotKnown || snapshotStale ? s.pillBad : s.pillOk}
              data-testid="defi-freshness"
            >
              {!poolData?.snapshotKnown
                ? t("UNKNOWN (no pool data)", "BİLİNMİYOR (havuz verisi yok)")
                : snapshotStale
                ? t(
                    `STALE SNAPSHOT (${snapshotAgeSec}s > ${effectivePolicy.maxSnapshotAgeSec}s)`,
                    `ESKİ ANLIK GÖRÜNTÜ (${snapshotAgeSec}s > ${effectivePolicy.maxSnapshotAgeSec}s)`,
                  )
                : t(
                    `FRESH (${snapshotAgeSec}s / ${effectivePolicy.maxSnapshotAgeSec}s)`,
                    `GÜNCEL (${snapshotAgeSec}s / ${effectivePolicy.maxSnapshotAgeSec}s)`,
                  )}
            </span>
          )}
        </div>

        <div className={s.verdictMeta}>
          <div className={s.verdictMetaItem}>
            <span>{t("Safe deployable input", "Güvenle değerlendirilebilir girdi")}</span>
            <strong>{usdc7(safeDeployableStroops)} USDC</strong>
          </div>
          <div className={s.verdictMetaItem}>
            <span>{t("Policy-capped candidate", "Politika limitli aday")}</span>
            <strong>{usdc7(requestedStroops)} USDC</strong>
          </div>
          <div className={s.verdictMetaItem}>
            <span>{t("Approved preview amount", "Onaylanan önizleme tutarı")}</span>
            <strong data-testid="defi-approved-amount">{usdc7(approvedStroops)} USDC</strong>
          </div>
        </div>
      </div>

      {snapshot && (
        <div className={s.telemetryGrid} data-testid="defi-telemetry">
          <div className={s.telemetryCard}>
            <span className={s.telemetryLabel}>{t("Latest Ledger", "Son Defter")}</span>
            <span className={s.telemetryValue} data-testid="defi-latest-ledger">
              {snapshot.latestLedger > 0 ? ledger(snapshot.latestLedger) : t("None", "Yok")}
            </span>
            <span className={s.telemetrySub}>
              {snapshot.protocolName} · {snapshot.checkedAt}
            </span>
          </div>

          <div className={s.telemetryCard}>
            <span className={s.telemetryLabel}>
              {t("Factory Verified & Pool Status", "Fabrika Doğrulaması ve Havuz Durumu")}
            </span>
            <div className={s.head}>
              <span className={snapshot.factoryVerified ? s.pillOk : s.pillBad}>
                {snapshot.factoryVerified
                  ? t("Factory Verified", "Fabrika Doğrulandı")
                  : t("Factory Unverified", "Fabrika Doğrulanmadı")}
              </span>
              <span className={snapshot.poolActive && snapshot.poolStatus === 0 ? s.pillOk : s.pillBad}>
                {snapshot.poolActive && snapshot.poolStatus === 0
                  ? t("Pool Active (status 0)", "Havuz Aktif (durum 0)")
                  : t(
                      `Inactive / Archived (${snapshot.poolStatus ?? "N/A"})`,
                      `Pasif / Arşivli (${snapshot.poolStatus ?? "Yok"})`,
                    )}
              </span>
            </div>
            <span className={s.telemetrySub}>
              {t("Pool:", "Havuz:")} {snapshot.poolContractId}
              {snapshot.factoryContractId
                ? ` · ${t("Factory:", "Fabrika:")} ${snapshot.factoryContractId}`
                : ""}
            </span>
            {typeof snapshot.vaultCount === "number" && (
              <span className={s.telemetrySub} data-testid="defi-vault-counts">
                {t("Discovered vaults:", "Keşfedilen kasalar:")} {snapshot.vaultCount} ·{" "}
                {t("Sampled:", "Örneklenen:")} {snapshot.checkedVaultCount ?? 0} ·{" "}
                {t("Failed:", "Başarısız:")} {snapshot.failedVaultCount ?? 0} ·{" "}
                {t("Official USDC matches:", "Resmi USDC eşleşmeleri:")}{" "}
                {snapshot.officialUsdcMatches ?? 0}
              </span>
            )}
          </div>

          <div className={`${s.telemetryCard} ${s.telemetryCardFull}`}>
            <div className={s.head}>
              <span className={s.telemetryLabel}>
                {t(
                  'Asset Identity Verification (Never Trust "USDC" Symbol Alone)',
                  'Varlık Kimliği Doğrulaması (Tek Başına "USDC" Sembolüne Güvenilmez)',
                )}
              </span>
              <span className={assetMatches ? s.pillOk : s.pillBad} data-testid="defi-asset-badge">
                {assetMatches ? t("EXACT SAC MATCH", "BİREBİR SAC EŞLEŞMESİ") : "AssetMismatch"}
              </span>
            </div>
            <div className={s.sacCompare}>
              <div className={s.sacBox}>
                <span className={s.telemetryLabel}>
                  {t("Expected Official USDC SAC", "Beklenen Resmi USDC SAC")}
                </span>
                <code className={s.sacId}>{expectedAssetContractId}</code>
                <span className={s.telemetrySub}>
                  {t(
                    "Official Circle Testnet USDC (7 decimals)",
                    "Resmi Circle Testnet USDC (7 ondalık)",
                  )}
                </span>
              </div>
              <div
                className={`${s.sacBox} ${assetMatches ? s.sacBoxMatch : s.sacBoxMismatch}`}
              >
                <span className={s.telemetryLabel}>
                  {t("Observed Pool Reserve SAC", "Gözlenen Havuz Rezerv SAC")}
                </span>
                <code className={s.sacId}>
                  {snapshot.reserveAssetContractId ?? t("None found", "Bulunamadı")}
                </code>
                <span className={s.telemetrySub}>
                  {t("Symbol:", "Sembol:")} {snapshot.reserveAssetSymbol ?? t("N/A", "Yok")} ·{" "}
                  {t("Decimals:", "Ondalık:")} {snapshot.reserveDecimals ?? t("N/A", "Yok")}
                  {!assetMatches && snapshot.reserveAssetSymbol === "USDC"
                    ? t(' · Symbol-only "USDC" rejected', ' · Yalnızca sembol bazlı "USDC" reddedildi')
                    : ""}
                </span>
              </div>
            </div>
          </div>

          <div className={s.telemetryCard}>
            <span className={s.telemetryLabel}>
              {t("Available Withdrawable Liquidity", "Çekilebilir Havuz Likiditesi")}
            </span>
            <span className={s.telemetryValue} data-testid="defi-liquidity">
              {usdc7(parseStroopsSafe(snapshot.availableLiquidityStroops))} USDC
            </span>
            <span className={s.telemetrySub}>
              {t("Supplied:", "Arz:")}{" "}
              {usdc7(parseStroopsSafe(snapshot.totalSuppliedStroops))} ·{" "}
              {t("Borrowed:", "Ödünç:")}{" "}
              {usdc7(parseStroopsSafe(snapshot.totalBorrowedStroops))} ·{" "}
              {t("Backstop credit:", "Backstop kredisi:")}{" "}
              {usdc7(parseStroopsSafe(snapshot.backstopCreditStroops))}
            </span>
          </div>

          <div className={s.telemetryCard}>
            <div className={s.utilHeader}>
              <span className={s.telemetryLabel}>
                {t("Live Pool Utilization vs Cap", "Canlı Havuz Kullanım Oranı ve Üst Sınır")}
              </span>
              <span
                className={!poolData?.utilizationKnown || utilTripped ? s.pillBad : s.pillOk}
                data-testid="defi-utilization"
              >
                {poolData?.utilizationKnown
                  ? bpspct(snapshot.utilizationBps)
                  : t("UNKNOWN", "BİLİNMİYOR")}{" "}
                / {t("Max", "Maks.")}{" "}
                {bpspct(effectivePolicy.maxUtilizationBps)}
              </span>
            </div>
            <div className={s.utilTrack} aria-hidden="true">
              <div
                className={`${s.utilFill} ${utilTripped ? s.utilFillTripped : s.utilFillOk}`}
                style={{ width: `${utilBarWidthPct}%` }}
              />
              <div
                className={s.utilThreshold}
                style={{ left: `${thresholdMarkerPct}%` }}
                title={`${t("Policy cap:", "Politika üst sınırı:")} ${bpspct(effectivePolicy.maxUtilizationBps)}`}
              />
            </div>
            <span className={s.telemetrySub}>
              {!poolData?.utilizationKnown
                ? t(
                    "No verified pool balances; utilization cannot be evaluated.",
                    "Doğrulanmış havuz bakiyesi yok; kullanım oranı değerlendirilemiyor.",
                  )
                : utilTripped
                ? t(
                    "Circuit breaker tripped: live utilization exceeds configured policy cap.",
                    "Devre kesici tetiklendi: canlı kullanım oranı belirlenen politika üst sınırını aşıyor.",
                  )
                : t(
                    "Within configured policy utilization threshold.",
                    "Belirlenen politika kullanım oranı eşiği içinde.",
                  )}
              {snapshot.poolMaxUtilBps !== null
                ? t(
                    ` Pool protocol max_util: ${bpspct(snapshot.poolMaxUtilBps)}.`,
                    ` Havuz protokolü max_util: ${bpspct(snapshot.poolMaxUtilBps)}.`,
                  )
                : ""}
            </span>
          </div>
        </div>
      )}

      {snapshot?.probeError && (
        <div role="alert" className={s.alertBox} data-testid="defi-probe-error">
          {t("Live Testnet Probe Diagnostic:", "Canlı Testnet Denetim Tanısı:")}{" "}
          {localizeProbeError(snapshot.probeError, lang)}
        </div>
      )}

      {verdict && (
        <div className={s.checklistSection}>
          <h3>
            {t(
              `Ordered Fail-Closed Guardrail Checklist (${verdict.checks.length} checks)`,
              `Sıralı Otomatik Güvenli Durdurma Kontrol Listesi (${verdict.checks.length} kontrol)`,
            )}
          </h3>
          <ul className={s.checklist} data-testid="defi-checklist">
            {verdict.checks.map((item, idx) => (
              <li
                key={`${item.code}-${item.label}-${idx}`}
                className={`${s.checkItem} ${item.passed ? "" : s.checkItemFailed}`}
              >
                <span className={item.passed ? s.pillOk : s.pillBad}>
                  {item.passed
                    ? t("PASS", "GEÇTİ")
                    : checkStatusLabel(item, snapshot, fetchError !== null, lang)}
                </span>
                <div className={s.checkBody}>
                  <strong>
                    {lang === "tr" ? (CHECK_LABEL_TR[item.label] ?? item.label) : item.label}
                  </strong>
                  <p>{localizeCheckDetail(item, lang, effectivePolicy, snapshot)}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(snapshot?.unsignedSimulation || snapshot?.probeError) && (
        <div className={s.simBox} data-testid="defi-unsigned-sim">
          <div className={s.head}>
            <h3>
              {t(
                "Unsigned Soroban Simulation Evidence",
                "İmzasız Soroban Simülasyon Kanıtı",
              )}
            </h3>
            <span
              className={simOutcome === "ok" ? s.pillOk : s.pillBad}
              data-testid="defi-sim-status"
            >
              {simOutcome === "ok"
                ? t("Simulated OK", "Simülasyon Başarılı")
                : simOutcome === "rejected"
                  ? t("Rejected during simulation", "Simülasyon sırasında reddedildi")
                  : t("Simulation not completed", "Simülasyon tamamlanamadı")}
            </span>
          </div>

          <div className={s.simGrid}>
            <div className={s.simRow}>
              <span>{t("Simulated action", "Simüle edilen işlem")}</span>
              <strong>
                {snapshot.unsignedSimulation?.action ??
                  (snapshot.targetId === "defindex-testnet"
                    ? t(
                        "get_assets (vault discovery probe)",
                        "get_assets (kasa keşif sorgusu)",
                      )
                    : t("Pool state read", "Havuz durumu okuması"))}
              </strong>
            </div>
            <div className={s.simRow}>
              <span>{t("Tx Hash", "İşlem Hash'i")}</span>
              <strong data-testid="defi-sim-txhash">
                {t("None (unsigned simulation)", "Yok (imzasız simülasyon)")}
              </strong>
            </div>
            <div className={s.simRow}>
              <span>{t("Min Resource Fee", "Asgari Kaynak Ücreti")}</span>
              <strong>
                {snapshot.unsignedSimulation?.minResourceFee
                  ? lang === "tr"
                    ? `${snapshot.unsignedSimulation.minResourceFee} stroop`
                    : `${snapshot.unsignedSimulation.minResourceFee} stroops`
                  : t("None", "Yok")}
              </strong>
            </div>
            <div className={s.simRow}>
              <span>{t("Signing & Broadcast", "İmzalama ve Yayın")}</span>
              <strong>
                {t(
                  "Unsigned read-only RPC call only",
                  "Yalnızca imzasız salt okunur RPC çağrısı",
                )}
              </strong>
            </div>
          </div>

          <pre className={s.simDiagnostic} data-testid="defi-sim-diagnostic">
            {snapshot.unsignedSimulation?.diagnostic ??
              localizeProbeError(snapshot.probeError ?? "", lang)}
          </pre>
        </div>
      )}
    </section>
  );
}
