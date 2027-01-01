"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { isStellarAccount, isStellarTxHash, shortAddress, stroopsExact } from "@/lib/stellar/format";
import type { Payment } from "@/lib/stellar/reconcile";
import { useUiPreferences } from "@/lib/ui-preferences";
import s from "./watch.module.css";

export type WatchState = {
  checkedAt: string;
  results: Array<{
    hash: string;
    status: "verified" | "not_found" | "failed" | "invalid" | "unavailable";
    payment?: Payment;
    latestLedger?: number;
  }>;
};

const labels = {
  verified: "Payment verified",
  not_found: "Hash not found",
  failed: "Transaction failed",
  invalid: "Invalid payment evidence",
  unavailable: "Lookup unavailable"
};
const labelsTr: Record<keyof typeof labels, string> = {
  verified: "Ödeme doğrulandı",
  not_found: "Hash bulunamadı",
  failed: "İşlem başarısız",
  invalid: "Geçersiz ödeme kanıtı",
  unavailable: "Sorgu kullanılamıyor"
};
type WatchStatusCode =
  | ""
  | "checking"
  | "timed_out"
  | "outside_window"
  | "expired"
  | "failed"
  | "paused"
  | "blocked_empty"
  | "blocked_limit"
  | "blocked_invalid";
const empty = { checkedAt: "", results: [] };
const validityMs = 60_000;

