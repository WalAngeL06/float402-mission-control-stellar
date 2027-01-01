import { tx, type Lang } from "./i18n.ts";

export type RouteId =
  | "overview"
  | "learn"
  | "panel"
  | "reconcile"
  | "treasury"
  | "sandbox"
  | "checkout"
  | "rescue";

export type RouteGroup = "overview" | "learn" | "operations" | "simulation";
export type TrustTone = "live" | "hybrid" | "simulation";

export interface MissionRoute {
  id: RouteId;
  href: string;
  stepCode: string;
  categoryEn: string;
  categoryTr: string;
  openCtaEn: string;
  openCtaTr: string;
  label: string;
  shortLabel: string;
  labelTr: string;
  shortLabelTr: string;
  group: RouteGroup;
  trustMode: string;
  trustModeTr: string;
  trustDetail: string;
  trustDetailTr: string;
  trustTone: TrustTone;
  summary: string;
  summaryTr: string;
  basicGuideEn: string;
  basicGuideTr: string;
}

export interface LocalizedMissionRoute {
  label: string;
  shortLabel: string;
  category: string;
  openCta: string;
  trustMode: string;
  trustDetail: string;
  summary: string;
  basicGuide: string;
}

export const MISSION_ROUTES: readonly MissionRoute[] = [
  {
    id: "overview",
    href: "/",
    stepCode: "",
    categoryEn: "Overview",
    categoryTr: "Genel Bakış",
    openCtaEn: "Open Overview",
    openCtaTr: "Genel Bakışı Aç",
    label: "Overview",
    shortLabel: "Overview",
    labelTr: "Genel Bakış",
    shortLabelTr: "Özet",
    group: "overview",
    trustMode: "Testnet Proof + Hub",
    trustModeTr: "Testnet Kanıtı + Merkez",
    trustDetail:
      "Verified MissionVault v2 Stellar Testnet evidence (1.00 / 0.30 / 0.70 USDC) and direct entry to read-only and local simulation workspaces.",
    trustDetailTr:
      "Doğrulanmış MissionVault v2 Stellar Testnet kanıtı (1.00 / 0.30 / 0.70 USDC) ile salt okunur inceleme ve yerel simülasyon alanlarına doğrudan giriş.",
    trustTone: "hybrid",
    summary:
      "Executive overview, verified Testnet v2 lifecycle proof, and workspace directory.",
    summaryTr:
      "Yönetici özeti, doğrulanmış Testnet v2 yaşam döngüsü kanıtı ve çalışma alanı rehberi.",
    basicGuideEn:
      "Start here to see how Float402 caps AI budgets on Stellar Testnet and jump straight into any workspace.",
    basicGuideTr:
      "Float402'nin Stellar Testnet üzerinde AI bütçelerini nasıl sınırladığını görmek ve doğru alana geçmek için buradan başlayın.",
  },
  {
    id: "learn",
    href: "/learn",
    stepCode: "",
    categoryEn: "Guide",
    categoryTr: "Rehber",
    openCtaEn: "Open Learn & Guide",
    openCtaTr: "Öğrenme Rehberini Aç",
    label: "Learn & Guide",
    shortLabel: "Learn",
    labelTr: "Öğrenme Rehberi",
    shortLabelTr: "Rehber",
    group: "learn",
    trustMode: "Beginner Guide",
    trustModeTr: "Başlangıç Rehberi",
    trustDetail:
      "Plain-language walkthrough of Float402, MissionVault v2 spending caps, Stellar Testnet evidence, and local simulation tools. Read-only guide with zero keys or transfers.",
    trustDetailTr:
      "Float402, MissionVault v2 harcama sınırları, Stellar Testnet kanıtları ve yerel simülasyon araçlarının sade anlatımlı rehberi. Anahtar veya transfer içermeyen salt okunur dokümantasyon.",
    trustTone: "hybrid",
    summary:
      "Zero-jargon primer on AI spending guardrails, Stellar Testnet proofs, and when to use each Float402 workspace.",
    summaryTr:
      "AI harcama sınırları, Stellar Testnet kanıtları ve her Float402 çalışma alanının ne zaman kullanılacağına dair sade başlangıç rehberi.",
    basicGuideEn:
      "New to Float402 or Stellar? Read clear step-by-step explanations before opening live telemetry or simulators.",
    basicGuideTr:
      "Float402 veya Stellar dünyasında yeni misiniz? Canlı telemetri ya da simülatörleri açmadan önce adım adım sade anlatımları inceleyin.",
  },
  {
    id: "panel",
    href: "/panel",
    stepCode: "01",
    categoryEn: "Vault Telemetry",
    categoryTr: "Kasa Telemetrisi",
    openCtaEn: "Open Mission Control",
    openCtaTr: "Kontrol Merkezini Aç",
    label: "Mission Control",
    shortLabel: "Control",
    labelTr: "Kontrol Merkezi",
    shortLabelTr: "Kontrol",
    group: "operations",
    trustMode: "Live Testnet Read-Only",
    trustModeTr: "Canlı Testnet Salt Okunur",
    trustDetail:
      "Reads live Stellar Testnet Soroban RPC state and renders the CFO Mission Receipt. Read-only inspection with zero keys or transaction submission.",
    trustDetailTr:
      "Canlı Stellar Testnet Soroban RPC durumunu okur ve CFO Görev Makbuzu oluşturur. Anahtar veya işlem gönderimi olmadan salt okunur inceleme.",
    trustTone: "live",
    summary:
      "Live read-only MissionVault v2 ledger telemetry, grant timeline, rejection probes, and printable CFO receipt.",
    summaryTr:
      "Canlı salt okunur MissionVault v2 defter telemetrisi, bütçe zaman çizelgesi, ret doğrulamaları ve yazdırılabilir CFO makbuzu.",
    basicGuideEn:
      "Read-only live view of MissionVault v2 on Stellar Testnet. Inspect balances, blocked attempts, and print the CFO receipt safely.",
    basicGuideTr:
      "Stellar Testnet üzerindeki MissionVault v2 için salt okunur canlı görünüm. Bakiyeleri, engellenen denemeleri inceleyin ve CFO makbuzunu güvenle yazdırın.",
  },
  {
    id: "reconcile",
    href: "/reconcile",
    stepCode: "02",
    categoryEn: "Invoice Audit",
    categoryTr: "Fatura Denetimi",
    openCtaEn: "Open Payment Review",
    openCtaTr: "Fatura İncelemeyi Aç",
    label: "Payment Review",
    shortLabel: "Review",
    labelTr: "Fatura İnceleme",
    shortLabelTr: "Fatura",
    group: "operations",
    trustMode: "Live RPC + Local AI",
    trustModeTr: "Canlı RPC + Yerel AI",
    trustDetail:
      "Reconciles vendor invoices against historical snapshot or opt-in Stellar Testnet RPC checks using browser-local document parsing and optional on-device AI.",
    trustDetailTr:
      "Tedarikçi faturalarını tarayıcı içi belge okuma ve isteğe bağlı yerel AI ile geçmiş anlık görüntüye veya isteğe bağlı Stellar Testnet RPC kontrollerine karşı eşleştirir.",
    trustTone: "hybrid",
    summary:
      "Match USDC vendor invoices against verified vault transfers with optional live Testnet RPC checks and local OCR.",
    summaryTr:
      "USDC tedarikçi faturalarını doğrulanmış kasa transferleriyle isteğe bağlı canlı Testnet RPC kontrolleri ve yerel OCR ile eşleştirin.",
    basicGuideEn:
      "Upload or pick a sample PDF/image invoice to verify whether its USDC amount matches confirmed Stellar Testnet transfers.",
    basicGuideTr:
      "Bir örnek PDF veya fatura görseli seçip USDC tutarının doğrulanmış Stellar Testnet transferleriyle uyuşup uyuşmadığını kontrol edin.",
  },
  {
    id: "treasury",
    href: "/treasury",
    stepCode: "03",
    categoryEn: "Liquidity & DeFi",
    categoryTr: "Likidite ve DeFi",
    openCtaEn: "Open Treasury & DeFi",
    openCtaTr: "Hazine Planını Aç",
    label: "Treasury & DeFi",
    shortLabel: "Treasury",
    labelTr: "Hazine Planı",
    shortLabelTr: "Hazine",
    group: "operations",
    trustMode: "Local Plan + Live Pool RPC",
    trustModeTr: "Yerel Plan + Canlı Havuz RPC",
    trustDetail:
      "Deterministic 30-day integer cash-flow forecast, verified Payment Review report import, optional loopback Ollama brief, and read-only Testnet pool RPC inspection.",
    trustDetailTr:
      "Deterministik 30 günlük tam sayılı nakit akışı tahmini, doğrulanmış Fatura İnceleme raporu aktarımı, isteğe bağlı yerel Ollama özeti ve salt okunur Testnet havuz RPC incelemesi.",
    trustTone: "hybrid",
    summary:
      "30-day liquidity stress test, safe deployable cap, grounded local AI audit brief, and Blend/DeFindex pool guardrails.",
    summaryTr:
      "30 günlük likidite stres testi, güvenli kullanılabilir limit, yerel AI denetim özeti ve Blend/DeFindex havuz korumaları.",
    basicGuideEn:
      "Plan how much USDC stays liquid versus safely deployable in Blend or DeFindex pools with a 30-day cash-flow guardrail.",
    basicGuideTr:
      "30 günlük nakit akışı planıyla ne kadar USDC'nin kasada kalması, ne kadarının Blend veya DeFindex havuzlarında değerlendirilebileceğini hesaplayın.",
  },
  {
    id: "sandbox",
    href: "/sandbox",
    stepCode: "04",
    categoryEn: "Rule Lab",
    categoryTr: "Kural Laboratuvarı",
    openCtaEn: "Open Policy Sandbox",
    openCtaTr: "Kural Deneme Alanını Aç",
    label: "Policy Sandbox",
    shortLabel: "Sandbox",
    labelTr: "Kural Deneme Alanı",
    shortLabelTr: "Deneme",
    group: "simulation",
    trustMode: "Local Simulation",
    trustModeTr: "Yerel Simülasyon",
    trustDetail:
      "Browser-local policy-engine preflight and comparison. No Soroban RPC submissions, no keys, and zero token transfers.",
    trustDetailTr:
      "Tarayıcı içinde çalışan kural motoru ön kontrolü ve karşılaştırma. Soroban RPC gönderimi, anahtar veya token transferi yoktur.",
    trustTone: "simulation",
    summary:
      "Browser-local MissionVault v2 policy simulator, side-by-side rule comparison, and unsigned manifest export.",
    summaryTr:
      "Tarayıcı içi MissionVault v2 kural simülatörü, yan yana kural karşılaştırması ve imzasız manifest dışa aktarımı.",
    basicGuideEn:
      "Experiment with AI spending limits locally in your browser without touching Stellar Testnet—see which requests pass or get blocked.",
    basicGuideTr:
      "Stellar Testnet'e dokunmadan tarayıcınızda AI harcama kurallarını test edin; hangi isteklerin geçtiğini veya engellendiğini anında görün.",
  },
  {
    id: "checkout",
    href: "/checkout",
    stepCode: "05",
    categoryEn: "Payment Flow",
    categoryTr: "Ödeme Akışı",
    openCtaEn: "Open Agent Checkout",
    openCtaTr: "Ajan Ödeme Akışını Aç",
    label: "Agent Checkout",
    shortLabel: "Checkout",
    labelTr: "Ajan Ödeme Akışı",
    shortLabelTr: "Ödeme",
    group: "simulation",
    trustMode: "Local Simulation (402)",
    trustModeTr: "Yerel Simülasyon (402)",
    trustDetail:
      "HTTP 402 checkout simulation, isolated from live CFO receipts. Runs in your browser here, or against a local server (127.0.0.1:4021) on your computer.",
    trustDetailTr:
      "Canlı CFO makbuzlarından yalıtılmış HTTP 402 ödeme simülasyonu. Burada tarayıcınızda, bilgisayarınızda ise yerel sunucuyla (127.0.0.1:4021) çalışır.",
    trustTone: "simulation",
    summary:
      "Simulated HTTP 402 quote-and-settle agent checkout flow with idempotency and tampering probes.",
    summaryTr:
      "Simüle edilen HTTP 402 teklif ve ödeme ajan akışı ile mükerrer işlem ve kurcalama kontrolleri.",
    basicGuideEn:
      "See how an AI agent receives an HTTP 402 quote and settles a bounded payment in an isolated local simulation.",
    basicGuideTr:
      "Bir AI ajanın yalıtılmış yerel simülasyonda HTTP 402 fiyat teklifi alıp sınırlı bir ödemeyi nasıl tamamladığını adım adım izleyin.",
  },
  {
    id: "rescue",
    href: "/rescue",
    stepCode: "06",
    categoryEn: "Failover Drill",
    categoryTr: "Yedekleme Tatbikatı",
    openCtaEn: "Open Mission Rescue",
    openCtaTr: "Görev Kurtarmayı Aç",
    label: "Mission Rescue",
    shortLabel: "Rescue",
    labelTr: "Görev Kurtarma",
    shortLabelTr: "Kurtarma",
    group: "simulation",
    trustMode: "Local Simulation",
    trustModeTr: "Yerel Simülasyon",
    trustDetail:
      "Isolated 9-stage vendor-failover simulation (0.32 / 0.68 USDC), completely separate from the historical 0.30 / 0.70 Testnet proof.",
    trustDetailTr:
      "Geçmiş 0.30 / 0.70 Testnet kanıtından tamamen ayrı, yalıtılmış 9 aşamalı tedarikçi geçiş simülasyonu (0.32 / 0.68 USDC).",
    trustTone: "simulation",
    summary:
      "Deterministic 9-stage vendor-failover and risk-radar simulation isolated from historical Testnet evidence.",
    summaryTr:
      "Geçmiş Testnet kanıtından yalıtılmış, deterministik 9 aşamalı tedarikçi geçişi ve risk radarı simülasyonu.",
    basicGuideEn:
      "Walk through a simulated vendor outage where spending pauses safely and switches to a backup provider with zero real transfers.",
    basicGuideTr:
      "Gerçek transfer yapmadan, bir tedarikçi kesintisinde harcamanın nasıl güvenle durdurulup yedek sağlayıcıya aktarıldığını adım adım izleyin.",
  },
] as const;

export function getRouteById(id: RouteId): MissionRoute {
  const found = MISSION_ROUTES.find((route) => route.id === id);
  if (!found) {
    throw new Error(`Unknown Float402 route id: ${String(id)}`);
  }
  return found;
}

export function getRoutesByGroup(group: RouteGroup): readonly MissionRoute[] {
  return MISSION_ROUTES.filter((route) => route.group === group);
}

export function getLocalizedRoute(
  route: MissionRoute,
  lang: Lang,
): LocalizedMissionRoute {
  return {
    label: tx(lang, route.label, route.labelTr),
    shortLabel: tx(lang, route.shortLabel, route.shortLabelTr),
    category: tx(lang, route.categoryEn, route.categoryTr),
    openCta: tx(lang, route.openCtaEn, route.openCtaTr),
    trustMode: tx(lang, route.trustMode, route.trustModeTr),
    trustDetail: tx(lang, route.trustDetail, route.trustDetailTr),
    summary: tx(lang, route.summary, route.summaryTr),
    basicGuide: tx(lang, route.basicGuideEn, route.basicGuideTr),
  };
}
