"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MissionShell } from "@/components/mission-shell";
import { WorkspaceIcon } from "@/components/workspace-icon";
import {
  getLocalizedRoute,
  getRoutesByGroup,
  type MissionRoute,
  type RouteId,
} from "@/lib/navigation";
import { useUiPreferences } from "@/lib/ui-preferences";
import s from "./academy.module.css";

type GlossaryCategory = "all" | "basics" | "payments" | "treasury" | "scope";

interface GlossaryItem {
  id: string;
  category: Exclude<GlossaryCategory, "all">;
  catLabelEn: string;
  catLabelTr: string;
  titleEn: string;
  titleTr: string;
  plainEn: string;
  plainTr: string;
  exampleEn: string;
  exampleTr: string;
}

const GLOSSARY_ITEMS: readonly GlossaryItem[] = [
  {
    id: "vault",
    category: "basics",
    catLabelEn: "Basics",
    catLabelTr: "Temel Kavramlar",
    titleEn: "Vault (MissionVault)",
    titleTr: "Kasa (MissionVault)",
    plainEn:
      "A smart-contract safety box that holds company USDC under strict rules. The company Owner keeps full custody and is the only role allowed to close the vault and reclaim unused money.",
    plainTr:
      "Şirket USDC fonlarını sıkı kurallar altında tutan akıllı sözleşme kasasıdır. Şirket Sahibi tam kontrolü elinde tutar; kasayı kapatıp kullanılmayan parayı geri alabilen tek roldür.",
    exampleEn:
      "In our Stellar Testnet proof, 1.00 USDC entered MissionVault v2 and 0.70 USDC swept safely back to the Owner at close.",
    exampleTr:
      "Stellar Testnet kanıtımızda 1.00 USDC, MissionVault v2 kasasına girdi ve kapanışta 0.70 USDC güvenle şirket Sahibine iade edildi.",
  },
  {
    id: "spending-cap",
    category: "basics",
    catLabelEn: "Basics",
    catLabelTr: "Temel Kavramlar",
    titleEn: "Spending Cap",
    titleTr: "Harcama Limiti",
    plainEn:
      "A hard ceiling on how much an AI worker can spend in total and per single payment. Even if an AI agent gets confused or asks for too much, Soroban rejects the call automatically.",
    plainTr:
      "Bir AI ajanın toplamda ve tek işlemde harcayabileceği kesin üst sınırdır. AI ajan hata yapsa veya fazla tutar istese bile Soroban işlemi otomatik olarak reddeder.",
    exampleEn:
      "An over-cap call (Error #15) or wrong-vendor payment (Error #13) fails during simulation before any USDC moves.",
    exampleTr:
      "Limit aşımı denemesi (Hata #15) veya yanlış tedarikçi ödemesi (Hata #13), tek kuruş USDC hareket etmeden simülasyon aşamasında reddedilir.",
  },
  {
    id: "stellar-soroban",
    category: "basics",
    catLabelEn: "Basics",
    catLabelTr: "Temel Kavramlar",
    titleEn: "Stellar & Soroban",
    titleTr: "Stellar ve Soroban",
    plainEn:
      "Stellar is a fast payment network built for low-cost asset transfers (~5 second finality). Soroban is Stellar's smart-contract layer that enforces budget rules directly on-chain.",
    plainTr:
      "Stellar, düşük maliyetli ve hızlı (~5 saniyede kesinleşen) ödeme ağıdır. Soroban ise bütçe kurallarını doğrudan zincir üzerinde uygulayan Stellar akıllı sözleşme katmanıdır.",
    exampleEn:
      "Instead of trusting an AI prompt to obey a budget, Float402 enforces limits inside a compiled Soroban contract.",
    exampleTr:
      "Float402, bir AI istemine güvenmek yerine harcama limitlerini doğrudan derlenmiş bir Soroban sözleşmesiyle zorunlu kılar.",
  },
  {
    id: "usdc",
    category: "payments",
    catLabelEn: "Payments",
    catLabelTr: "Ödemeler",
    titleEn: "USDC",
    titleTr: "USDC",
    plainEn:
      "A US-dollar-denominated digital asset used for predictable business payments. On Stellar, USDC uses exact 7-decimal integer units (stroops) so accounting never suffers rounding drift.",
    plainTr:
      "Öngörülebilir şirket ödemeleri için kullanılan ABD dolarına endeksli dijital varlıktır. Stellar üzerinde USDC kesin 7 ondalıklı tam sayı (stroop) birimleriyle hesaplanır; yuvarlama sapması olmaz.",
    exampleEn:
      "1.00 USDC equals exactly 10,000,000 stroops across every Float402 calculator, receipt, and Testnet verifier.",
    exampleTr:
      "1.00 USDC, her Float402 hesaplayıcısında, makbuzda ve Testnet doğrulayıcısında tam olarak 10.000.000 stroop değerine eşittir.",
  },
  {
    id: "reconciliation",
    category: "payments",
    catLabelEn: "Payments",
    catLabelTr: "Ödemeler",
    titleEn: "Invoice Reconciliation",
    titleTr: "Fatura Mutabakatı",
    plainEn:
      "Comparing vendor invoices (PDF, photo, or CSV) against confirmed Stellar payment records so finance teams verify exact amounts, recipients, and prevent accidental double payments.",
    plainTr:
      "Tedarikçi faturalarını (PDF, görsel veya CSV) doğrulanmış Stellar ödeme kayıtlarıyla karşılaştırarak tutarları ve alıcıları doğrulama, mükerrer ödemeyi önleme sürecidir.",
    exampleEn:
      "Payment Review (/reconcile) parses invoices locally in your browser with optional local OCR / Qwen help and checks Stellar RPC records.",
    exampleTr:
      "Fatura İnceleme (/reconcile), faturaları tarayıcınızda isteğe bağlı yerel OCR / Qwen desteğiyle okur ve Stellar RPC kayıtlarıyla eşleştirir.",
  },
  {
    id: "cash-buffer",
    category: "treasury",
    catLabelEn: "Treasury & DeFi",
    catLabelTr: "Hazine ve DeFi",
    titleEn: "Cash Buffer",
    titleTr: "Nakit Tamponu",
    plainEn:
      "Emergency liquid cash kept untouched in reserve for sudden bills, payroll timing gaps, or vendor surprises. Only money left above bills plus the cash buffer counts as safe free capital.",
    plainTr:
      "Ani faturalar, maaş takvimi farkları veya beklenmedik tedarikçi giderleri için dokunulmadan saklanan acil likit nakittir. Yalnızca faturalar ve nakit tamponu üstündeki tutar serbest sermaye sayılır.",
    exampleEn:
      "If you hold 50,000 USDC with 35,000 USDC in bills and a 5,000 USDC buffer, only 10,000 USDC is safe free cash.",
    exampleTr:
      "50.000 USDC nakdiniz, 35.000 USDC faturanız ve 5.000 USDC nakit tamponunuz varsa yalnızca 10.000 USDC güvenli serbest nakittir.",
  },
  {
    id: "defi-utilization",
    category: "treasury",
    catLabelEn: "Treasury & DeFi",
    catLabelTr: "Hazine ve DeFi",
    titleEn: "DeFi Utilization & Liquidity Risk",
    titleTr: "DeFi Kullanım Oranı ve Likidite Riski",
    plainEn:
      "When a DeFi lending pool (such as Blend or DeFindex) has most of its funds borrowed out (high utilization), withdrawing your deposit immediately can become delayed or costly.",
    plainTr:
      "Bir DeFi borç verme havuzundaki (Blend veya DeFindex gibi) fonların büyük bölümü ödünç verilmişse (yüksek kullanım oranı), yatırdığınız nakdi anında çekmek gecikebilir veya maliyetli olabilir.",
    exampleEn:
      "Treasury & DeFi (/treasury) checks 30-day bill schedules and live Testnet pool state before suggesting any safe deployment ceiling.",
    exampleTr:
      "Hazine Planı (/treasury), güvenli kullanım tavanı önermeden önce 30 günlük fatura takvimini ve canlı Testnet havuz durumunu kontrol eder.",
  },
  {
    id: "testnet-vs-real",
    category: "scope",
    catLabelEn: "Honest Scope",
    catLabelTr: "Dürüst Kapsam",
    titleEn: "Testnet vs. Real Money (Why Nothing Touches Mainnet Here)",
    titleTr: "Testnet ve Gerçek Para (Burada Neden Mainnet'e Dokunulmaz?)",
    plainEn:
      "Stellar Testnet is a public practice network with zero real financial value. Float402 keeps this release strictly read-only on Testnet plus browser-local simulators so anyone can audit safely with zero custody risk.",
    plainTr:
      "Stellar Testnet, gerçek finansal değeri olmayan halka açık bir test ağıdır. Float402 bu sürümü herkesin sıfır saklama riskiyle güvenle inceleyebilmesi için yalnızca salt okunur Testnet ve yerel tarayıcı simülatörleriyle sınırlar.",
    exampleEn:
      "No secret keys live in the browser, no real USDC moves, and Mainnet remains an explicit NO-GO until external security review.",
    exampleTr:
      "Tarayıcıda hiçbir gizli anahtar tutulmaz, gerçek USDC hareket etmez ve bağımsız güvenlik denetimi tamamlanana kadar Mainnet açıkça kapsam dışıdır.",
  },
] as const;

