"""Cross-route bilingual (EN/TR) & Dual-Mode (Basic/Advanced) Playwright E2E QA for Float402 R19.

Verifies all 8 routes (/, /learn, /panel, /reconcile, /treasury, /sandbox, /checkout, /rescue)
against a local `next start` server on 127.0.0.1 at 1366x900, 1280x800, and 375x812.
"""

from __future__ import annotations

import argparse
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from playwright.sync_api import ConsoleMessage, Page, sync_playwright

WEB_DIR = Path(__file__).resolve().parents[1]

ROUTES = [
    {
        "id": "overview",
        "href": "/",
        "deep": False,
        "trust_en": "Testnet Proof + Hub",
        "trust_tr": "Testnet Kanıtı + Merkez",
    },
    {
        "id": "learn",
        "href": "/learn",
        "deep": False,
        "trust_en": "Beginner Guide",
        "trust_tr": "Başlangıç Rehberi",
    },
    {
        "id": "panel",
        "href": "/panel",
        "deep": True,
        "trust_en": "Live Testnet Read-Only",
        "trust_tr": "Canlı Testnet Salt Okunur",
    },
    {
        "id": "reconcile",
        "href": "/reconcile",
        "deep": True,
        "trust_en": "Live RPC + Local AI",
        "trust_tr": "Canlı RPC + Yerel AI",
    },
    {
        "id": "treasury",
        "href": "/treasury",
        "deep": True,
        "trust_en": "Local Plan + Live Pool RPC",
        "trust_tr": "Yerel Plan + Canlı Havuz RPC",
    },
    {
        "id": "sandbox",
        "href": "/sandbox",
        "deep": True,
        "trust_en": "Local Simulation",
        "trust_tr": "Yerel Simülasyon",
    },
    {
        "id": "checkout",
        "href": "/checkout",
        "deep": True,
        "trust_en": "Local Simulation (402)",
        "trust_tr": "Yerel Simülasyon (402)",
    },
    {
        "id": "rescue",
        "href": "/rescue",
        "deep": True,
        "trust_en": "Local Simulation",
        "trust_tr": "Yerel Simülasyon",
    },
]

DEEP_ROUTES = [r for r in ROUTES if r["deep"]]


def pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def wait_for_server(
    base_url: str, proc: subprocess.Popen[bytes], log_path: Path, timeout_s: float = 35.0
) -> None:
    deadline = time.monotonic() + timeout_s
    last_err = ""
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            tail = (
                log_path.read_text(encoding="utf-8", errors="replace")[-2000:]
                if log_path.exists()
                else ""
            )
            raise RuntimeError(
                f"next start exited prematurely (code={proc.returncode}). Log tail:\n{tail}"
            )
        try:
            with urllib.request.urlopen(f"{base_url}/", timeout=2.0) as resp:
                if resp.status == 200:
                    return
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_err = str(exc)
        time.sleep(0.35)
    tail = (
        log_path.read_text(encoding="utf-8", errors="replace")[-2000:]
        if log_path.exists()
        else ""
    )
    raise RuntimeError(f"Timed out waiting for {base_url}/ ({last_err}). Log tail:\n{tail}")


def start_local_server(port: int, log_path: Path) -> subprocess.Popen[bytes]:
    next_bin = WEB_DIR / "node_modules" / "next" / "dist" / "bin" / "next"
    node_exe = shutil.which("node")
    if node_exe and next_bin.is_file():
        cmd = [node_exe, str(next_bin), "start", "-H", "127.0.0.1", "-p", str(port)]
    else:
        npm_exe = shutil.which("npm.cmd") or shutil.which("npm")
        if not npm_exe:
            raise RuntimeError("Could not find node/next or npm on PATH to start Next.js server.")
        cmd = [npm_exe, "run", "start", "--", "-H", "127.0.0.1", "-p", str(port)]

    log_file = log_path.open("wb")
    try:
        env = dict(os.environ)
        env["NODE_ENV"] = "production"
        proc = subprocess.Popen(
            cmd,
            cwd=str(WEB_DIR),
            stdout=log_file,
            stderr=subprocess.STDOUT,
            env=env,
        )
    finally:
        log_file.close()
    return proc


def stop_local_server(proc: subprocess.Popen[bytes] | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    try:
        proc.terminate()
        proc.wait(timeout=5)
    except Exception:
        try:
            if os.name == "nt":
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    check=False,
                )
            else:
                proc.kill()
                proc.wait(timeout=5)
        except Exception:
            pass


