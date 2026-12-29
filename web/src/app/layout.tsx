import type { Metadata } from "next";
import { Funnel_Display, Funnel_Sans, Martian_Mono } from "next/font/google";
import "./globals.css";

const displayFont = Funnel_Display({
  subsets: ["latin"],
  variable: "--f402-display",
  display: "swap",
});

const sansFont = Funnel_Sans({
  subsets: ["latin"],
  variable: "--f402-sans",
  display: "swap",
});

const monoFont = Martian_Mono({
  subsets: ["latin"],
  axes: ["wdth"],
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
      <body>{children}</body>
    </html>
  );
}