const FILTER_TABS: readonly {
  id: GlossaryCategory;
  labelEn: string;
  labelTr: string;
}[] = [
  { id: "all", labelEn: "All", labelTr: "Tümü" },
  { id: "basics", labelEn: "Basics", labelTr: "Temel Kavramlar" },
  { id: "payments", labelEn: "Payments", labelTr: "Ödemeler" },
  { id: "treasury", labelEn: "Treasury & DeFi", labelTr: "Hazine ve DeFi" },
  { id: "scope", labelEn: "Honest Scope", labelTr: "Dürüst Kapsam" },
] as const;

const WHEN_TO_USE: Record<RouteId, { en: string; tr: string }> = {
  overview: {
    en: "Executive summary and workspace directory.",
    tr: "Yönetici özeti ve çalışma alanı dizini.",
  },
  learn: {
    en: "Plain-language onboarding and concept reference.",
    tr: "Sade başlangıç rehberi ve kavram sözlüğü.",
  },
  panel: {
    en: "When auditing the verified 1.00 / 0.30 / 0.70 USDC Stellar Testnet proof or printing a CFO receipt.",
    tr: "Doğrulanmış 1.00 / 0.30 / 0.70 USDC Stellar Testnet kanıtını denetlerken veya CFO makbuzu yazdırırken.",
  },
  reconcile: {
    en: "When checking vendor PDF, image, or CSV invoices against Stellar records before approving payment.",
    tr: "Ödeme onayı öncesi tedarikçi PDF, görsel veya CSV faturalarını Stellar kayıtlarıyla karşılaştırırken.",
  },
  treasury: {
    en: "When running a 30-day cash-flow stress test and checking Blend/DeFindex pool limits.",
    tr: "30 günlük nakit akışı stres testi yaparken ve Blend/DeFindex havuz sınırlarını kontrol ederken.",
  },
  sandbox: {
    en: "When designing new AI spending caps or comparing two policy rules locally before Testnet.",
    tr: "Testnet öncesinde yeni AI harcama limitleri tasarlarken veya iki kural setini yan yana karşılaştırırken.",
  },
  checkout: {
    en: "When testing how an AI agent pays an HTTP 402 quote on a local loopback demo server.",
    tr: "Bir AI ajanın yerel demo sunucuda HTTP 402 fiyat teklifini nasıl ödediğini test ederken.",
  },
  rescue: {
    en: "When walking through a simulated vendor outage and failover drill without touching Testnet.",
    tr: "Testnet'e dokunmadan bir tedarikçi kesintisi ve yedek sağlayıcı geçiş tatbikatını izlerken.",
  },
};