function validLedger(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

function validPayment(payment: Payment, hash: string) {
  if (payment.hash !== hash || !isStellarTxHash(payment.id) ||
      !isStellarAccount(payment.to) || !validLedger(payment.ledger) ||
      typeof payment.amount !== "string" || !/^(0|[1-9]\d{0,29})\.\d{2,7}$/.test(payment.amount)) {
    return false;
  }
  const [whole, fraction] = payment.amount.split(".");
  const units = BigInt(whole + fraction.padEnd(7, "0"));
  return units > 0n && stroopsExact(units) === payment.amount;
}

function validate(state: WatchState, hashes: string[]) {
  const checked = Date.parse(state.checkedAt);
  if (!Number.isFinite(checked) || new Date(checked).toISOString() !== state.checkedAt ||
      !Array.isArray(state.results) || state.results.length !== hashes.length) {
    throw Error();
  }
  const remaining = new Set(hashes);
  for (const { hash, status, payment, latestLedger } of state.results) {
    if (!remaining.delete(hash) || !Object.hasOwn(labels, status) ||
        (latestLedger !== undefined && !validLedger(latestLedger))) throw Error();
    if (status === "verified") {
      if (!payment || !validPayment(payment, hash) ||
          (latestLedger !== undefined && payment.ledger > latestLedger)) throw Error();
    } else if (payment !== undefined) throw Error();
  }
  return state;
}

export default function Watch({ hashes, onChange }: {
  hashes: string[];
  onChange: (state: WatchState | null) => void;
}) {
  const { lang, t } = useUiPreferences();
  const key = [...new Set(hashes.map(hash => hash.toLowerCase()))].sort().join(",");
  const blockedCode: WatchStatusCode = !key ? "blocked_empty" :
    key.split(",").length > 12 ? "blocked_limit" :
    !hashes.every(isStellarTxHash) ? "blocked_invalid" : "";
  const [enabled, setEnabled] = useState(false);
  const [auto, setAuto] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState<WatchState>(empty);
  const [statusCode, setStatusCode] = useState<WatchStatusCode>("");
  const notify = useRef(onChange);
  useLayoutEffect(() => { notify.current = onChange }, [onChange]);

  useLayoutEffect(() => {
    if (!enabled) return;
    const requested = key.split(",");
    let controller: AbortController | undefined;
    let next: ReturnType<typeof setTimeout>;
    let expiry: ReturnType<typeof setTimeout>;
    let timeout: ReturnType<typeof setTimeout>;

    function clear(code: WatchStatusCode) {
      setState(empty);
      setStatusCode(code);
      notify.current(empty);
    }

    async function check() {
      if (document.hidden || controller) return;
      clearTimeout(expiry);
      clear("checking");
      const request = new AbortController();
      controller = request;
      timeout = setTimeout(() => {
        request.abort();
        controller = undefined;
        clear("timed_out");
        if (auto) next = setTimeout(check, 30_000);
      }, 20_000);
      try {
        const response = await fetch("/api/mission/payments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hashes: requested }),
          cache: "no-store",
          signal: request.signal
        });
        if (!response.ok) throw Error();
        const result = validate(await response.json(), requested);
        if (request.signal.aborted) return;
        const age = Date.now() - Date.parse(result.checkedAt);
        if (age >= validityMs || age < -validityMs) {
          clear("outside_window");
        } else {
          setState(result);
          setStatusCode("");
          notify.current(result);
          expiry = setTimeout(() => clear("expired"), validityMs - Math.max(0, age));
        }
      } catch {
        if (!request.signal.aborted) clear("failed");
      } finally {
        if (!request.signal.aborted) {
          clearTimeout(timeout);
          controller = undefined;
          if (auto) next = setTimeout(check, 30_000);
        }
      }
    }

    function visibility() {
      if (document.hidden) {
        clearTimeout(next);
        clearTimeout(timeout);
        clearTimeout(expiry);
        controller?.abort();
        controller = undefined;
        clear("paused");
      } else if (auto) {
        void check();
      }
    }

    if (blockedCode) {
      clear(blockedCode);
      return;
    }
    document.addEventListener("visibilitychange", visibility);
    void check();
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      controller?.abort();
      clearTimeout(next);
      clearTimeout(timeout);
      clearTimeout(expiry);
    };
  }, [enabled, key, blockedCode, auto, refresh]);

  function statusText(code: WatchStatusCode): string {
    switch (code) {
      case "checking":
        return t("Checking Testnet…", "Testnet kontrol ediliyor…");
      case "timed_out":
        return t(
          "Testnet timed out. Refresh to retry.",
          "Testnet zaman aşımına uğradı. Yeniden denemek için yenileyin.",
        );
      case "outside_window":
        return t(
          "Check time outside the 60-second window. Refresh to retry.",
          "Kontrol zamanı 60 saniyelik pencerenin dışında. Yeniden denemek için yenileyin.",
        );
      case "expired":
        return t(
          "Results expired. Refresh to check again.",
          "Sonuçların süresi doldu. Yeniden kontrol etmek için yenileyin.",
        );
      case "failed":
        return t(
          "Testnet check failed. Refresh to retry.",
          "Testnet kontrolü başarısız. Yeniden denemek için yenileyin.",
        );
      case "paused":
        return t(
          "Check paused. Refresh to verify again.",
          "Kontrol duraklatıldı. Tekrar doğrulamak için yenileyin.",
        );
      case "blocked_empty":
        return t(
          "Add a transaction hash to check Testnet.",
          "Testnet kontrolü için bir işlem hash'i ekleyin.",
        );
      case "blocked_limit":
        return t(
          "Check up to 12 unique hashes per batch.",
          "Grup başına en fazla 12 benzersiz hash kontrol edilebilir.",
        );
      case "blocked_invalid":
        return t("Check the transaction hashes.", "İşlem hash'lerini kontrol edin.");
      default:
        return "";
    }
  }

  const verified = state.results.filter(result => result.status === "verified").length;
  const blockedMessage = statusText(blockedCode);
  const activeMessage = statusText(statusCode);
  const statusLabels = lang === "tr" ? labelsTr : labels;
  return <div className={s.watch}>
    <div className={s.controls}>
      <label>
        <input type="checkbox" checked={enabled} disabled={!enabled && !!blockedCode}
          onChange={event => {
            const active = event.target.checked;
            setEnabled(active);
            setAuto(false);
            setState(empty);
            setStatusCode(active ? "checking" : "");
            onChange(active ? empty : null);
          }}/>
        {t("Live Testnet verification", "Canlı Testnet doğrulaması")}
      </label>
      {enabled && <>
        <label>
          <input type="checkbox" checked={auto} disabled={!!blockedCode}
            onChange={event => setAuto(event.target.checked)}/>
          {t("Auto-refresh every 30s", "30 sn'de bir otomatik yenile")}
        </label>
        <button type="button" disabled={!!blockedCode || statusCode === "checking"}
          onClick={() => setRefresh(value => value + 1)}>{t("Refresh", "Yenile")}</button>
      </>}
    </div>
    <div role="status" className={s.status}>
      {!enabled
        ? blockedMessage || t(
            "Check up to 12 hashes from this batch and the vault history. Only transaction hashes leave this page.",
            "Bu listedeki ve kasa geçmişindeki en fazla 12 hash'i kontrol edin. Bu sayfadan yalnızca işlem hash'leri dışarı gider.",
          )
        : activeMessage || (
            lang === "tr" ? (
              <>
                {state.results.length} ödemeden {verified} tanesi doğrulandı · Kontrol:{" "}
                <time dateTime={state.checkedAt}>{state.checkedAt.slice(11, 19)} UTC</time> · 60 sn geçerli
              </>
            ) : (
              <>
                {verified} of {state.results.length} payments verified · Checked{" "}
                <time dateTime={state.checkedAt}>{state.checkedAt.slice(11, 19)} UTC</time> · Valid for 60s
              </>
            )
          )}
    </div>
    {enabled && state.results.length > 0 && <ul className={s.results}>
      {state.results.map(result => <li key={result.hash}>
        <span title={result.hash}>{shortAddress(result.hash, 8, 6)}</span>
        <span className={result.status === "verified" ? s.ok : s.hold}>{statusLabels[result.status]}</span>
      </li>)}
    </ul>}
    {enabled && state.results.some(result => result.status === "not_found") &&
      <small>{t("A missing hash leaves payment status unknown.", "Bulunmayan hash ödeme durumunu belirsiz bırakır.")}</small>}
  </div>;
}
