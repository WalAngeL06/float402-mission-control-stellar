export type Lang = "en" | "tr";
export type UiMode = "basic" | "advanced";

export interface LocalizedText {
  en: string;
  tr: string;
}

export const DEFAULT_LANG: Lang = "en";
export const DEFAULT_UI_MODE: UiMode = "basic";

export const STORAGE_KEY_LANG = "float402.lang";
export const STORAGE_KEY_MODE = "float402.mode";

export const PROTECTED_TERMS = [
  "Stellar",
  "Soroban",
  "USDC",
  "DeFi",
  "AI",
  "Testnet",
  "Blend",
  "DeFindex",
  "Float402",
  "trading",
  "RPC",
  "CSV",
  "PDF",
  "x402",
  "SAC",
  "WASM",
  "MissionVault",
  "CFO",
  "OCR",
  "Qwen",
] as const;

export function pickText(lang: Lang, text: LocalizedText): string {
  return lang === "tr" ? text.tr : text.en;
}

export function tx(lang: Lang, en: string, tr: string): string {
  return lang === "tr" ? tr : en;
}

export function localizeFormattedNumber(formatted: string, lang: Lang): string {
  if (lang !== "tr") return formatted;
  return formatted.replace(/[,.]/g, (ch) => (ch === "," ? "." : ","));
}

/**
 * Accepts the thousands grouping the page itself displays ("100.000,50" in TR, "100,000.50" in EN)
 * and returns a plain decimal string. Anything else is returned unchanged for the strict parser.
 */
export function normalizeAmountInput(raw: string, lang: Lang): string {
  const value = raw.trim();
  if (lang === "tr") {
    if (/^[1-9]\d{0,2}(\.\d{3})+(,\d{1,7})?$/.test(value)) {
      return value.replace(/\./g, "").replace(",", ".");
    }
    return /^\d+,\d{1,7}$/.test(value) ? value.replace(",", ".") : value;
  }
  return /^[1-9]\d{0,2}(,\d{3})+(\.\d{1,7})?$/.test(value) ? value.replace(/,/g, "") : value;
}

export function parseLang(value: string | null | undefined): Lang | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "en" || normalized === "tr") {
    return normalized;
  }
  return null;
}

export function parseUiMode(value: string | null | undefined): UiMode | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "basic" || normalized === "advanced") {
    return normalized;
  }
  return null;
}
