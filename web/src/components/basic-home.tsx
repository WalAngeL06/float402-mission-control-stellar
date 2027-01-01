"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { localizeFormattedNumber, normalizeAmountInput } from "@/lib/i18n";
import { calculate } from "@/lib/sandbox/treasury";
import { formatAssetAmount, shareBps } from "@/lib/stellar/format";
import { useUiPreferences } from "@/lib/ui-preferences";
import s from "./basic-home.module.css";

export interface BasicHomeProps {
  fundedTotal: string;
  spentTotal: string;
  refundedTotal: string;
  assetSymbol: string;
}

interface CashPreset {
  id: string;
  labelEn: string;
  labelTr: string;
  cash: string;
  bills: string;
  cushion: string;
}

const PRESETS: readonly CashPreset[] = [
  {
    id: "small",
    labelEn: "Small Team 15,000",
    labelTr: "Küçük Ekip 15.000",
    cash: "15000",
    bills: "10500",
    cushion: "2500",
  },
  {
    id: "agency",
    labelEn: "Agency 50,000",
    labelTr: "Ajans 50.000",
    cash: "50000",
    bills: "35000",
    cushion: "5000",
  },
  {
    id: "treasury",
    labelEn: "Treasury 120,000",
    labelTr: "Hazine 120.000",
    cash: "120000",
    bills: "68000",
    cushion: "20000",
  },
] as const;

function bpsToPercentCss(bps: bigint): string {
  const clamped = bps < 0n ? 0n : bps > 10_000n ? 10_000n : bps;
  const whole = clamped / 100n;
  const frac = (clamped % 100n).toString(10).padStart(2, "0");
  return `${whole.toString(10)}.${frac}%`;
}

function ShieldIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3l7 3v6c0 4.5-3 7.7-7 9-4-1.3-7-4.5-7-9V6l7-3z" />
      <path d="M9.5 12l2 2 3.5-3.5" />
    </svg>
  );
}

function ReceiptIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z" />
      <path d="M9 8h6M9 12h6M9 16h3.5" />
    </svg>
  );
}

function SafeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 9v1M12 14v1M9 12h1M14 12h1" />
    </svg>
  );
}

