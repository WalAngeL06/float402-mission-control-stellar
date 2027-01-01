import type { Metadata } from "next";
import { Academy } from "./academy";

export const metadata: Metadata = {
  title: "Learn & Guide · Float402",
  description:
    "Plain-language guide to Float402 AI spending limits, Stellar Soroban vaults, invoice reconciliation, cash buffers, and safe local simulation.",
};

export default function LearnPage() {
  return <Academy />;
}