def is_hydration_message(text: str) -> bool:
    lower = text.lower()
    return (
        "hydration" in lower
        or "did not match" in lower
        or "server rendered html" in lower
        or "text content does not match" in lower
    )


def is_expected_console_error(msg: ConsoleMessage, current_route: str) -> bool:
    text = msg.text or ""
    loc_url = ""
    try:
        loc_url = (msg.location or {}).get("url", "") or ""
    except Exception:
        loc_url = ""

    if "ERR_ABORTED" in text:
        return True
    if current_route == "/checkout" and (
        "127.0.0.1:4021" in text
        or "127.0.0.1:4021" in loc_url
        or "ERR_CONNECTION_REFUSED" in text
    ):
        return True
    return False


def assert_zero_overflow(page: Page, label: str) -> dict[str, int]:
    dims = page.evaluate(
        "() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth })"
    )
    assert dims["scrollWidth"] <= dims["clientWidth"], (
        f"Horizontal overflow on {label}: scrollWidth={dims['scrollWidth']} > clientWidth={dims['clientWidth']}"
    )
    return dims


def save_screenshot(
    page: Page,
    filename: str,
    out_dir: Path,
    brain_dir: Path | None,
    full_page: bool = False,
) -> None:
    shot_path = out_dir / filename
    page.screenshot(path=str(shot_path), full_page=full_page)
    if brain_dir is not None:
        shutil.copy2(shot_path, brain_dir / filename)
    print(f"SCREENSHOT_SAVED: {filename}", flush=True)


def attach_error_collectors(
    page: Page, route_ref: list[str], errors: list[str], label: str
) -> None:
    def on_pageerror(err: Exception) -> None:
        errors.append(f"[{label} {route_ref[0]} pageerror] {err}")

    def on_console(msg: ConsoleMessage) -> None:
        text = msg.text or ""
        if is_hydration_message(text):
            errors.append(f"[{label} {route_ref[0]} hydration] {text}")
            return
        if msg.type != "error":
            return
        if is_expected_console_error(msg, route_ref[0]):
            return
        errors.append(f"[{label} {route_ref[0]} console.error] {text}")

    page.on("pageerror", on_pageerror)
    page.on("console", on_console)