export function BasicHome({
  fundedTotal,
  spentTotal,
  refundedTotal,
  assetSymbol,
}: BasicHomeProps) {
  const { lang, setMode, t } = useUiPreferences();
  const router = useRouter();

  const fmtUsdc = (units: bigint) =>
    localizeFormattedNumber(formatAssetAmount(units, "USDC"), lang);
  const zeroUsdc = localizeFormattedNumber("0.00 USDC", lang);

  const [cashInput, setCashInput] = useState("50000");
  const [billsInput, setBillsInput] = useState("35000");
  const [cushionInput, setCushionInput] = useState("5000");

  const checkResult = useMemo(() => {
    try {
      const plan = calculate({
        cash: normalizeAmountInput(cashInput, lang),
        agents: "0",
        payroll: normalizeAmountInput(billsInput, lang),
        invoice: "0",
        buffer: normalizeAmountInput(cushionInput, lang),
        shock: "0",
        rate: "0",
        fee: "0",
        discount: "0",
      });
      return { ok: true as const, plan };
    } catch {
      return { ok: false as const };
    }
  }, [cashInput, billsInput, cushionInput, lang]);

  const invalidField = checkResult.ok
    ? null
    : [
        { raw: cashInput, name: t("Cash you have now", "Şu anki nakdiniz") },
        { raw: billsInput, name: t("Bills & payroll", "Fatura ve maaşlar") },
        { raw: cushionInput, name: t("Emergency cushion", "Acil durum tamponu") },
      ].find(({ raw }) => !/^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(normalizeAmountInput(raw, lang)));

  function applyPreset(preset: CashPreset) {
    setCashInput(preset.cash);
    setBillsInput(preset.bills);
    setCushionInput(preset.cushion);
  }

  function switchToAdvanced() {
    setMode("advanced");
    window.scrollTo({ top: 0, behavior: "instant" }); // The advanced home is a different page; start it at its hero.
  }

  function openTreasuryAdvanced() {
    setMode("advanced");
    router.push("/treasury");
  }

  let billsWidth = "0.00%";
  let cushionWidth = "0.00%";
  let freeWidth = "0.00%";
  let shortfallWidth = "0.00%";

  if (checkResult.ok) {
    const { cash, committed, buffer, ceiling, reserveGap } = checkResult.plan;
    const totalNeed = committed + buffer;
    const denominator = cash >= totalNeed ? cash : totalNeed;
    if (denominator > 0n) {
      if (reserveGap > 0n) {
        const coveredBills = committed <= cash ? committed : cash;
        const cashAfterBills = cash > committed ? cash - committed : 0n;
        const coveredCushion = buffer <= cashAfterBills ? buffer : cashAfterBills;
        billsWidth = bpsToPercentCss(shareBps(coveredBills, denominator));
        cushionWidth = bpsToPercentCss(shareBps(coveredCushion, denominator));
        shortfallWidth = bpsToPercentCss(shareBps(reserveGap, denominator));
      } else {
        billsWidth = bpsToPercentCss(shareBps(committed, denominator));
        cushionWidth = bpsToPercentCss(shareBps(buffer, denominator));
        freeWidth = bpsToPercentCss(shareBps(ceiling, denominator));
      }
    }
  }

  return (
    <div className={s.basicMain}>
      {/* Calm Hero */}
      <section className={s.hero} data-testid="basic-hero" aria-labelledby="basic-hero-title">
        <div className={s.heroGrid}>
          <div className={s.heroCopy}>
            <p className={s.kicker}>
              {t(
                "Plain-Language Start · Stellar Testnet & Local Only",
                "Sade Başlangıç · Yalnızca Stellar Testnet ve Yerel Simülasyon",
              )}
            </p>
            <h1 id="basic-hero-title" className={s.heroTitle}>
              {t(
                "Keep company cash safe while AI teams pay approved bills",
                "AI ekipleri onaylı ödemeleri yaparken şirket nakdini güvende tutun",
              )}
            </h1>
            <p className={s.heroLede}>
              {t(
                "Float402 caps AI spending in USDC on Stellar Testnet — zero real money or private keys.",
                "Float402, Stellar Testnet üzerinde şirket nakdini USDC harcama limitleriyle korur — gerçek para riski yok.",
              )}
            </p>

            <div className={s.heroCta}>
              <Link className={`${s.btn} ${s.btnInk}`} href="/panel">
                {t("Inspect Live On-Chain Proof →", "Canlı Zincir Kanıtını İncele →")}
              </Link>
              <a className={`${s.btn} ${s.btnLine}`} href="#basic-cash-check">
                {t("30-Second Cash Check ↓", "30 Saniyelik Nakit Kontrolü ↓")}
              </a>
            </div>

            <div className={s.advSwitchWrap}>
              <Link className={s.advSwitchBtn} href="/learn">
                {t("Beginner Guide →", "Başlangıç Rehberi →")}
              </Link>
              <button
                type="button"
                className={s.advSwitchBtn}
                onClick={switchToAdvanced}
              >
                {t(
                  "Switch to Advanced (All Screens) →",
                  "İleri Moda Geç (Tüm Ekranlar) →",
                )}
              </button>
            </div>
          </div>

          <aside
            className={s.heroCard}
            aria-label={t("Quick safety summary", "Hızlı güvenlik özeti")}
          >
            <p className={s.heroCardLabel}>
              {t("In 30 seconds", "30 saniyede özet")}
            </p>
            <h2 className={s.heroCardTitle}>
              {t("What Float402 actually does", "Float402 tam olarak ne yapar?")}
            </h2>
            <ul className={s.promiseList}>
              <li className={s.promiseItem}>
                <span className={s.promiseIcon}>
                  <ShieldIcon />
                </span>
                <div className={s.promiseText}>
                  <b>{t("Hard AI spending caps", "Kesin AI harcama limitleri")}</b>
                  <span>
                    {t(
                      `${fundedTotal} ${assetSymbol} locked · ${spentTotal} spent · ${refundedTotal} returned on Testnet.`,
                      `${fundedTotal} ${assetSymbol} kilitli · ${spentTotal} harcandı · ${refundedTotal} Testnet'te iade.`,
                    )}
                  </span>
                </div>
              </li>
              <li className={s.promiseItem}>
                <span className={s.promiseIcon}>
                  <ReceiptIcon />
                </span>
                <div className={s.promiseText}>
                  <b>
                    {t(
                      "Corporate safety console",
                      "Kurumsal güvenlik konsolu",
                    )}
                  </b>
                  <span>
                    {t(
                      "Budgets, invoice checks, and bill-first planning — never trading.",
                      "Bütçe, fatura doğrulama ve nakit planlama — trading değil.",
                    )}
                  </span>
                </div>
              </li>
              <li className={s.promiseItem}>
                <span className={s.promiseIcon}>
                  <SafeIcon />
                </span>
                <div className={s.promiseText}>
                  <b>{t("Zero real money at risk", "Gerçek para riski yok")}</b>
                  <span>
                    {t(
                      "Read-only Stellar Testnet and local simulation — zero private keys.",
                      "Salt okunur Stellar Testnet ve yerel simülasyon — anahtarsız.",
                    )}
                  </span>
                </div>
              </li>
            </ul>
          </aside>
        </div>
      </section>

      {/* 3 Plain-Language Step Cards */}
      <section className={`${s.sec} ${s.secSurface}`} aria-labelledby="basic-steps-title">
        <div className={s.inner}>
          <div className={s.secHead}>
            <p className={s.kicker}>{t("3 Simple Protections", "3 Temel Koruma")}</p>
            <h2 id="basic-steps-title" className={s.secTitle}>
              {t(
                "How Float402 protects company money",
                "Float402 şirket parasını nasıl korur?",
              )}
            </h2>
            <p className={s.secLede}>
              {t(
                "Three clear checkpoints for corporate AI spending.",
                "Kurumsal AI harcamaları için üç net kontrol noktası.",
              )}
            </p>
          </div>

          <ol className={s.stepsGrid}>
            <li className={s.stepCard}>
              <div className={s.stepTop}>
                <span className={s.stepBadge}>01</span>
                <span className={s.stepFact}>
                  {fundedTotal} → {spentTotal} / {refundedTotal} {assetSymbol}
                </span>
              </div>
              <h3 className={s.stepTitle}>
                {t("Set a Hard AI Budget", "Kesin Bir AI Bütçesi Belirle")}
              </h3>
              <p className={s.stepBody}>
                {t(
                  "Lock fixed USDC in a vault; the Owner reclaims unused cash with close().",
                  "Sabit USDC'yi kasaya kilitleyin; Sahip, kullanılmayan tutarı close() ile geri alır.",
                )}
              </p>
              <details className={s.stepDetails}>
                <summary className={s.stepDetailsSum}>
                  {t("More", "Detay")}
                </summary>
                <p className={s.stepDetailsBody}>
                  {t(
                    `Lock a fixed amount (${fundedTotal} ${assetSymbol}) inside a Stellar Soroban vault. Approved AI agents pay approved vendors (${spentTotal} ${assetSymbol}) and the Owner's close() returns the unused ${refundedTotal} ${assetSymbol} — verified on Stellar Testnet.`,
                    `Sabit bir tutarı (${fundedTotal} ${assetSymbol}) Stellar Soroban kasasına kilitleyin. Onaylı AI ajanları yalnızca onaylı tedarikçilere ödeme yapar (${spentTotal} ${assetSymbol}) ve kullanılmayan ${refundedTotal} ${assetSymbol}, Sahip close() çağırınca şirkete döner — Stellar Testnet üzerinde doğrulandı.`,
                  )}
                </p>
              </details>
              <Link className={s.stepLink} href="/panel">
                {t("Open Mission Control →", "Kontrol Merkezini Aç →")}
              </Link>
            </li>

            <li className={s.stepCard}>
              <div className={s.stepTop}>
                <span className={s.stepBadge}>02</span>
                <span className={s.stepFact}>
                  {t("PDF · Image · CSV", "PDF · Görsel · CSV")}
                </span>
              </div>
              <h3 className={s.stepTitle}>
                {t("Verify Invoices Before Paying", "Ödemeden Önce Faturaları Doğrula")}
              </h3>
              <p className={s.stepBody}>
                {t(
                  "Match PDF, image, or CSV invoices against Stellar records.",
                  "PDF, görsel veya CSV faturalarını Stellar kayıtlarıyla eşleştirin.",
                )}
              </p>
              <details className={s.stepDetails}>
                <summary className={s.stepDetailsSum}>
                  {t("More", "Detay")}
                </summary>
                <p className={s.stepDetailsBody}>
                  {t(
                    "Upload a PDF, image, or CSV invoice to flag duplicates and mismatches against your existing invoice and Stellar payment records.",
                    "PDF, görsel veya CSV faturasını yükleyin; mevcut fatura ve Stellar ödeme kayıtlarıyla karşılaştırıp mükerrer ve uyuşmayan kayıtları işaretleyin.",
                  )}
                </p>
              </details>
              <Link className={s.stepLink} href="/reconcile">
                {t("Open Payment Review →", "Fatura İncelemeyi Aç →")}
              </Link>
            </li>

            <li className={s.stepCard}>
              <div className={s.stepTop}>
                <span className={s.stepBadge}>03</span>
                <span className={s.stepFact}>
                  {t("Bills + Buffer First", "Önce Faturalar + Tampon")}
                </span>
              </div>
              <h3 className={s.stepTitle}>
                {t("Keep Bill Cash Safe Before DeFi", "DeFi Öncesi Fatura Nakdini Koru")}
              </h3>
              <p className={s.stepBody}>
                {t(
                  "Ring-fence bills and emergency buffer before any DeFi pool.",
                  "Herhangi bir DeFi havuzundan önce fatura ve tamponu ayırın.",
                )}
              </p>
              <details className={s.stepDetails}>
                <summary className={s.stepDetailsSum}>
                  {t("More", "Detay")}
                </summary>
                <p className={s.stepDetailsBody}>
                  {t(
                    "Separate upcoming bills, payroll, and your emergency cash buffer from genuinely free capital before considering any Blend or DeFindex pool.",
                    "Herhangi bir Blend veya DeFindex havuzunu değerlendirmeden önce yaklaşan faturaları, maaşları ve acil durum nakit tamponunuzu gerçekten serbest sermayeden ayırın.",
                  )}
                </p>
              </details>
              <Link className={s.stepLink} href="/treasury">
                {t("Open Treasury & DeFi →", "Hazine Planını Aç →")}
              </Link>
            </li>
          </ol>
        </div>
      </section>

      {/* Interactive 30-Second Safe Cash Check */}
      <section
        id="basic-cash-check"
        className={s.sec}
        data-testid="basic-cash-check"
        aria-labelledby="basic-cash-title"
      >
        <div className={s.inner}>
          <div className={s.secHead}>
            <p className={s.kicker}>
              {t("Interactive · Local Simulation", "Etkileşimli · Yerel Simülasyon")}
            </p>
            <h2 id="basic-cash-title" className={s.secTitle}>
              {t("30-Second Safe Cash Check", "30 Saniyelik Güvenli Nakit Kontrolü")}
            </h2>
            <p className={s.secLede}>
              {t(
                "See how much USDC stays free after bills and buffer.",
                "Fatura ve tampon ayrıldıktan sonra serbest kalan USDC'yi görün.",
              )}
            </p>
          </div>

          <div className={s.calcShell}>
            <div className={s.calcGrid}>
              <div className={s.calcInputs}>
                <div
                  className={s.presetRow}
                  role="group"
                  aria-label={t("Quick example scenarios", "Hızlı örnek senaryolar")}
                >
                  <span className={s.presetLabel}>{t("Presets:", "Hazır örnekler:")}</span>
                  {PRESETS.map((preset) => {
                    const isActive =
                      cashInput.trim() === preset.cash &&
                      billsInput.trim() === preset.bills &&
                      cushionInput.trim() === preset.cushion;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={s.presetBtn}
                        aria-pressed={isActive}
                        onClick={() => applyPreset(preset)}
                      >
                        {t(preset.labelEn, preset.labelTr)}
                      </button>
                    );
                  })}
                </div>

                <div className={s.fieldStack}>
                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="basic-cash-now">
                      {t("Cash you have now (USDC)", "Şu anki nakdiniz (USDC)")}
                    </label>
                    <div className={s.inputWrap}>
                      <input
                        id="basic-cash-now"
                        className={s.input}
                        type="text"
                        inputMode="decimal"
                        value={cashInput}
                        onChange={(e) => setCashInput(e.target.value)}
                        autoComplete="off"
                      />
                      <span className={s.inputUnit} aria-hidden="true">
                        USDC
                      </span>
                    </div>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="basic-bills-month">
                      {t(
                        "Bills & payroll due this month (USDC)",
                        "Bu ay ödenecek fatura ve maaşlar (USDC)",
                      )}
                    </label>
                    <div className={s.inputWrap}>
                      <input
                        id="basic-bills-month"
                        className={s.input}
                        type="text"
                        inputMode="decimal"
                        value={billsInput}
                        onChange={(e) => setBillsInput(e.target.value)}
                        autoComplete="off"
                      />
                      <span className={s.inputUnit} aria-hidden="true">
                        USDC
                      </span>
                    </div>
                  </div>

                  <div className={s.field}>
                    <label className={s.fieldLabel} htmlFor="basic-safety-cushion">
                      {t(
                        "Emergency safety cushion (USDC)",
                        "Acil durum nakit tamponu (USDC)",
                      )}
                    </label>
                    <div className={s.inputWrap}>
                      <input
                        id="basic-safety-cushion"
                        className={s.input}
                        type="text"
                        inputMode="decimal"
                        value={cushionInput}
                        onChange={(e) => setCushionInput(e.target.value)}
                        autoComplete="off"
                      />
                      <span className={s.inputUnit} aria-hidden="true">
                        USDC
                      </span>
                    </div>
                  </div>
                </div>

                <p className={s.localNote}>
                  {t(
                    "Local 7-decimal USDC math only — no wallet or transfer.",
                    "Yalnızca yerel 7 ondalıklı USDC hesabı — cüzdan veya transfer yok.",
                  )}
                </p>
              </div>

              <div className={s.calcOutput}>
                {!checkResult.ok ? (
                  <div
                    className={`${s.verdictCard} ${s.verdictError}`}
                    data-testid="basic-safe-result"
                    role="status"
                  >
                    <span className={s.verdictTag}>
                      {t("Invalid Input · Fail-Closed", "Geçersiz Girdi · Güvenli Durdurma")}
                    </span>
                    <p className={s.verdictFigure}>
                      {t("Check your numbers", "Sayıları kontrol edin")}
                    </p>
                    <p className={s.verdictSub}>
                      {invalidField ? `${invalidField.name}: ` : ""}
                      {invalidField && invalidField.raw.trim() === ""
                        ? t("this field is empty. Enter 0 or an amount.", "bu alan boş. 0 veya bir tutar girin.")
                        : t(
                            "enter zero or a positive number, for example 50,000 (max 7 decimals).",
                            "sıfır veya pozitif bir sayı girin, örneğin 50.000 (en fazla 7 ondalık).",
                          )}
                    </p>
                  </div>
                ) : checkResult.plan.reserveGap > 0n ? (
                  <div
                    className={`${s.verdictCard} ${s.verdictWarn}`}
                    data-testid="basic-safe-result"
                    role="status"
                  >
                    <span className={s.verdictTag}>
                      {t("Shortfall Warning · Keep 100% Liquid", "Nakit Açığı Uyarısı · %100 Likitte Kal")}
                    </span>
                    <p className={s.verdictFigure}>{zeroUsdc}</p>
                    <p className={s.verdictSub}>
                      {t(
                        "Bills and cushion exceed cash. Keep 100% liquid.",
                        "Fatura ve tampon nakdi aşıyor. %100 likitte kalın.",
                      )}
                    </p>
                    <p className={s.verdictShortfall}>
                      {t(
                        `Shortfall: ${fmtUsdc(checkResult.plan.reserveGap)}`,
                        `Nakit açığı: ${fmtUsdc(checkResult.plan.reserveGap)}`,
                      )}
                      {checkResult.plan.unavoidable > 0n
                        ? t(
                            ` (${fmtUsdc(checkResult.plan.unavoidable)} short of monthly bills alone)`,
                            ` (yalnızca aylık faturalar için ${fmtUsdc(checkResult.plan.unavoidable)} açık)`,
                          )
                        : ""}
                    </p>
                  </div>
                ) : checkResult.plan.ceiling === 0n ? (
                  <div
                    className={`${s.verdictCard} ${s.verdictWarn}`}
                    data-testid="basic-safe-result"
                    role="status"
                  >
                    <span className={s.verdictTag}>
                      {t("Exact Coverage · 0% Surplus", "Tam Karşılama · %0 Fazla")}
                    </span>
                    <p className={s.verdictFigure}>{zeroUsdc}</p>
                    <p className={s.verdictSub}>
                      {t(
                        "Cash covers bills and cushion exactly. Zero surplus.",
                        "Nakdiniz fatura ve tamponu tam karşılıyor. Fazla yok.",
                      )}
                    </p>
                  </div>
                ) : (
                  <div
                    className={`${s.verdictCard} ${s.verdictOk}`}
                    data-testid="basic-safe-result"
                    role="status"
                  >
                    <span className={s.verdictTag}>
                      {t("Safe Free Cash Ceiling", "Güvenli Serbest Nakit Tavanı")}
                    </span>
                    <p className={s.verdictFigure}>
                      {fmtUsdc(checkResult.plan.ceiling)}
                    </p>
                    <p className={s.verdictSub}>
                      {t(
                        "Free after setting aside 100% of bills and buffer.",
                        "Fatura ve acil durum tamponu ayrıldıktan sonra serbest tutar.",
                      )}
                    </p>
                  </div>
                )}

                {checkResult.ok ? (
                  <div className={s.barWrap} aria-label={t("Cash allocation visual bar", "Nakit dağılım çubuğu")}>
                    <div className={s.barTrack}>
                      {billsWidth !== "0.00%" ? (
                        <div className={s.segBills} style={{ width: billsWidth }} />
                      ) : null}
                      {cushionWidth !== "0.00%" ? (
                        <div className={s.segCushion} style={{ width: cushionWidth }} />
                      ) : null}
                      {freeWidth !== "0.00%" ? (
                        <div className={s.segFree} style={{ width: freeWidth }} />
                      ) : null}
                      {shortfallWidth !== "0.00%" ? (
                        <div className={s.segShortfall} style={{ width: shortfallWidth }} />
                      ) : null}
                    </div>

                    <ul className={s.breakdown}>
                      <li>
                        <span className={s.bdHead}>
                          <i className={`${s.dot} ${s.dotBills}`} aria-hidden="true" />
                          {t("Bills & payroll", "Fatura ve maaşlar")}
                        </span>
                        <span className={s.bdVal}>
                          {fmtUsdc(checkResult.plan.committed)}
                        </span>
                      </li>
                      <li>
                        <span className={s.bdHead}>
                          <i className={`${s.dot} ${s.dotCushion}`} aria-hidden="true" />
                          {t("Cash buffer", "Nakit tamponu")}
                        </span>
                        <span className={s.bdVal}>
                          {fmtUsdc(checkResult.plan.buffer)}
                        </span>
                      </li>
                      <li>
                        <span className={s.bdHead}>
                          <i
                            className={`${s.dot} ${
                              checkResult.plan.reserveGap > 0n ? s.dotShortfall : s.dotFree
                            }`}
                            aria-hidden="true"
                          />
                          {checkResult.plan.reserveGap > 0n
                            ? t("Shortfall", "Nakit açığı")
                            : t("Safe free cash", "Serbest nakit")}
                        </span>
                        <span className={s.bdVal}>
                          {checkResult.plan.reserveGap > 0n
                            ? fmtUsdc(checkResult.plan.reserveGap)
                            : fmtUsdc(checkResult.plan.ceiling)}
                        </span>
                      </li>
                    </ul>
                  </div>
                ) : null}

                <div className={s.calcActions}>
                  <button
                    type="button"
                    className={`${s.btn} ${s.btnInk}`}
                    onClick={openTreasuryAdvanced}
                  >
                    {t(
                      "Open Full 30-Day Planner & DeFi Guard (Advanced) →",
                      "Tam 30 Günlük Planlayıcı ve DeFi Korumasını Aç (İleri) →",
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Learn Preview & Bridge to Advanced */}
      <section
        className={`${s.sec} ${s.secSurface}`}
        data-testid="basic-advanced-bridge"
        aria-labelledby="basic-bridge-title"
      >
        <div className={s.inner}>
          <div className={s.bridgeGrid}>
            <div className={s.previewColumn}>
              <div className={s.previewHeader}>
                <h2 id="basic-bridge-title" className={s.previewTitle}>
                  {t("New to these concepts? Start with the guide", "Bu kavramlarda yeni misiniz? Rehberle başlayın")}
                </h2>
                <Link className={s.previewAllLink} href="/learn">
                  {t("Open full Learn Hub →", "Tüm Rehberi Aç →")}
                </Link>
              </div>

              <ul className={s.previewList}>
                <li>
                  <Link className={s.previewCard} href="/learn#glossary">
                    <span className={s.previewCardTag}>{t("Basics · 1 min", "Temel Kavramlar · 1 dk")}</span>
                    <span className={s.previewCardTitle}>
                      {t("What is a Vault & Spending Cap?", "Kasa ve Harcama Limiti nedir?")}
                    </span>
                    <span className={s.previewCardDesc}>
                      {t(
                        "How Soroban locks USDC per AI budget.",
                        "Soroban'ın AI bütçesi başına USDC kilitlemesi.",
                      )}
                    </span>
                  </Link>
                </li>
                <li>
                  <Link className={s.previewCard} href="/learn#purpose">
                    <span className={s.previewCardTag}>{t("Purpose · Honest Scope", "Amaç · Dürüst Kapsam")}</span>
                    <span className={s.previewCardTitle}>
                      {t(
                        "Why corporate treasury safety, not trading?",
                        "Neden trading değil, kurumsal hazine güvenliği?",
                      )}
                    </span>
                    <span className={s.previewCardDesc}>
                      {t(
                        "Payment guardrails and liquidity, never speculation.",
                        "Spekülasyon değil, ödeme ve likidite koruması.",
                      )}
                    </span>
                  </Link>
                </li>
                <li>
                  <Link className={s.previewCard} href="/learn#glossary">
                    <span className={s.previewCardTag}>{t("Safety · Testnet", "Güvenlik · Testnet")}</span>
                    <span className={s.previewCardTitle}>
                      {t("Testnet vs. real money explained", "Testnet ve gerçek para arasındaki fark")}
                    </span>
                    <span className={s.previewCardDesc}>
                      {t(
                        "Why nothing touches Mainnet or live funds.",
                        "Mainnet ve gerçek fonlara neden dokunulmaz?",
                      )}
                    </span>
                  </Link>
                </li>
              </ul>
            </div>

            <aside className={s.advCard} aria-label={t("Advanced Mode overview", "İleri Mod özeti")}>
              <span className={s.advCardTag}>{t("6 Workspaces + Home & Guide", "6 Çalışma Alanı + Ana Sayfa ve Rehber")}</span>
              <h3 className={s.advCardTitle}>
                {t("Ready for full Mission Control?", "Tam Kontrol Merkezi için hazır mısınız?")}
              </h3>
              <p className={s.advCardDesc}>
                {t(
                  "Unlock all 6 Testnet verification and local simulation workspaces.",
                  "6 Testnet doğrulama ve yerel simülasyon alanının tamamını açın.",
                )}
              </p>
              <ul className={s.advBullets}>
                <li>
                  {t(
                    "Live MissionVault v2 telemetry & CFO receipt",
                    "Canlı MissionVault v2 telemetrisi ve CFO makbuzu",
                  )}
                </li>
                <li>
                  {t(
                    "PDF, OCR & CSV invoice reconciliation",
                    "PDF, OCR ve CSV fatura mutabakatı",
                  )}
                </li>
                <li>
                  {t(
                    "30-day Treasury guard, Policy Sandbox & 402 sims",
                    "30 günlük Hazine koruması, Kural Alanı ve 402 simleri",
                  )}
                </li>
              </ul>
              <div className={s.advCardActions}>
                <button
                  type="button"
                  className={`${s.btn} ${s.btnLime}`}
                  data-testid="basic-switch-advanced"
                  onClick={switchToAdvanced}
                >
                  {t("Switch to Advanced Mode", "İleri Moda Geç")}
                </button>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </div>
  );
}
