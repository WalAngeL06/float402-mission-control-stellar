"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import b from "./brand.module.css";

export const BRAND = {
  name: "Float402",
  product: "Mission Control",
  orgName: "MissionVault v2",
  orgSub: "Stellar Testnet · USDC SAC",
  repoUrl: "https://github.com/WalAngeL06/float402-mission-control-stellar",
} as const;

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      className={className ? `${b.brandMarkSvg} ${className}` : b.brandMarkSvg}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="9" fill="#0A2E40" />
      <polygon points="8,8.5 25,8.5 22.5,12.5 5.5,12.5" fill="#FFFFFF" />
      <polygon points="8,14 23,14 20.5,18 5.5,18" fill="#C9F158" />
      <polygon points="8,19.5 18.5,19.5 16,23.5 5.5,23.5" fill="#FFFFFF" />
    </svg>
  );
}

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

export function Roll({ text, className }: { text: string; className?: string }) {
  return (
    <span className={className ? `${b.roll} ${className}` : b.roll}>
      <span className={b.vhOnly}>{text}</span>
      {[...text].map((ch, idx) =>
        /\d/.test(ch) ? (
          <span key={idx} className={b.dg} aria-hidden="true">
            <span
              className={b.rs}
              style={{ transform: `translateY(${-Number(ch) * 1.08}em)` }}
            >
              {DIGITS.map((d) => (
                <span key={d}>{d}</span>
              ))}
            </span>
          </span>
        ) : (
          <span key={idx} className={b.ch} aria-hidden="true">
            {ch}
          </span>
        ),
      )}
    </span>
  );
}

export function AppTopbar({
  active,
  rightSlot,
}: {
  active: "overview" | "panel" | "sandbox" | "checkout" | "rescue";
  rightSlot?: ReactNode;
}) {
  return (
    <header className={b.bar}>
      <Link className={b.brandLink} href="/" aria-label={`${BRAND.name} Overview`}>
        <BrandMark />
        <span>{BRAND.name}</span>
      </Link>

      <div className={b.org}>
        <b>{BRAND.orgName}</b>
        <span>{BRAND.orgSub}</span>
      </div>

      <nav className={b.tabs} aria-label="Mission Control views">
        <Link
          href="/"
          className={b.tabLink}
          aria-current={active === "overview" ? "page" : undefined}
        >
          Overview
        </Link>
        <Link
          href="/panel"
          className={b.tabLink}
          aria-current={active === "panel" ? "page" : undefined}
        >
          Mission Control
        </Link>
        <Link
          href="/sandbox"
          className={b.tabLink}
          aria-current={active === "sandbox" ? "page" : undefined}
        >
          Policy Sandbox
        </Link>
        <Link
          href="/checkout"
          className={b.tabLink}
          aria-current={active === "checkout" ? "page" : undefined}
        >
          Checkout Demo
        </Link>
        <Link
          href="/rescue"
          className={b.tabLink}
          aria-current={active === "rescue" ? "page" : undefined}
        >
          Mission Rescue
        </Link>
      </nav>

      {rightSlot ? <div className={b.who}>{rightSlot}</div> : null}
    </header>
  );
}
