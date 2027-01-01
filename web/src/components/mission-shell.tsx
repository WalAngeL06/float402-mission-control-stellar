"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Lang } from "@/lib/i18n";
import {
  getLocalizedRoute,
  getRouteById,
  getRoutesByGroup,
  type MissionRoute,
  type RouteId,
  type TrustTone,
} from "@/lib/navigation";
import { useUiPreferences } from "@/lib/ui-preferences";
import s from "./mission-shell.module.css";

export interface MissionShellProps {
  active: RouteId;
  rightSlot?: ReactNode;
}

const OVERVIEW_ROUTES = getRoutesByGroup("overview");
const LEARN_ROUTES = getRoutesByGroup("learn");
const OPERATION_ROUTES = getRoutesByGroup("operations");
const SIMULATION_ROUTES = getRoutesByGroup("simulation");

const DEEP_WORKSPACE_IDS: ReadonlySet<RouteId> = new Set<RouteId>([
  "panel",
  "reconcile",
  "treasury",
  "sandbox",
  "checkout",
  "rescue",
]);

function toneClassName(tone: TrustTone): string {
  if (tone === "live") return s.toneLive;
  if (tone === "simulation") return s.toneSimulation;
  return s.toneHybrid;
}

function dotClassName(tone: TrustTone): string {
  if (tone === "live") return s.dotLive;
  if (tone === "simulation") return s.dotSimulation;
  return s.dotHybrid;
}

