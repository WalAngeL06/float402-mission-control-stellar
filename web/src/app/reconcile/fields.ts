import { isStellarAccount, isStellarTxHash } from "../../lib/stellar/format.ts";

export type Draft = {ref:string; to:string; amount:string; invoice:string; tx:string};

const columns: (keyof Draft)[] = ["ref", "to", "amount", "invoice", "tx"];
const aliases: Record<keyof Draft, string[]> = {
  ref: ["ref", "reference", "invoice ref", "invoice reference", "invoice number", "invoice no",
    "referans", "fatura", "fatura no", "fatura numarası", "fatura referansı", "belge no"],
  to: ["to", "vendor", "vendor address", "vendor g address", "vendor account", "recipient",
    "recipient address", "address", "account", "stellar address", "stellar account", "g address",
    "alıcı", "alıcı adresi", "adres", "hesap", "satıcı", "satıcı adresi", "tedarikçi adresi", "stellar adresi"],
  amount: ["amount", "amount usdc", "usdc", "usdc amount", "total", "total usdc",
    "tutar", "usdc tutarı", "tutar usdc", "toplam", "toplam tutar"],
  invoice: ["invoice", "invoice id", "mission invoice id", "fatura id", "fatura kimliği"],
  tx: ["tx", "tx hash", "transaction hash", "işlem hash", "işlem özeti", "işlem karması"],
};

function empty(): Draft {
  return {ref:"", to:"", amount:"", invoice:"", tx:""};
}

function checkInput(text:string) {
  if (text.length > 100000) throw Error("Input exceeds 100,000 characters.");
  if (/S[A-Z2-7]{55}|(?:secret key|private key|seed phrase|mnemonic|gizli anahtar|özel anahtar)\s*[:=]/i.test(text)) {
    throw Error("Remove secret keys and recovery phrases before importing.");
  }
}

function validRef(value:string) {
  return /^[a-z0-9][a-z0-9_./-]{0,63}$/i.test(value);
}

function validAmount(value:string) {
  return /^(0|[1-9]\d{0,29})(\.\d{1,7})?$/.test(value) && /[1-9]/.test(value);
}

// A comma followed by three digits can also be a thousands separator.
function decimal(value:string) {
  if (/^\d+,\d+$/.test(value) && !/,\d{3}$/.test(value)) return value.replace(",", ".");
  return value;
}

function csvRows(text:string) {
  const rows:string[][] = [];
  let row:string[] = [];
  let separator = "";
  let pos = 0;
  function invalid(message:string) {
    const number = rows.length + 1 - Number(hasHeader(rows[0]));
    return Error(message + " on row " + number + ".");
  }
  while (pos < text.length) {
    let value = "";
    if (text[pos] === '"') {
      let closed = false;
      pos++;
      while (pos < text.length) {
        const char = text[pos++];
        if (char !== '"') {
          value += char;
        } else if (text[pos] === '"') {
          value += '"';
          pos++;
        } else {
          closed = true;
          break;
        }
      }
      if (!closed || (text[pos] && !/[,;\r\n]/.test(text[pos]))) {
        throw invalid("Invalid quoted CSV field");
      }
    } else {
      const start = pos;
      while (pos < text.length && !/[\r\n]/.test(text[pos]) &&
             (separator ? text[pos] !== separator : !/[,;]/.test(text[pos]))) pos++;
      value = text.slice(start, pos);
      if (value.includes('"')) throw invalid("Invalid CSV quote");
    }
    if (/^[\s\p{Cc}]*[=+@-]/u.test(value) || /^[\t\r]/.test(value)) {
      throw invalid("Remove spreadsheet formulas and control characters");
    }
    row.push(value.trim());
    const next = text[pos++];
    if (next === "," || next === ";") {
      separator ||= next;
      if (next !== separator) throw invalid("Use one CSV delimiter");
      if (pos === text.length) row.push("");
      else continue;
    }
    if (next === "\r" && text[pos] === "\n") pos++;
    if (row.length > 1 || row[0]) rows.push(row);
    row = [];
  }
  return rows;
}

