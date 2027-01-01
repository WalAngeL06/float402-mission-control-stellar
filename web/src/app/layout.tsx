import type { Metadata } from "next";
import { Plus_Jakarta_Sans, Inter, JetBrains_Mono } from "next/font/google";
import { UiPreferencesProvider } from "@/lib/ui-preferences";
import "./globals.css";

const displayFont = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  variable: "--f402-display",
  display: "swap",
});

const sansFont = Inter({
  subsets: ["latin", "latin-ext"],
  variable: "--f402-sans",
  display: "swap",
});

const monoFont = JetBrains_Mono({
  subsets: ["latin", "latin-ext"],
  variable: "--f402-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Float402 · Scoped AI Treasury on Stellar Soroban",
  description:
    "Scoped spending authority and programmable corporate treasury management for autonomous AI teams, enforced on-chain by Stellar Soroban.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${displayFont.variable} ${sansFont.variable} ${monoFont.variable}`}
    >
      <body>
        <UiPreferencesProvider>{children}</UiPreferencesProvider>
      </body>
    </html>
  );
}