function ShellBrandIcon() {
  return (
    <svg
      className={s.brandMark}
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

function DrawerGroup({
  heading,
  routes,
  active,
  lang,
  onSelect,
}: {
  heading: string;
  routes: readonly MissionRoute[];
  active: RouteId;
  lang: Lang;
  onSelect: () => void;
}) {
  return (
    <div className={s.drawerGroup}>
      <p className={s.drawerHeading}>{heading}</p>
      <div className={s.drawerList}>
        {routes.map((route) => {
          const isCurrent = route.id === active;
          const loc = getLocalizedRoute(route, lang);
          return (
            <Link
              key={route.id}
              href={route.href}
              className={s.drawerLink}
              aria-current={isCurrent ? "page" : undefined}
              onClick={onSelect}
            >
              <span className={s.drawerLinkMain}>
                <span className={s.drawerLabel}>{loc.label}</span>
                <span className={`${s.drawerBadge} ${toneClassName(route.trustTone)}`}>
                  <span
                    className={`${s.trustDot} ${dotClassName(route.trustTone)}`}
                    aria-hidden="true"
                  />
                  {loc.trustMode}
                </span>
              </span>
              <span className={s.drawerSummary}>{loc.summary}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export function MissionShell({ active, rightSlot }: MissionShellProps) {
  const { lang, setLang, mode, setMode, t } = useUiPreferences();

  function switchMode(next: "basic" | "advanced") {
    setMode(next);
    // Basic and advanced home are different pages; start the new one at its top.
    if (active === "overview" && next !== mode) window.scrollTo({ top: 0, behavior: "instant" });
  }
  const [menuOpen, setMenuOpen] = useState(false);
  const [guideDismissed, setGuideDismissed] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  const current = getRouteById(active);
  const currentLoc = getLocalizedRoute(current, lang);
  const isDeepWorkspace = DEEP_WORKSPACE_IDS.has(active);
  const learnRoute = LEARN_ROUTES[0];
  const learnLoc = getLocalizedRoute(learnRoute, lang);

  useEffect(() => {
    setMenuOpen(false);
    setGuideDismissed(false);
  }, [active]);

  useEffect(() => {
    const nextTitle =
      active === "overview"
        ? lang === "tr"
          ? "Float402 · Stellar Soroban Üzerinde Sınırlı AI Hazinesi"
          : "Float402 · Scoped AI Treasury on Stellar Soroban"
        : `${currentLoc.label} · Float402`;

    const applyTitle = () => {
      if (document.title !== nextTitle) {
        document.title = nextTitle;
      }
    };

    applyTitle();
    const rafId = window.requestAnimationFrame(applyTitle);
    const timerId = window.setTimeout(applyTitle, 50);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [active, lang, currentLoc.label]);

  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        toggleRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  return (
    <header className={s.shellHeader} data-testid="mission-shell">
      <div className={s.barInner}>
        <Link
          href="/"
          className={s.brandLink}
          aria-label={t("Float402 Overview", "Float402 Genel Bakış")}
          onClick={() => setMenuOpen(false)}
        >
          <ShellBrandIcon />
          <span className={s.brandName}>Float402</span>
        </Link>

        <nav
          className={s.desktopNav}
          aria-label={t("Primary navigation", "Ana gezinme")}
        >
          {mode === "basic" ? (
            <>
              <Link
                href="/"
                className={s.navLink}
                title={t("Start — Basic Home", "Başlangıç — Basit Görünüm")}
                aria-current={active === "overview" ? "page" : undefined}
              >
                {t("Start", "Başlangıç")}
              </Link>
              <Link
                href={learnRoute.href}
                className={s.navLink}
                title={`${learnLoc.label} — ${learnLoc.trustMode}`}
                aria-current={active === "learn" ? "page" : undefined}
              >
                {learnLoc.shortLabel}
              </Link>
              <span className={s.navDivider} aria-hidden="true" />
              {OPERATION_ROUTES.map((route) => {
                const loc = getLocalizedRoute(route, lang);
                return (
                  <Link
                    key={route.id}
                    href={route.href}
                    className={s.navLink}
                    title={`${loc.label} — ${loc.trustMode}`}
                    aria-current={route.id === active ? "page" : undefined}
                  >
                    {loc.shortLabel}
                  </Link>
                );
              })}
              {current.group === "simulation" ? (
                <>
                  <span className={s.navDivider} aria-hidden="true" />
                  <Link
                    href={current.href}
                    className={s.navLink}
                    title={`${currentLoc.label} — ${currentLoc.trustMode}`}
                    aria-current="page"
                  >
                    {currentLoc.shortLabel}
                  </Link>
                </>
              ) : null}
            </>
          ) : (
            <>
              {OVERVIEW_ROUTES.map((route) => {
                const loc = getLocalizedRoute(route, lang);
                return (
                  <Link
                    key={route.id}
                    href={route.href}
                    className={s.navLink}
                    title={`${loc.label} — ${loc.trustMode}`}
                    aria-current={route.id === active ? "page" : undefined}
                  >
                    {loc.shortLabel}
                  </Link>
                );
              })}

              <span className={s.navDivider} aria-hidden="true" />

              <div
                className={s.navGroup}
                role="group"
                aria-label={t("Operations", "Operasyonlar")}
              >
                <span className={s.groupTag} aria-hidden="true">
                  {t("OPS", "Canlı")}
                </span>
                {OPERATION_ROUTES.map((route) => {
                  const loc = getLocalizedRoute(route, lang);
                  return (
                    <Link
                      key={route.id}
                      href={route.href}
                      className={s.navLink}
                      title={`${loc.label} — ${loc.trustMode}`}
                      aria-current={route.id === active ? "page" : undefined}
                    >
                      {loc.shortLabel}
                    </Link>
                  );
                })}
              </div>

              <span className={s.navDivider} aria-hidden="true" />

              <div
                className={s.navGroup}
                role="group"
                aria-label={t("Simulators", "Simülatörler")}
              >
                <span className={s.groupTag} aria-hidden="true">
                  {t("SIM", "Test")}
                </span>
                {SIMULATION_ROUTES.map((route) => {
                  const loc = getLocalizedRoute(route, lang);
                  return (
                    <Link
                      key={route.id}
                      href={route.href}
                      className={s.navLink}
                      title={`${loc.label} — ${loc.trustMode}`}
                      aria-current={route.id === active ? "page" : undefined}
                    >
                      {loc.shortLabel}
                    </Link>
                  );
                })}
              </div>

              <span className={s.navDivider} aria-hidden="true" />

              {LEARN_ROUTES.map((route) => {
                const loc = getLocalizedRoute(route, lang);
                return (
                  <Link
                    key={route.id}
                    href={route.href}
                    className={s.navLink}
                    title={`${loc.label} — ${loc.trustMode}`}
                    aria-current={route.id === active ? "page" : undefined}
                  >
                    {loc.shortLabel}
                  </Link>
                );
              })}
            </>
          )}
        </nav>

        <span className={s.mobileRowBreak} aria-hidden="true" />

        <span
          className={`${s.trustBadge} ${toneClassName(current.trustTone)}`}
          data-testid="shell-trust-badge"
          title={currentLoc.trustDetail}
        >
          <span
            className={`${s.trustDot} ${dotClassName(current.trustTone)}`}
            aria-hidden="true"
          />
          <span className={s.trustText}>{currentLoc.trustMode}</span>
        </span>

        <div
          className={`${s.segmented} ${s.modeToggle}`}
          role="group"
          aria-label={t("Interface mode", "Arayüz modu")}
          data-testid="mode-toggle"
        >
          <button
            type="button"
            className={s.segBtn}
            data-testid="mode-basic"
            aria-pressed={mode === "basic"}
            onClick={() => switchMode("basic")}
          >
            {t("Basic", "Basit")}
          </button>
          <button
            type="button"
            className={s.segBtn}
            data-testid="mode-advanced"
            aria-pressed={mode === "advanced"}
            onClick={() => switchMode("advanced")}
          >
            {t("Advanced", "İleri")}
          </button>
        </div>

        <div
          className={`${s.segmented} ${s.langToggle}`}
          role="group"
          aria-label={t("Language", "Dil")}
          data-testid="lang-toggle"
        >
          <button
            type="button"
            className={s.segBtn}
            data-testid="lang-en"
            aria-pressed={lang === "en"}
            onClick={() => setLang("en")}
          >
            EN
          </button>
          <button
            type="button"
            className={s.segBtn}
            data-testid="lang-tr"
            aria-pressed={lang === "tr"}
            onClick={() => setLang("tr")}
          >
            TR
          </button>
        </div>

        <button
          ref={toggleRef}
          type="button"
          className={s.menuToggle}
          aria-expanded={menuOpen}
          aria-controls="mission-mobile-drawer"
          data-testid="shell-menu-toggle"
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          {menuOpen ? t("Close", "Kapat") : t("Menu", "Menü")}
        </button>
      </div>

      {rightSlot ? (
        <div className={s.contextStrip}>
          <div className={s.contextInner}>{rightSlot}</div>
        </div>
      ) : null}

      {mode === "basic" && isDeepWorkspace && !guideDismissed ? (
        <div className={s.basicGuideStrip} data-testid="basic-route-guide">
          <div className={s.basicGuideInner}>
            <p className={s.basicGuideText}>
              <span className={s.basicGuideTag}>
                {t("Basic Guide", "Basit Rehber")}
              </span>
              <span className={s.basicGuideBody}>{currentLoc.basicGuide}</span>
            </p>
            <div className={s.basicGuideActions}>
              <Link href="/" className={s.basicGuideLink}>
                {t("← Basic Home", "← Basit Başlangıç")}
              </Link>
              <button
                type="button"
                className={s.basicGuideBtn}
                onClick={() => setMode("advanced")}
              >
                {t("Advanced Nav", "İleri Menü")}
              </button>
              <button
                type="button"
                className={s.basicGuideClose}
                aria-label={t("Dismiss guide bar", "Rehber çubuğunu kapat")}
                onClick={() => setGuideDismissed(true)}
              >
                ×
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div id="mission-mobile-drawer" className={s.drawer} hidden={!menuOpen}>
        {menuOpen ? (
          <nav
            className={s.drawerInner}
            aria-label={t(
              "Mobile workspace navigation",
              "Mobil çalışma alanı menüsü",
            )}
          >
            <div className={s.drawerControlsCard}>
              <div className={s.drawerModeRow}>
                <span className={s.drawerHeading}>
                  {t("View Mode", "Görünüm Modu")}
                </span>
                <div
                  className={s.segmented}
                  role="group"
                  aria-label={t("Mobile interface mode", "Mobil arayüz modu")}
                  data-testid="drawer-mode-toggle"
                >
                  <button
                    type="button"
                    className={s.segBtn}
                    data-testid="drawer-mode-basic"
                    aria-pressed={mode === "basic"}
                    onClick={() => setMode("basic")}
                  >
                    {t("Basic", "Basit")}
                  </button>
                  <button
                    type="button"
                    className={s.segBtn}
                    data-testid="drawer-mode-advanced"
                    aria-pressed={mode === "advanced"}
                    onClick={() => setMode("advanced")}
                  >
                    {t("Advanced", "İleri")}
                  </button>
                </div>
              </div>
              <p className={s.drawerTrustNote}>{currentLoc.trustDetail}</p>
            </div>

            <DrawerGroup
              heading={t("Overview", "Genel Bakış")}
              routes={OVERVIEW_ROUTES}
              active={active}
              lang={lang}
              onSelect={() => setMenuOpen(false)}
            />
            <DrawerGroup
              heading={t("Learn & Guide", "Öğrenme Rehberi")}
              routes={LEARN_ROUTES}
              active={active}
              lang={lang}
              onSelect={() => setMenuOpen(false)}
            />
            <DrawerGroup
              heading={t(
                "Operations · Live & Hybrid",
                "Operasyonlar · Canlı ve Karma",
              )}
              routes={OPERATION_ROUTES}
              active={active}
              lang={lang}
              onSelect={() => setMenuOpen(false)}
            />
            <DrawerGroup
              heading={t(
                "Isolated Local Simulators",
                "Yalıtılmış Yerel Simülatörler",
              )}
              routes={SIMULATION_ROUTES}
              active={active}
              lang={lang}
              onSelect={() => setMenuOpen(false)}
            />
            {rightSlot ? (
              <div className={s.drawerContext}>
                <p className={s.drawerHeading}>
                  {t("Workspace Context", "Çalışma Alanı Bilgisi")}
                </p>
                <div className={s.drawerSlot}>{rightSlot}</div>
              </div>
            ) : null}
          </nav>
        ) : null}
      </div>
    </header>
  );
}
