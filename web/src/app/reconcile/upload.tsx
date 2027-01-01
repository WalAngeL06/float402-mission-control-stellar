"use client";

import { useRef, useState } from "react";
import { review } from "@/lib/stellar/reconcile";
import { fromText, parseCsv, type Draft } from "./fields";
import { readDocument } from "./reader";
import { extractLocal } from "./local-ai";
import { useUiPreferences } from "@/lib/ui-preferences";
import s from "./upload.module.css";

const fields: [keyof Draft, string, string][] = [
  ["ref", "Reference", "Referans"],
  ["to", "Vendor G address", "Tedarikçi G adresi"],
  ["amount", "USDC amount", "USDC tutarı"],
  ["invoice", "Mission invoice ID (optional)", "Görev fatura kimliği (isteğe bağlı)"],
  ["tx", "Transaction hash (optional)", "İşlem hash'i (isteğe bağlı)"],
];
const separator = /[,\r\n]/;

function validate(
  rows: Draft[],
  t: (en: string, tr: string) => string,
): { lines: string; error?: never } | { error: string; invalid: number; lines?: never } {
  const invalid = rows.findIndex(row => fields.some(([key]) => separator.test(row[key])));
  if (invalid >= 0) {
    return {
      error: t(
        `Row ${invalid + 1} contains a comma or line break. Remove it from the field.`,
        `Satır ${invalid + 1} virgül veya satır sonu içeriyor. Alandan kaldırın.`,
      ),
      invalid,
    };
  }
  const lines = rows.map(row => fields.map(([key]) => row[key].trim()).join(",")).join("\n");
  try {
    review(lines, []);
    return { lines };
  } catch (error) {
    const message = (error as Error).message;
    const number = message.match(/row (\d+)/)?.[1];
    return { error: message, invalid: number ? Number(number) - 1 : -1 };
  }
}