function header(value:string): keyof Draft | "currency" | undefined {
  const name = value.toLowerCase().replace(/i\u0307|ı/g, "i").replace(/[_.()#-]+/g, " ").trim().replace(/\s+/g, " ");
  if (["currency", "currency code", "asset", "asset code", "para birimi", "döviz", "varlik", "birim"].includes(name)) {
    return "currency";
  }
  return columns.find(key => aliases[key].some(alias => alias.replace(/ı/g, "i") === name));
}

function hasHeader(row:string[] = []) {
  return row.filter(Boolean).length > 1 && row.some(header) &&
    !row.some(value => isStellarAccount(value) || validAmount(decimal(value)));
}

export function parseCsv(text:string): Draft[] {
  checkInput(text);
  const rows = csvRows(text.replace(/^\uFEFF/, ""));
  const headers = (rows[0] ?? []).map(header);
  const mapped = hasHeader(rows[0]);
  if (mapped) {
    rows.shift();
    const keys = headers.filter(Boolean);
    if (new Set(keys).size !== keys.length) throw Error("Duplicate CSV column.");
  }
  if (!rows.length || rows.length > 300) throw Error("Import 1–300 invoice rows.");
  const order = mapped ? headers : columns;
  return rows.map((row, index) => {
    if (row.length !== order.length) throw Error("Check column count on row " + (index + 1) + ".");
    const draft = empty();
    order.forEach((key, i) => {
      if (key === "currency") {
        if (row[i].toUpperCase() !== "USDC") throw Error("Expected USDC on row " + (index + 1) + ".");
      } else if (key) draft[key] = row[i];
    });
    draft.amount = decimal(draft.amount);
    if ((draft.ref && !validRef(draft.ref)) || (draft.to && !isStellarAccount(draft.to)) ||
        (draft.amount && !validAmount(draft.amount)) || (draft.invoice && !isStellarTxHash(draft.invoice)) ||
        (draft.tx && !isStellarTxHash(draft.tx))) {
      throw Error("Check invoice fields on row " + (index + 1) + ".");
    }
    if (!columns.some(key => draft[key])) throw Error("Missing invoice fields on row " + (index + 1) + ".");
    return draft;
  });
}

function unique(values:string[]) {
  return new Set(values).size === 1 ? values[0] : "";
}

function sourceFields(text:string) {
  checkInput(text);
  const refs = [...text.matchAll(/(?<![\p{L}\d])(?:ref(?:erence)?|referans|invoice(?:\s+(?:no\.?|number|ref(?:erence)?))?|fatura(?:\s+(?:no\.?|numaras[ıi]|referans[ıi]))?|belge\s+no\.?)(?:\s*[:#]\s*|[ \t]+)([a-z0-9][a-z0-9_./-]*)(?![\p{L}\d_./-]|,[\p{L}\d])/giu)]
    .map(match => match[1].replace(/\.$/, ""))
    .filter(value => validRef(value) && !isStellarAccount(value) && !isStellarTxHash(value) &&
      !/^(?:id|date|no|number|amount|total|tutar|tarihi|usdc)$/i.test(value));
  const accounts = [...text.matchAll(/(?<![\p{L}\d_])G[A-Z2-7]{55}(?![\p{L}\d_])/gu)]
    .map(match => match[0]).filter(isStellarAccount);
  const amounts:string[] = [];
  const due:string[] = [];
  // Capture the entire numeric expression before validating it, including grouping and date separators.
  for (const match of text.matchAll(/(?<![\p{L}\d_.,+\-−])(\d+(?:[.,/-]\d+|[\p{Zs}\t]+\d+)*)[\p{Zs}\t]*USDC\b|\bUSDC[\p{Zs}\t]*[:=]?[\p{Zs}\t]*(\d+(?:[.,/-]\d+|[\p{Zs}\t]+\d+)*)(?![\p{L}\d_/-]|[.,]\d)/giu)) {
    const value = match[1] ?? match[2];
    amounts.push(value);
    const prefix = text.slice(Math.max(0, match.index - 80), match.index);
    if (/(?:^|[^\p{L}\d])(?:(?:total|amount|balance)\s+due|ödenecek\s+tutar)\s*[:=]?\s*$/iu.test(prefix)) {
      due.push(value);
    }
  }
  const uncertain=/(?:[-−+]\s*\d[\d.,]*\s*USDC\b|\bUSDC\s*[:=]?\s*[-−+]?\d[\d.,]*\s*%|\bUSDC\s*[:=]?\s*[-−+]\s*\d)/iu.test(text);
  return {ref:unique(refs), to:unique(accounts), amount:uncertain?"":unique(amounts), due:uncertain?"":unique(due)};
}

export function fromText(text:string): Draft {
  const fields = sourceFields(text);
  const amount = decimal(fields.amount);
  return {...empty(), ref:fields.ref, to:fields.to, amount:validAmount(amount) ? amount : ""};
}

export function grounded(text:string, answer:string): Draft {
  const fields = sourceFields(text);
  const draft = empty();
  let response:unknown;
  try {
    response = JSON.parse(answer);
  } catch {
    return draft;
  }
  if (!response || typeof response !== "object" || Array.isArray(response) ||
      Object.keys(response).length !== 3 || !("ref" in response && "to" in response && "amount" in response) ||
      typeof response.ref !== "string" || typeof response.to !== "string" || typeof response.amount !== "string") {
    return draft;
  }
  if (response.ref === fields.ref) draft.ref = fields.ref;
  if (response.to === fields.to) draft.to = fields.to;
  if (response.amount === (fields.amount || fields.due) && validAmount(decimal(response.amount))) {
    draft.amount = decimal(response.amount);
  }
  return draft;
}