def run_qa(base_url: str, out_dir: Path, brain_dir: Path | None) -> None:
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(channel="msedge")
        except Exception:
            browser = pw.chromium.launch()

        try:
            # ------------------------------------------------------------------
            # (a) Default first load on / is Basic + EN + Interactive Cash Check
            # (b) Interactive 30-Second Safe Cash Check (presets, edit, fail-closed)
            # (c) Switch to TR, check document.documentElement.lang & protected terms
            # (f) Reload persistence for TR + Advanced with ZERO hydration warnings
            # ------------------------------------------------------------------
            ctx = browser.new_context(viewport={"width": 1366, "height": 900})
            page = ctx.new_page()
            route_ref = ["/"]
            errors: list[str] = []
            attach_error_collectors(page, route_ref, errors, "flow-desktop")

            resp = page.goto(f"{base_url}/", wait_until="networkidle", timeout=30000)
            assert resp is not None and resp.status == 200, f"Expected 200 on /, got {resp}"

            page.get_by_test_id("basic-hero").wait_for(state="visible", timeout=10000)
            page.get_by_test_id("basic-cash-check").wait_for(state="visible", timeout=10000)
            assert page.get_by_test_id("mode-basic").get_attribute("aria-pressed") == "true", (
                "Default mode on first visit must be Basic"
            )
            assert page.get_by_test_id("lang-en").get_attribute("aria-pressed") == "true", (
                "Default lang on first visit must be EN"
            )
            assert page.evaluate("() => document.documentElement.lang") == "en", (
                "Expected html lang='en' by default"
            )
            assert_zero_overflow(page, "/ Basic EN (1366x900)")
            save_screenshot(page, "r19-basic-en-1366.png", out_dir, brain_dir)

            # (b) Interactive 30-Second Safe Cash Check
            result_box = page.get_by_test_id("basic-safe-result")
            default_result = " ".join(result_box.inner_text().split())
            assert "10,000.00 USDC" in default_result, (
                f"Expected default 10,000.00 USDC safe cash, got {default_result!r}"
            )

            page.get_by_role("button", name="Treasury 120,000").click()
            preset_result = " ".join(result_box.inner_text().split())
            assert "32,000.00 USDC" in preset_result, (
                f"Expected 32,000.00 USDC for Treasury preset, got {preset_result!r}"
            )

            page.locator("#basic-cash-now").fill("42000")
            page.locator("#basic-bills-month").fill("30000")
            page.locator("#basic-safety-cushion").fill("4500")
            edited_result = " ".join(result_box.inner_text().split())
            assert "7,500.00 USDC" in edited_result, (
                f"Expected 7,500.00 USDC after manual edit, got {edited_result!r}"
            )

            # Shortfall check
            page.locator("#basic-cash-now").fill("20000")
            shortfall_result = " ".join(result_box.inner_text().split())
            assert "0.00 USDC" in shortfall_result and "14,500.00 USDC" in shortfall_result, (
                f"Expected shortfall warning with 14,500.00 USDC, got {shortfall_result!r}"
            )

            # Fail-closed invalid input check
            page.locator("#basic-cash-now").fill("-500")
            invalid_result = " ".join(result_box.inner_text().split())
            assert "Invalid Input" in invalid_result or "Check your numbers" in invalid_result, (
                f"Expected fail-closed notice on invalid input, got {invalid_result!r}"
            )

            # Restore agency preset for clean screenshot
            page.get_by_role("button", name="Agency 50,000").click()
            print("CASH_CHECK_PASS: default, preset, manual edit, shortfall, fail-closed verified", flush=True)

            # (c) Switch to TR
            page.get_by_test_id("lang-tr").click()
            page.wait_for_function("() => document.documentElement.lang === 'tr'", timeout=5000)
            assert page.get_by_test_id("lang-tr").get_attribute("aria-pressed") == "true"
            hero_tr = " ".join(page.get_by_test_id("basic-hero").inner_text().split())
            assert "Stellar" in hero_tr and "USDC" in hero_tr and "Float402" in hero_tr, (
                f"Protected terms missing in TR hero: {hero_tr!r}"
            )
            assert "şirket" in hero_tr.lower() or "nakdini" in hero_tr.lower(), (
                f"Expected Turkish hero text, got: {hero_tr!r}"
            )
            assert_zero_overflow(page, "/ Basic TR (1366x900)")
            save_screenshot(page, "r19-basic-tr-1366.png", out_dir, brain_dir)
            print("TR_BASIC_HOME_PASS: html lang=tr + protected terms + Turkish copy verified", flush=True)

            # (e) /learn verification in TR
            route_ref[0] = "/learn"
            resp = page.goto(f"{base_url}/learn", wait_until="networkidle", timeout=30000)
            assert resp is not None and resp.status == 200
            page.get_by_test_id("learn-glossary").wait_for(state="visible", timeout=10000)
            page.get_by_test_id("learn-advanced-roadmap").wait_for(state="visible", timeout=10000)
            assert_zero_overflow(page, "/learn Basic TR (1366x900)")
            save_screenshot(page, "r19-learn-tr-1366.png", out_dir, brain_dir)

            # Verify glossary filter tabs work
            glossary = page.get_by_test_id("learn-glossary")
            all_cards = glossary.locator("ul li").count()
            assert all_cards == 8, f"Expected 8 glossary cards in All tab, got {all_cards}"
            glossary.get_by_role("button", name="Ödemeler").click()
            pay_cards = glossary.locator("ul li").count()
            assert pay_cards == 2, f"Expected 2 glossary cards in Ödemeler tab, got {pay_cards}"
            glossary.get_by_role("button", name="Tümü").click()
            assert glossary.locator("ul li").count() == 8

            # Verify 6 roadmap cards & clicking Open in Advanced switches mode and navigates
            roadmap = page.get_by_test_id("learn-advanced-roadmap")
            for deep in DEEP_ROUTES:
                roadmap.get_by_test_id(f"roadmap-card-{deep['id']}").wait_for(
                    state="visible", timeout=5000
                )
            route_ref[0] = "/treasury"
            roadmap.get_by_test_id("roadmap-card-treasury").get_by_role("button").click()
            page.wait_for_url(f"{base_url}/treasury", timeout=15000)
            page.wait_for_load_state("networkidle")
            assert page.get_by_test_id("mode-advanced").get_attribute("aria-pressed") == "true", (
                "Open in Advanced from /learn must set mode=advanced"
            )
            page.wait_for_timeout(120)
            treasury_title = page.evaluate("() => document.title")
            assert treasury_title == "Hazine Planı · Float402", (
                f"Expected localized title 'Hazine Planı · Float402' on /treasury in TR, got {treasury_title!r}"
            )
            print("LEARN_HUB_PASS: glossary tabs + 6 roadmap cards + Open in Advanced + TR title verified", flush=True)

            # Direct /treasury?lang=tr cold-load title check
            resp = page.goto(f"{base_url}/treasury?lang=tr", wait_until="networkidle", timeout=30000)
            assert resp is not None and resp.status == 200
            page.wait_for_timeout(120)
            direct_treasury_title = page.evaluate("() => document.title")
            assert direct_treasury_title == "Hazine Planı · Float402", (
                f"Expected 'Hazine Planı · Float402' on cold /treasury?lang=tr, got {direct_treasury_title!r}"
            )
            print("TITLE_TIMING_PASS: cold /treasury?lang=tr document.title='Hazine Planı · Float402'", flush=True)

            # (f) Reload persistence on / in TR + Advanced with ZERO hydration warnings
            route_ref[0] = "/"
            page.goto(f"{base_url}/", wait_until="networkidle", timeout=30000)
            page.get_by_test_id("workspace-matrix").wait_for(state="visible", timeout=10000)
            assert page.get_by_test_id("mode-advanced").get_attribute("aria-pressed") == "true"
            assert page.get_by_test_id("lang-tr").get_attribute("aria-pressed") == "true"
            assert_zero_overflow(page, "/ Advanced TR (1366x900)")
            save_screenshot(page, "r19-advanced-tr-1366.png", out_dir, brain_dir)
            save_screenshot(page, "r20-advanced-tr-full.png", out_dir, brain_dir, full_page=True)

            page.reload(wait_until="networkidle", timeout=30000)
            page.get_by_test_id("workspace-matrix").wait_for(state="visible", timeout=10000)
            assert page.get_by_test_id("mode-advanced").get_attribute("aria-pressed") == "true", (
                "Reload must persist Advanced mode"
            )
            assert page.get_by_test_id("lang-tr").get_attribute("aria-pressed") == "true", (
                "Reload must persist TR lang"
            )
            assert page.evaluate("() => document.documentElement.lang") == "tr"
            print("RELOAD_PERSISTENCE_PASS: TR + Advanced persisted with zero hydration warnings", flush=True)

            assert not errors, f"Unexpected errors during main flow: {errors}"
            ctx.close()

            # ------------------------------------------------------------------
            # (d) ALL 8 routes in TR (Basic & Advanced) AND EN across 1366x900, 1280x800, 375x812
            # ------------------------------------------------------------------
            matrix_configs = [
                ("tr", "basic", 1366, 900),
                ("tr", "advanced", 1366, 900),
                ("tr", "basic", 1280, 800),
                ("tr", "advanced", 1280, 800),
                ("tr", "basic", 375, 812),
                ("tr", "advanced", 375, 812),
                ("en", "basic", 1366, 900),
                ("en", "advanced", 1280, 800),
                ("en", "advanced", 375, 812),
            ]

            for lang, mode, width, height in matrix_configs:
                m_ctx = browser.new_context(viewport={"width": width, "height": height})
                m_page = m_ctx.new_page()
                m_route_ref = ["/"]
                m_errors: list[str] = []
                attach_error_collectors(
                    m_page, m_route_ref, m_errors, f"{lang}-{mode}-{width}x{height}"
                )

                for idx, route in enumerate(ROUTES):
                    m_route_ref[0] = route["href"]
                    # Set lang & mode via query params on first navigation, then verify persistence across routes
                    query = f"?lang={lang}&mode={mode}" if idx == 0 else ""
                    url = f"{base_url}{route['href']}{query}"
                    resp = m_page.goto(url, wait_until="networkidle", timeout=30000)
                    assert resp is not None and resp.status == 200, (
                        f"Expected 200 for {url}, got {resp}"
                    )

                    m_page.wait_for_function(
                        f"() => document.documentElement.lang === '{lang}'",
                        timeout=5000,
                    )
                    m_page.get_by_test_id("mission-shell").wait_for(state="visible", timeout=10000)
                    badge = m_page.get_by_test_id("shell-trust-badge")
                    badge.wait_for(state="visible", timeout=10000)
                    badge_text = " ".join(badge.inner_text().split())
                    expected_badge = route["trust_tr"] if lang == "tr" else route["trust_en"]
                    assert expected_badge in badge_text, (
                        f"Badge mismatch on {route['href']} ({lang}/{mode}/{width}x{height}): "
                        f"expected {expected_badge!r} in {badge_text!r}"
                    )

                    if mode == "basic" and route["deep"]:
                        m_page.get_by_test_id("basic-route-guide").wait_for(
                            state="visible", timeout=5000
                        )

                    m_page.wait_for_timeout(100)
                    dims = assert_zero_overflow(
                        m_page, f"{route['href']} ({lang} {mode} {width}x{height})"
                    )

                    if (
                        route["href"] == "/"
                        and lang == "tr"
                        and mode == "basic"
                        and width == 375
                    ):
                        save_screenshot(m_page, "r19-basic-tr-375.png", out_dir, brain_dir)

                    print(
                        f"MATRIX_PASS [{lang.upper()} {mode} {width}x{height}] {route['href']}: "
                        f"200 | dims={dims}",
                        flush=True,
                    )

                assert not m_errors, (
                    f"Errors in matrix [{lang}/{mode}/{width}x{height}]: {m_errors}"
                )
                m_ctx.close()

            # ------------------------------------------------------------------
            # (g) /panel CFO Receipt print isolation in BOTH Basic and Advanced modes
            # ------------------------------------------------------------------
            for p_mode in ("basic", "advanced"):
                p_ctx = browser.new_context(viewport={"width": 1366, "height": 900})
                p_page = p_ctx.new_page()
                p_route_ref = ["/panel"]
                p_errors: list[str] = []
                attach_error_collectors(p_page, p_route_ref, p_errors, f"print-{p_mode}")

                p_page.goto(
                    f"{base_url}/panel?lang=tr&mode={p_mode}",
                    wait_until="networkidle",
                    timeout=30000,
                )
                p_page.locator("#cfo-receipt").wait_for(state="visible", timeout=10000)
                p_page.emulate_media(media="print")
                res = p_page.evaluate(
                    """() => {
                        document.documentElement.setAttribute("data-print-scope", "cfo-receipt");
                        const shell = document.querySelector('[data-testid="mission-shell"]');
                        const receipt = document.querySelector('#cfo-receipt');
                        const shellDisplay = shell ? getComputedStyle(shell).display : "missing";
                        const receiptDisplay = receipt ? getComputedStyle(receipt).display : "missing";
                        document.documentElement.removeAttribute("data-print-scope");
                        return { shellDisplay, receiptDisplay };
                    }"""
                )
                p_page.emulate_media(media="screen")
                assert res["shellDisplay"] == "none", (
                    f"Expected mission-shell hidden on print in {p_mode} mode, got {res}"
                )
                assert res["receiptDisplay"] not in ("none", "missing"), (
                    f"Expected #cfo-receipt visible on print in {p_mode} mode, got {res}"
                )
                assert not p_errors, f"Print test errors ({p_mode}): {p_errors}"
                print(f"PRINT_ISOLATION_PASS [{p_mode}]: {res}", flush=True)
                p_ctx.close()

        finally:
            browser.close()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Float402 R19 Bilingual & Dual-Mode Playwright QA"
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path(tempfile.gettempdir()) / "float402-r19-qa",
        help="Directory to write viewport screenshots",
    )
    parser.add_argument(
        "--brain-dir",
        type=Path,
        default=None,
        help="Optional directory to copy screenshots into",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=0,
        help="Port for local next start on 127.0.0.1 (default: auto-picked free port)",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    out_dir: Path = args.out_dir
    brain_dir: Path | None = args.brain_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    if brain_dir is not None:
        brain_dir.mkdir(parents=True, exist_ok=True)

    port = args.port if args.port > 0 else pick_free_port()
    base_url = f"http://127.0.0.1:{port}"
    log_dir = Path(tempfile.mkdtemp(prefix="float402-r19-srv-"))
    log_path = log_dir / "next-start.log"
    proc: subprocess.Popen[bytes] | None = None

    print(f"OUT_DIR={out_dir}", flush=True)
    print(f"STARTING_SERVER={base_url}", flush=True)
    try:
        proc = start_local_server(port, log_path)
        wait_for_server(base_url, proc, log_path)
        run_qa(base_url, out_dir, brain_dir)
        print("QA_R19_ALL_PASS", flush=True)
    finally:
        stop_local_server(proc)
        shutil.rmtree(log_dir, ignore_errors=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"QA_R19_FAIL: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
