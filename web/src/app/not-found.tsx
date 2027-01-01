"use client";

import Link from "next/link";
import { useUiPreferences } from "@/lib/ui-preferences";

const buttonStyle = {
  display: "inline-flex",
  padding: "0.7rem 1.2rem",
  borderRadius: "999px",
  fontWeight: 700,
  background: "var(--ink)",
  color: "var(--lime)",
} as const;

export default function NotFound() {
  const { t } = useUiPreferences();
  return (
    <main style={{ maxWidth: "40rem", margin: "0 auto", padding: "18vh var(--gut) 4rem" }}>
      <p style={{ margin: 0, fontWeight: 700, color: "var(--muted)" }}>Float402 · 404</p>
      <h1 style={{ margin: "0.4rem 0 0.8rem", fontFamily: "var(--display)", color: "var(--ink)" }}>
        {t("This page does not exist", "Bu sayfa bulunamadı")}
      </h1>
      <p style={{ margin: "0 0 1.4rem", color: "var(--text-2)" }}>
        {t(
          "The address may be mistyped or the page has moved.",
          "Adres yanlış yazılmış ya da sayfa taşınmış olabilir.",
        )}
      </p>
      <Link href="/" style={buttonStyle}>
        {t("Go to the home page", "Ana sayfaya dön")}
      </Link>
    </main>
  );
}