export default function Upload({ onApply, marks }: { onApply: (rows: string, source:string) => void; marks:number }) {
  const { lang, t } = useUiPreferences();
  const picker = useRef<HTMLInputElement>(null);
  const active = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const [rows, setRows] = useState<Draft[]>([]);
  const [page, setPage] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [pasteError, setPasteError] = useState("");
  const row = rows[page];
  const check = row ? validate(rows, t) : null;
  const csv = /\.csv$/i.test(name);

  function reset() {
    setRows([]);
    setName("");
    setSource("");
    setPage(0);
    setConfirmed(false);
    setPasteError("");
    setStatus("");
    setError("");
  }

  async function read(files: FileList) {
    if (active.current) return;
    setConfirmed(false);
    setError("");
    setStatus("");
    const file = files[0];
    if (files.length !== 1 || !/\.(pdf|jpe?g|png|csv)$/i.test(file.name)) {
      setError(
        t(
          "Choose one PDF, JPG, PNG or CSV file.",
          "Tek bir PDF, JPG, PNG veya CSV dosyası seçin.",
        ),
      );
      return;
    }
    if (!file.size || file.size > 8 * 1024 * 1024) {
      setError(
        t(
          "Choose a non-empty file up to 8 MiB.",
          "En fazla 8 MiB boyutunda boş olmayan bir dosya seçin.",
        ),
      );
      return;
    }
    active.current = true;
    setBusy(true);
    setStatus(t("Reading on this device…", "Bu cihazda okunuyor…"));
    try {
      const isCsv = /\.csv$/i.test(file.name);
      const text = isCsv
        ? new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())
        : await readDocument(file, setStatus);
      if (!text.trim()) {
        throw Error(
          t("No readable text. Try another file.", "Okunabilir metin bulunamadı. Başka bir dosya deneyin."),
        );
      }
      const draft = isCsv ? parseCsv(text) : [fromText(text)];
      if (!draft.length) {
        throw Error(t("No invoice rows found.", "Fatura satırı bulunamadı."));
      }
      setPage(0);
      setPasteError("");
      setName(file.name);
      setSource(text);
      setRows(draft);
    } catch (error) {
      if (error instanceof TypeError && /\.csv$/i.test(file.name)) {
        setError(t("Choose a CSV encoded in UTF-8.", "UTF-8 kodlamalı bir CSV dosyası seçin."));
      } else {
        setError(
          error instanceof Error
            ? error.message
            : t("Could not read this file.", "Bu dosya okunamadı."),
        );
      }
    } finally {
      setStatus("");
      setBusy(false);
      active.current = false;
    }
  }

  async function useLocalAI() {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setConfirmed(false);
    setError("");
    setPasteError("");
    setStatus(t("Extracting fields with local AI…", "Yerel AI ile alanlar çıkarılıyor…"));
    try {
      const draft = await extractLocal(source);
      const current=rows[0];
      if ((draft.ref && current.ref && draft.ref!==current.ref) ||
          (draft.amount && current.amount && draft.amount!==current.amount)) {
        throw Error(
          t(
            "AI disagrees with your draft. Check the source. Your fields were kept.",
            "AI taslağınızla uyuşmuyor. Kaynağı kontrol edin. Mevcut alanlarınız korundu.",
          ),
        );
      }
      setRows([{ ...current, ref:current.ref || draft.ref, amount:current.amount || draft.amount }]);
      setStatus(
        t(
          "Local AI draft ready. Check every field against the source. Vendor addresses require separate verification.",
          "Yerel AI taslağı hazır. Her alanı kaynakla karşılaştırın. Tedarikçi adresleri ayrı doğrulama gerektirir.",
        ),
      );
    } catch (error) {
      setStatus("");
      setError(
        error instanceof Error
          ? error.message
          : t(
              "Local AI unavailable. Edit the fields manually.",
              "Yerel AI kullanılamıyor. Alanları elle düzenleyin.",
            ),
      );
    } finally {
      setBusy(false);
      active.current = false;
    }
  }

  function edit(key: keyof Draft, value: string) {
    setRows(rows.map((item, index) => index === page ? { ...item, [key]: value } : item));
    setConfirmed(false);
    setPasteError("");
    setStatus("");
  }

  return <div className={s.box}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      if (!busy) setDragging(true);
    }}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
        setDragging(false);
      }
    }}
    onDrop={event => {
      event.preventDefault();
      setDragging(false);
      if (event.dataTransfer.files.length) void read(event.dataTransfer.files);
    }}>
    <div className={dragging ? s.dragging : s.drop}>
      <div>
        <h2>{name || t("Drop an invoice or CSV here", "Fatura veya CSV dosyasını buraya bırakın")}</h2>
        <small>
          {t(
            "One invoice per PDF (up to 5 pages), JPG or PNG · CSV up to 300 rows · 8 MiB max · Local processing",
            "PDF (en fazla 5 sayfa), JPG veya PNG başına tek fatura · En fazla 300 satır CSV · Maks. 8 MiB · Yerel işleme",
          )}
        </small>
      </div>
      <input hidden ref={picker} type="file" accept=".pdf,.jpg,.jpeg,.png,.csv" disabled={busy}
        onChange={event => {
          if (event.target.files?.length) void read(event.target.files);
          event.target.value = "";
        }}/>
      <button type="button" disabled={busy} onClick={() => picker.current?.click()}>
        {name ? t("Choose another file", "Başka dosya seç") : t("Choose file", "Dosya seç")}
      </button>
    </div>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error} {row && t("Existing draft retained.", "Mevcut taslak korundu.")}</p>}
    {source && <details key={name}>
      <summary>{t("Source text", "Kaynak metin")}</summary>
      <pre tabIndex={0}>{source}</pre>
    </details>}
    {row && check && <div className={s.preview}>
      <p>
        {t(
          "Preview only. The review queue still shows your previous rows until you replace them.",
          "Yalnızca önizleme. Değiştirene kadar inceleme kuyruğu önceki satırlarınızı göstermeye devam eder.",
        )}
      </p>
      <div className={s.bar}>
        <strong aria-live="polite">
          {t(`Invoice ${page + 1} of ${rows.length}`, `Fatura ${page + 1} / ${rows.length}`)}
        </strong>
        {rows.length > 1 && <div className={s.pages}>
          <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
            {t("Previous", "Önceki")}
          </button>
          <button type="button" disabled={page === rows.length - 1} onClick={() => setPage(page + 1)}>
            {t("Next", "Sonraki")}
          </button>
        </div>}
        {!csv && <div className={s.ai}>
          <small>
            {t(
              "Clicking sends the extracted text to Ollama (qwen3.5:9b) on this computer. AI checks the reference and amount. It cannot set the payment address.",
              "Tıklamak çıkarılan metni bu bilgisayardaki Ollama (qwen3.5:9b) modeline gönderir. AI referansı ve tutarı kontrol eder; ödeme adresini belirleyemez.",
            )}
          </small>
          <button type="button" disabled={busy} onClick={useLocalAI}>
            {t("Re-extract with local AI", "Yerel AI ile yeniden çıkar")}
          </button>
        </div>}
      </div>
      {rows.length>1 && <div className={s.list} aria-label={t("All imported invoices", "İçe aktarılan tüm faturalar")}>
        {rows.map((item,i)=><button key={i} type="button" disabled={busy} aria-pressed={i===page}
          onClick={()=>setPage(i)}><b>{i+1}. {item.ref || t("Missing reference", "Eksik referans")}</b>
          <code>{item.to || t("Missing vendor", "Eksik tedarikçi")}</code><span>{item.amount || "—"} USDC</span></button>)}
      </div>}
      <fieldset className={s.fields} disabled={busy}>
        {fields.map(([key, labelEn, labelTr]) => <label key={key}>{lang === "tr" ? labelTr : labelEn}
          <input value={row[key]} spellCheck={false} autoComplete="off"
            onChange={event => edit(key, event.target.value)}
            onPaste={event => {
              if (!separator.test(event.clipboardData.getData("text"))) return;
              event.preventDefault();
              setConfirmed(false);
              setPasteError(
                t(
                  "Paste one field at a time, without commas or line breaks.",
                  "Virgül veya satır sonu olmadan her seferinde tek alan yapıştırın.",
                ),
              );
            }}/>
        </label>)}
      </fieldset>
      {!row.to && (
        <p>
          {t(
            "No verified address was read. Copy the full public G address from a trusted vendor record. Do not guess missing characters.",
            "Doğrulanmış adres okunamadı. Güvenilir tedarikçi kaydından tam açık G adresini kopyalayın. Eksik karakterleri tahmin etmeyin.",
          )}
        </p>
      )}
      {pasteError && <div className={s.bar}>
        <p role="alert">{pasteError}</p>
        <button type="button" onClick={() => setPasteError("")}>{t("Dismiss", "Kapat")}</button>
      </div>}
      {check.error && <div className={s.bar}>
        <p role="alert">{check.error}</p>
        {check.invalid >= 0 && check.invalid !== page &&
          <button type="button" onClick={() => setPage(check.invalid)}>
            {t(`Go to row ${check.invalid + 1}`, `Satır ${check.invalid + 1}'e git`)}
          </button>}
      </div>}
      <small>
        {t(
          `Replacing the current rows clears all review marks (${marks}). Check the original file before applying.`,
          `Mevcut satırları değiştirmek tüm inceleme işaretlerini (${marks}) temizler. Uygulamadan önce orijinal dosyayı kontrol edin.`,
        )}
      </small>
      <div className={s.confirm}>
        <label>
          <input type="checkbox" disabled={busy || !check.lines || !!pasteError}
            checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>
          <span>
            <b>{t("USDC only.", "Yalnızca USDC.")}</b>{" "}
            {t(
              "I checked every row against the source and confirmed the currency.",
              "Her satırı kaynakla karşılaştırdım ve para birimini doğruladım.",
            )}
          </span>
        </label>
        <button type="button" disabled={busy || !confirmed || !check.lines || !!pasteError}
          onClick={() => {
            if (!confirmed || !check.lines || active.current) return;
            onApply(check.lines,source);
            reset();
            setStatus(
              t(
                `Replaced all invoice rows with ${rows.length} from the file. Review marks reset.`,
                `Tüm fatura satırları dosyadaki ${rows.length} satırla değiştirildi. İnceleme işaretleri sıfırlandı.`,
              ),
            );
          }}>{t("Replace all rows", "Tüm satırları değiştir")}</button>
      </div>
    </div>}
    {name && <button className={s.cancel} type="button" disabled={busy} onClick={reset}>{t("Discard file", "Dosyayı iptal et")}</button>}
  </div>;
}