function pillToneClass(tone: MissionRoute["trustTone"]): string {
  if (tone === "live") return s.wsPillLive;
  if (tone === "hybrid") return s.wsPillHybrid;
  return s.wsPillSim;
}

function iconToneClass(tone: MissionRoute["trustTone"]): string {
  if (tone === "live") return s.wsIconLive;
  if (tone === "hybrid") return s.wsIconHybrid;
  return s.wsIconSim;
}

export function Academy() {
  const { lang, setMode, t } = useUiPreferences();
  const router = useRouter();
  const [category, setCategory] = useState<GlossaryCategory>("all");

  const operationRoutes = getRoutesByGroup("operations");
  const simulationRoutes = getRoutesByGroup("simulation");

  const visibleGlossary =
    category === "all"
      ? GLOSSARY_ITEMS
      : GLOSSARY_ITEMS.filter((item) => item.category === category);

  function countFor(cat: GlossaryCategory): number {
    if (cat === "all") return GLOSSARY_ITEMS.length;
    return GLOSSARY_ITEMS.filter((item) => item.category === cat).length;
  }

  function openWorkspaceInAdvanced(href: string) {
    setMode("advanced");
    router.push(href);
  }

  return (
    <div className={s.page}>
      <MissionShell active="learn" />

      <main className={s.main}>
        {/* Section A: What Float402 Is & Our Purpose */}
        <section
          id="purpose"
          className={`${s.sec} ${s.secFirst}`}
          aria-labelledby="learn-hero-title"
        >
          <div className={s.inner}>
            <p className={s.kicker}>
              {t("Beginner Guide · Zero Jargon", "Başlangıç Rehberi · Sade Anlatım")}
            </p>
            <h1 id="learn-hero-title" className={s.heroTitle}>
              {t(
                "What Float402 is, and why corporate AI spending needs guardrails",
                "Float402 nedir ve kurumsal AI harcamaları neden sınırlara ihtiyaç duyar?",
              )}
            </h1>
            <p className={s.heroLede}>
              {t(
                "Float402 helps finance and engineering teams give AI tools bounded budgets on Stellar, double-check vendor invoices before money leaves, and keep monthly bill cash protected before any DeFi planning.",
                "Float402, finans ve mühendislik ekiplerinin AI araçlarına Stellar üzerinde sınırlı bütçe tanımlamasına, para çıkmadan tedarikçi faturalarını doğrulamasına ve herhangi bir DeFi planlamasından önce aylık fatura nakdini korumasına yardımcı olur.",
              )}
            </p>

            <div className={s.heroNav}>
              <a className={`${s.btn} ${s.btnInk}`} href="#safety-flow">
                {t("4-Step Safety Diagram ↓", "4 Adımlı Güvenlik Şeması ↓")}
              </a>
              <a className={`${s.btn} ${s.btnLine}`} href="#glossary">
                {t("Concept Glossary ↓", "Kavram Sözlüğü ↓")}
              </a>
              <a className={`${s.btn} ${s.btnLine}`} href="#roadmap">
                {t("6 Advanced Workspaces ↓", "6 İleri Çalışma Alanı ↓")}
              </a>
            </div>

            <ul className={s.problemGrid}>
              <li className={s.problemCard}>
                <span className={s.problemNo}>01</span>
                <h2>{t("Unbounded AI Spending", "Sınırsız AI Harcaması")}</h2>
                <p>
                  {t(
                    "Handing an AI agent an open company card or master wallet key means one bug or bad prompt can drain an entire account.",
                    "Bir AI ajana açık şirket kartı veya ana cüzdan anahtarı vermek, tek bir hata ya da yanlış istemle tüm hesabın boşalması riskini doğurur.",
                  )}
                </p>
              </li>

              <li className={s.problemCard}>
                <span className={s.problemNo}>02</span>
                <h2>{t("Hours Lost on Invoice Checks", "Fatura Kontrolünde Kaybolan Saatler")}</h2>
                <p>
                  {t(
                    "Matching PDF bills, screenshots, and CSV exports against payment ledgers by hand is slow and leads to accidental duplicate transfers.",
                    "PDF faturalarını, ekran görüntülerini ve CSV listelerini ödeme kayıtlarıyla elle eşleştirmek hem yavaştır hem de mükerrer ödeme hatasına yol açar.",
                  )}
                </p>
              </li>

              <li className={s.problemCard}>
                <span className={s.problemNo}>03</span>
                <h2>{t("Blind DeFi Liquidity Risk", "DeFi Alanında Kör Likidite Riski")}</h2>
                <p>
                  {t(
                    "Moving idle company cash into yield pools without first locking in payroll, upcoming bills, and a cash buffer can trap liquidity right when bills are due.",
                    "Maaşları, yaklaşan faturaları ve nakit tamponunu ayırmadan boşta duran şirket nakdini getiri havuzlarına aktarmak, ödeme günü geldiğinde likidite sıkışıklığına yol açabilir.",
                  )}
                </p>
              </li>
            </ul>

            <div className={s.scopeBanner} role="note">
              <div>
                <h3>
                  {t(
                    "Corporate Treasury & AI Payment Safety Console — NOT a Trading Exchange",
                    "Kurumsal Hazine ve AI Ödeme Güvenliği Konsolu — Trading Borsası Değildir",
                  )}
                </h3>
                <p>
                  {t(
                    "Float402 never runs speculative trading bots, price predictions, or leveraged bets. It is built strictly for spending caps, invoice reconciliation, and liquidity planning — and this entire release runs on Stellar Testnet and local simulation only.",
                    "Float402 asla spekülatif trading botları, fiyat tahminleri veya kaldıraçlı işlemler çalıştırmaz. Yalnızca harcama sınırları, fatura mutabakatı ve likidite planlaması için geliştirildi — ve bu sürümün tamamı yalnızca Stellar Testnet ile yerel simülasyon üzerinde çalışır.",
                  )}
                </p>
              </div>
              <span className={s.scopePill}>
                {t("Testnet & Local Only", "Yalnızca Testnet ve Yerel")}
              </span>
            </div>
          </div>
        </section>

        {/* Section B: 4-Step Visual Money-Safety Diagram */}
        <section
          id="safety-flow"
          className={`${s.sec} ${s.secSurface}`}
          aria-labelledby="flow-diagram-title"
        >
          <div className={s.inner}>
            <div className={s.secHead}>
              <p className={s.kicker}>
                {t("Visual Walkthrough · 4 Steps", "Görsel Akış · 4 Adım")}
              </p>
              <h2 id="flow-diagram-title" className={s.secTitle}>
                {t("How money stays protected from start to finish", "Para baştan sona nasıl korunur?")}
              </h2>
              <p className={s.secLede}>
                {t(
                  "Every USDC follows four enforceable checkpoints so neither an AI worker nor an unverified bill can bypass company rules.",
                  "Her USDC dört denetlenebilir kontrol noktasından geçer; böylece ne bir AI çalışanı ne de doğrulanmamış bir fatura şirket kurallarını aşabilir.",
                )}
              </p>
            </div>

            <div className={s.diagramWrap}>
              <ol className={s.flowList}>
                <li className={s.flowStep}>
                  <div className={s.flowStepHead}>
                    <span className={s.flowNum}>01</span>
                    <span className={s.flowTag}>{t("Owner Custody", "Şirket Sahibi Kontrolü")}</span>
                  </div>
                  <h3 className={s.flowTitle}>
                    {t("Company Funds Vault", "Şirket Kasayı Fonlar")}
                  </h3>
                  <p className={s.flowDesc}>
                    {t(
                      "The company Owner deposits a fixed budget into MissionVault and approves exact (worker, vendor) pairs.",
                      "Şirket Sahibi sabit bir bütçeyi MissionVault kasasına yatırır ve kesin (ajan, tedarikçi) çiftlerini onaylar.",
                    )}
                  </p>
                  <span className={s.flowEvidence}>
                    {t("Testnet proof: 1.00 USDC funded", "Testnet kanıtı: 1.00 USDC fonlandı")}
                  </span>
                  <span className={s.flowArrow} aria-hidden="true" />
                </li>

                <li className={s.flowStep}>
                  <div className={s.flowStepHead}>
                    <span className={s.flowNum}>02</span>
                    <span className={s.flowTag}>{t("On-Chain Rules", "Zincir Üstü Kurallar")}</span>
                  </div>
                  <h3 className={s.flowTitle}>
                    {t("Soroban Enforces Limits", "Soroban Limitleri Uygular")}
                  </h3>
                  <p className={s.flowDesc}>
                    {t(
                      "Smart-contract storage enforces total grant caps, per-payment caps, invoice uniqueness, and expiry dates automatically.",
                      "Akıllı sözleşme depolaması toplam bütçe limitlerini, işlem başı üst sınırı, fatura tekilliğini ve son tarihleri otomatik uygular.",
                    )}
                  </p>
                  <span className={s.flowEvidence}>
                    {t("Wrong vendor (#13) & over-cap (#15) blocked", "Yanlış tedarikçi (#13) ve limit aşımı (#15) engelli")}
                  </span>
                  <span className={s.flowArrow} aria-hidden="true" />
                </li>

                <li className={s.flowStep}>
                  <div className={s.flowStepHead}>
                    <span className={s.flowNum}>03</span>
                    <span className={s.flowTag}>{t("Bounded Pay", "Sınırlı Ödeme")}</span>
                  </div>
                  <h3 className={s.flowTitle}>
                    {t(
                      "Agent Pays Approved Vendors Only",
                      "Ajan Yalnızca Onaylı Tedarikçilere Öder",
                    )}
                  </h3>
                  <p className={s.flowDesc}>
                    {t(
                      "Authorized AI workers settle approved vendor invoices directly in USDC while forbidden calls fail simulation with zero spend.",
                      "Yetkili AI ajanları onaylı tedarikçi faturalarını doğrudan USDC ile öder; yasaklı çağrılar harcama olmadan simülasyonda reddedilir.",
                    )}
                  </p>
                  <span className={s.flowEvidence}>
                    {t("Testnet proof: 0.30 USDC paid", "Testnet kanıtı: 0.30 USDC ödendi")}
                  </span>
                  <span className={s.flowArrow} aria-hidden="true" />
                </li>

                <li className={`${s.flowStep} ${s.flowStepAccent}`}>
                  <div className={s.flowStepHead}>
                    <span className={s.flowNum}>04</span>
                    <span className={s.flowTag}>{t("Liquidity First", "Önce Likidite")}</span>
                  </div>
                  <h3 className={s.flowTitle}>
                    {t(
                      "Unused Cash Checked Before DeFi",
                      "Kullanılmayan Nakit DeFi Öncesi Kontrol Edilir",
                    )}
                  </h3>
                  <p className={s.flowDesc}>
                    {t(
                      "Unspent vault cash sweeps back to the company, and bills plus cash buffer are subtracted before planning any Blend or DeFindex pool.",
                      "Harcanmayan kasa nakdi şirkete geri döner; Blend veya DeFindex havuzu planlanmadan önce faturalar ve nakit tamponu ayrılır.",
                    )}
                  </p>
                  <span className={s.flowEvidence}>
                    {t("Testnet proof: 0.70 USDC returned", "Testnet kanıtı: 0.70 USDC iade edildi")}
                  </span>
                </li>
              </ol>
            </div>
          </div>
        </section>

        {/* Section C: Interactive Concept Glossary */}
        <section
          id="glossary"
          className={s.sec}
          data-testid="learn-glossary"
          aria-labelledby="glossary-title"
        >
          <div className={s.inner}>
            <div className={s.secHead}>
              <p className={s.kicker}>
                {t("Plain-Language Dictionary · 8 Terms", "Sade Kavram Sözlüğü · 8 Terim")}
              </p>
              <h2 id="glossary-title" className={s.secTitle}>
                {t("Key concepts explained without jargon", "Temel kavramların sade anlatımı")}
              </h2>
              <p className={s.secLede}>
                {t(
                  "Filter by topic to see what each term means in everyday finance and exactly how Float402 uses it.",
                  "Her terimin günlük finans dilindeki karşılığını ve Float402 içinde nasıl kullanıldığını görmek için kategoriye göre filtreleyin.",
                )}
              </p>
            </div>

            <div
              className={s.filterBar}
              role="group"
              aria-label={t("Glossary categories", "Sözlük kategorileri")}
            >
              {FILTER_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={s.filterBtn}
                  aria-pressed={category === tab.id}
                  onClick={() => setCategory(tab.id)}
                >
                  <span>{t(tab.labelEn, tab.labelTr)}</span>
                  <span className={s.filterCount}>({countFor(tab.id)})</span>
                </button>
              ))}
            </div>

            <ul className={s.glossaryGrid}>
              {visibleGlossary.map((item) => (
                <li key={item.id} className={s.glossCard}>
                  <span className={s.glossCat}>
                    {t(item.catLabelEn, item.catLabelTr)}
                  </span>
                  <h3>{t(item.titleEn, item.titleTr)}</h3>
                  <p className={s.glossPlain}>{t(item.plainEn, item.plainTr)}</p>
                  <p className={s.glossExample}>
                    <b>{t("In Float402: ", "Float402 içinde: ")}</b>
                    {t(item.exampleEn, item.exampleTr)}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Section D: Bridge to Advanced Mode — 6-Workspace Roadmap */}
        <section
          id="roadmap"
          className={`${s.sec} ${s.secSurface}`}
          data-testid="learn-advanced-roadmap"
          aria-labelledby="roadmap-title"
        >
          <div className={s.inner}>
            <div className={s.secHead}>
              <p className={s.kicker}>
                {t("Bridge to Advanced Mode · 6 Workspaces", "İleri Moda Köprü · 6 Çalışma Alanı")}
              </p>
              <h2 id="roadmap-title" className={s.secTitle}>
                {t(
                  "Choose the right workspace when you are ready",
                  "Hazır olduğunuzda doğru çalışma alanına geçin",
                )}
              </h2>
              <p className={s.secLede}>
                {t(
                  "Every button below switches your top bar to Advanced Mode and opens that workspace directly. Live Testnet read-only screens are kept strictly separate from local simulations.",
                  "Aşağıdaki her düğme üst menüyü İleri Moda geçirir ve ilgili çalışma alanını doğrudan açar. Canlı Testnet salt okunur ekranları yerel simülasyonlardan kesin olarak ayrılır.",
                )}
              </p>
            </div>

            <div className={s.roadmapGroups}>
              <div className={s.roadmapGroup}>
                <div className={s.groupHead}>
                  <div>
                    <h3 className={s.groupTitle}>
                      {t(
                        "Live Testnet & Hybrid Operations",
                        "Canlı Testnet ve Karma Operasyonlar",
                      )}
                    </h3>
                    <p className={s.groupNote}>
                      {t(
                        "Reads live Stellar Testnet RPC state or checks your local documents. Zero private keys and zero fund movement.",
                        "Canlı Stellar Testnet RPC durumunu okur veya yerel belgelerinizi inceler. Özel anahtar ve fon transferi yoktur.",
                      )}
                    </p>
                  </div>
                  <span className={`${s.groupTag} ${s.groupTagOps}`}>
                    {t("Read-Only Testnet RPC", "Salt Okunur Testnet RPC")}
                  </span>
                </div>

                <div className={s.wsGrid}>
                  {operationRoutes.map((route) => {
                    const loc = getLocalizedRoute(route, lang);
                    const when = WHEN_TO_USE[route.id];
                    return (
                      <article
                        key={route.id}
                        className={`${s.wsCard} ${s.wsCardOps}`}
                        data-testid={`roadmap-card-${route.id}`}
                      >
                        <div className={s.wsTop}>
                          <span className={s.wsCatChip}>
                            <span
                              className={`${s.wsIconBox} ${iconToneClass(route.trustTone)}`}
                            >
                              <WorkspaceIcon id={route.id} />
                            </span>
                            <span className={s.wsCatText}>
                              {route.stepCode ? (
                                <span className={s.wsStepCode}>
                                  {route.stepCode} ·{" "}
                                </span>
                              ) : null}
                              {loc.category}
                            </span>
                          </span>
                          <span className={`${s.wsPill} ${pillToneClass(route.trustTone)}`}>
                            {loc.trustMode}
                          </span>
                        </div>
                        <h4 className={s.wsTitle}>{loc.label}</h4>
                        <p className={s.wsGuide}>{loc.basicGuide}</p>
                        <p className={s.wsWhen}>
                          <b>{t("When to use: ", "Ne zaman kullanılır: ")}</b>
                          {t(when.en, when.tr)}
                        </p>
                        <div className={s.wsOpenBtn}>
                          <button
                            type="button"
                            className={s.wsBtn}
                            onClick={() => openWorkspaceInAdvanced(route.href)}
                          >
                            {t("Open in Advanced →", "İleri Modda Aç →")}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>

              <div className={`${s.roadmapGroup} ${s.roadmapGroupSim}`}>
                <div className={s.groupHead}>
                  <div>
                    <h3 className={s.groupTitle}>
                      {t("Isolated Local Simulators", "Yalıtılmış Yerel Simülatörler")}
                    </h3>
                    <p className={s.groupNote}>
                      {t(
                        "Safe practice tools running strictly in your browser or on local loopback (127.0.0.1:4021) — completely separated from the verified 1.00 / 0.30 / 0.70 Testnet proof.",
                        "Yalnızca tarayıcınızda veya yerel sunucuda (127.0.0.1:4021) çalışan güvenli deneme araçları — doğrulanmış 1.00 / 0.30 / 0.70 Testnet kanıtından tamamen ayrıdır.",
                      )}
                    </p>
                  </div>
                  <span className={`${s.groupTag} ${s.groupTagSim}`}>
                    {t("Local Simulation Only", "Yalnızca Yerel Simülasyon")}
                  </span>
                </div>

                <div className={s.wsGrid}>
                  {simulationRoutes.map((route) => {
                    const loc = getLocalizedRoute(route, lang);
                    const when = WHEN_TO_USE[route.id];
                    return (
                      <article
                        key={route.id}
                        className={`${s.wsCard} ${s.wsCardSim}`}
                        data-testid={`roadmap-card-${route.id}`}
                      >
                        <div className={s.wsTop}>
                          <span className={s.wsCatChip}>
                            <span
                              className={`${s.wsIconBox} ${iconToneClass(route.trustTone)}`}
                            >
                              <WorkspaceIcon id={route.id} />
                            </span>
                            <span className={s.wsCatText}>
                              {route.stepCode ? (
                                <span className={s.wsStepCode}>
                                  {route.stepCode} ·{" "}
                                </span>
                              ) : null}
                              {loc.category}
                            </span>
                          </span>
                          <span className={`${s.wsPill} ${pillToneClass(route.trustTone)}`}>
                            {loc.trustMode}
                          </span>
                        </div>
                        <h4 className={s.wsTitle}>{loc.label}</h4>
                        <p className={s.wsGuide}>{loc.basicGuide}</p>
                        <p className={s.wsWhen}>
                          <b>{t("When to use: ", "Ne zaman kullanılır: ")}</b>
                          {t(when.en, when.tr)}
                        </p>
                        <div className={s.wsOpenBtn}>
                          <button
                            type="button"
                            className={s.wsBtn}
                            onClick={() => openWorkspaceInAdvanced(route.href)}
                          >
                            {t("Open in Advanced →", "İleri Modda Aç →")}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className={s.foot}>
        <div className={s.footInner}>
          <p className={s.footText}>
            {t(
              "Float402 Learning Hub · Strictly read-only documentation with zero keys, zero transfers, and explicit Mainnet NO-GO.",
              "Float402 Öğrenme Rehberi · Özel anahtar veya transfer içermeyen salt okunur dokümantasyon; Mainnet açıkça kapsam dışıdır.",
            )}
          </p>
          <div className={s.footLinks}>
            <Link className={`${s.btn} ${s.btnLine}`} href="/">
              {t("← Back to Home", "← Ana Sayfaya Dön")}
            </Link>
            <button
              type="button"
              className={`${s.btn} ${s.btnInk}`}
              onClick={() => openWorkspaceInAdvanced("/")}
            >
              {t("Open Advanced Overview →", "İleri Genel Bakışı Aç →")}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
