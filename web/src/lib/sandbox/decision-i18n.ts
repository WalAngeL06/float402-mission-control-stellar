import type { Lang } from "../i18n.ts";

export type MissionDisplayStatus = "unfunded" | "active" | "expired" | "closed";

/**
 * The contract keeps status 1 (Active) until close(), but refuses payments from mission_expiry on.
 * The badge has to show that, otherwise an expired mission looks usable.
 */
export function missionDisplayStatus(
  status: number,
  now: bigint,
  missionExpiry: bigint,
): MissionDisplayStatus {
  if (status === 2) return "closed";
  if (status !== 1) return "unfunded";
  return now >= missionExpiry ? "expired" : "active";
}

const CONTRACT_RULE_TR: Record<number, string> = {
  1: "MissionVault kaydı henüz başlatılmadı.",
  2: "Kurucu adresleri birbirinden farklı, görev bitişi de defter zamanından ileride olmalıdır.",
  3: "Görev kalıcı olarak kapatıldı.",
  4: "Bu işlem için görev durumu Aktif (1) olmalıdır.",
  5: "Şu anki zaman görev bitişinde veya sonrasında.",
  6: "Tutar, tahsis limiti ve işlem başı üst sınır sıfırdan büyük olmalıdır.",
  7: "İstenen tahsis limiti serbest görev rezervini aşıyor.",
  8: "Bu grant_id ile bu görevde zaten bir tahsis var.",
  9: "Belirtilen grant_id için tahsis bulunamadı.",
  10: "Hedef tahsis kalıcı olarak iptal edildi.",
  11: "Şu anki zaman tahsis bitişinde veya sonrasında.",
  12: "Tahsis veya eşleşme bilgileri sınır, süre ya da rol ayrımı kurallarını ihlal ediyor.",
  13: "Ödeme yapılan tedarikçi, tahsisin onaylı tedarikçisiyle eşleşmiyor.",
  14: "Ödeme tutarı işlem başı üst sınırı aşıyor.",
  15: "Ödeme tutarı tahsisin kalan limitini aşıyor.",
  16: "32 baytlık bu invoice_id bu görevde daha önce ödendi.",
  17: "Zincir üstü i128 veya u32 hesabı taştı.",
  18: "Tahsis zaten iptal edilmiş.",
  19: "Görev boyunca verilebilecek tahsis sayısına (MAX_GRANTS = 32) ulaşıldı.",
  20: "SAC bakiye değişimi beklenen transfer tutarıyla eşleşmedi.",
  21: "(ajan, tedarikçi) çifti şu anda Şirket Sahibi tarafından onaylı değil.",
  22: "(ajan, tedarikçi) çifti zaten onaylı.",
  23: "Onaylı çift sınırına (MAX_APPROVED_PAIRS = 64) ulaşıldı.",
};

const SUCCESS_TR: Array<[RegExp, string]> = [
  [/^Agent paid (\S+) from grant '(.+)'\.$/, "Ajan, '$2' tahsisinden $1 ödedi."],
  [/^Owner approved pair \((.+)\)\.$/, "Şirket Sahibi çifti onayladı ($1)."],
  [/^Owner revoked pair \((.+)\)\.$/, "Şirket Sahibi çifti duraklattı ($1)."],
  [/^Owner funded (\S+) \((\d+) stroops\)\.$/, "Şirket Sahibi $1 yatırdı ($2 stroop)."],
  [/^Manager created grant '(.+)' with cap (\S+)\.$/, "Yönetici '$1' tahsisini $2 limitle oluşturdu."],
  [
    /^Owner revoked grant '(.+)', returning (\S+) to unlocked\.$/,
    "Şirket Sahibi '$1' tahsisini iptal etti; $2 serbest rezerve döndü.",
  ],
  [/^Owner closed mission and refunded (\S+)\.$/, "Şirket Sahibi görevi kapattı ve $1 iade aldı."],
];

/** Engine messages stay English in exports; only their display is localized. */
export function localizeDecisionMessage(message: string, code: number | null, lang: Lang): string {
  if (lang !== "tr") return message;
  if (code !== null && CONTRACT_RULE_TR[code]) return CONTRACT_RULE_TR[code];
  for (const [pattern, replacement] of SUCCESS_TR) {
    if (pattern.test(message)) return message.replace(pattern, replacement);
  }
  return message;
}
