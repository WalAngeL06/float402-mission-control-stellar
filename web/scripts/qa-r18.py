"""Cross-route Playwright E2E QA script for Float402 R18 (Unified Mission Control Panel).

Verifies all 7 routes (/, /panel, /reconcile, /treasury, /sandbox, /checkout, /rescue)
against a local `next start` server on 127.0.0.1 at desktop (1366x900) and mobile (375x812).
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
        "label": "Overview",
        "trust_mode": "Testnet Proof + Hub",
        "is_simulation": False,
    },
    {
        "id": "panel",
        "href": "/panel",
        "label": "Mission Control",
        "trust_mode": "Live Testnet Read-Only",
        "is_simulation": False,
    },
    {
        "id": "reconcile",
        "href": "/reconcile",
        "label": "Payment Review",
        "trust_mode": "Live RPC + Local AI",
        "is_simulation": False,
    },
    {
        "id": "treasury",
        "href": "/treasury",
        "label": "Treasury & DeFi",
        "trust_mode": "Local Plan + Live Pool RPC",
        "is_simulation": False,
    },
    {
        "id": "sandbox",
        "href": "/sandbox",
        "label": "Policy Sandbox",
        "trust_mode": "Local Simulation",
        "is_simulation": True,
    },
    {
        "id": "checkout",
        "href": "/checkout",
        "label": "Agent Checkout",
        "trust_mode": "Local Simulation (402)",
        "is_simulation": True,
    },
    {
        "id": "rescue",
        "href": "/rescue",
        "label": "Mission Rescue",
        "trust_mode": "Local Simulation",
        "is_simulation": True,
    },
]

WORKSPACE_HREFS = [r["href"] for r in ROUTES if r["href"] != "/"]
ALL_HREFS = [r["href"] for r in ROUTES]

SCREENSHOT_PLAN = {
    ("/", 1366): "r18-home-1366.png",
    ("/", 375): "r18-home-375.png",
    ("/treasury", 1366): "r18-treasury-1366.png",
    ("/reconcile", 375): "r18-reconcile-375.png",
    ("/panel", 1366): "r18-panel-1366.png",
}


def pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def wait_for_server(base_url: str, proc: subprocess.Popen[bytes], log_path: Path, timeout_s: float = 35.0) -> None:
    deadline = time.monotonic() + timeout_s
    last_err = ""
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            tail = log_path.read_text(encoding="utf-8", errors="replace")[-2000:] if log_path.exists() else ""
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
    tail = log_path.read_text(encoding="utf-8", errors="replace")[-2000:] if log_path.exists() else ""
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


def is_expected_console_error(msg: ConsoleMessage, current_route: str) -> bool:
    """Allow only expected network abort or offline loopback checkout (127.0.0.1:4021) probes."""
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


def save_screenshot(page: Page, filename: str, out_dir: Path, brain_dir: Path | None) -> None:
    shot_path = out_dir / filename
    page.screenshot(path=str(shot_path), full_page=False)
    if brain_dir is not None:
        shutil.copy2(shot_path, brain_dir / filename)
    print(f"SCREENSHOT_SAVED: {filename}", flush=True)


def run_qa(base_url: str, out_dir: Path, brain_dir: Path | None) -> None:
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(channel="msedge")
        except Exception:
            browser = pw.chromium.launch()

        try:
            # 1. Desktop (1366x900) and Mobile (375x812) verification across ALL 7 routes
            for viewport_name, width, height in (
                ("desktop", 1366, 900),
                ("mobile", 375, 812),
            ):
                page = browser.new_page(viewport={"width": width, "height": height})
                current_route = "/"
                page_errors: list[str] = []
                console_errors: list[str] = []

                def on_pageerror(err: Exception) -> None:
                    page_errors.append(f"[{viewport_name} {current_route}] {err}")

                def on_console(msg: ConsoleMessage) -> None:
                    if msg.type != "error":
                        return
                    if is_expected_console_error(msg, current_route):
                        return
                    console_errors.append(f"[{viewport_name} {current_route}] {msg.text}")

                page.on("pageerror", on_pageerror)
                page.on("console", on_console)

                for route in ROUTES:
                    current_route = route["href"]
                    resp = page.goto(f"{base_url}{current_route}", wait_until="networkidle", timeout=30000)
                    assert resp is not None, f"No HTTP response for {current_route}"
                    assert resp.status == 200, f"Expected HTTP 200 for {current_route}, got {resp.status}"

                    shell = page.get_by_test_id("mission-shell")
                    shell.wait_for(state="visible", timeout=10000)

                    badge = page.get_by_test_id("shell-trust-badge")
                    badge.wait_for(state="visible", timeout=10000)
                    badge_text = " ".join(badge.inner_text().split())
                    expected_mode = str(route["trust_mode"])
                    assert expected_mode in badge_text, (
                        f"Route {current_route} ({viewport_name}) trust badge mismatch: "
                        f"expected {expected_mode!r} in {badge_text!r}"
                    )
                    if route["is_simulation"]:
                        assert "Simulation" in badge_text, (
                            f"Simulated route {current_route} trust badge must explicitly contain 'Simulation': {badge_text!r}"
                        )

                    page.wait_for_timeout(150)
                    dims = assert_zero_overflow(page, f"{current_route} ({viewport_name} {width}x{height})")

                    shot_name = SCREENSHOT_PLAN.get((current_route, width))
                    if shot_name:
                        save_screenshot(page, shot_name, out_dir, brain_dir)

                    print(
                        f"ROUTE_PASS [{viewport_name} {width}x{height}] {current_route}: "
                        f"HTTP 200 | badge={badge_text!r} | dims={dims}",
                        flush=True,
                    )

                assert not page_errors, f"Uncaught page errors ({viewport_name}): {page_errors}"
                assert not console_errors, f"Unexpected console errors ({viewport_name}): {console_errors}"
                page.close()

            # 2. Cross-route navigation test starting from / (switch to Advanced mode first for R19 dual-mode home)
            nav_page = browser.new_page(viewport={"width": 1366, "height": 900})
            nav_errors: list[str] = []
            nav_page.on("pageerror", lambda err: nav_errors.append(str(err)))

            nav_page.goto(f"{base_url}/", wait_until="networkidle", timeout=30000)
            adv_btn = nav_page.get_by_test_id("mode-advanced")
            if adv_btn.count() > 0:
                adv_btn.click()
            matrix = nav_page.get_by_test_id("workspace-matrix")
            matrix.wait_for(state="visible", timeout=10000)
            for href in WORKSPACE_HREFS:
                link_count = matrix.locator(f'a[href="{href}"]').count()
                assert link_count >= 1, f"Missing workspace-matrix link for {href}"

            for route in ROUTES:
                if route["href"] == "/":
                    continue
                target_href = str(route["href"])
                shell_nav_link = nav_page.locator(
                    f'[data-testid="mission-shell"] nav a[href="{target_href}"]'
                ).first
                shell_nav_link.wait_for(state="visible", timeout=10000)
                shell_nav_link.click()
                nav_page.wait_for_url(f"{base_url}{target_href}", timeout=15000)
                nav_page.wait_for_load_state("networkidle")
                badge_text = " ".join(nav_page.get_by_test_id("shell-trust-badge").inner_text().split())
                assert str(route["trust_mode"]) in badge_text, (
                    f"After shell navigation to {target_href}, expected badge {route['trust_mode']!r}, got {badge_text!r}"
                )

            assert not nav_errors, f"Cross-route nav page errors: {nav_errors}"
            print("CROSS_ROUTE_NAV_PASS: workspace-matrix + all 6 shell links verified", flush=True)
            nav_page.close()

            # 3. Mobile drawer test (375x812 on /reconcile)
            mob_page = browser.new_page(viewport={"width": 375, "height": 812})
            mob_errors: list[str] = []
            mob_page.on("pageerror", lambda err: mob_errors.append(str(err)))
            mob_page.goto(f"{base_url}/reconcile", wait_until="networkidle", timeout=30000)

            toggle = mob_page.get_by_test_id("shell-menu-toggle")
            toggle.wait_for(state="visible", timeout=10000)
            assert toggle.get_attribute("aria-expanded") == "false", "Drawer should start collapsed"

            toggle.click()
            assert toggle.get_attribute("aria-expanded") == "true", "Drawer toggle should set aria-expanded=true"
            drawer = mob_page.locator("#mission-mobile-drawer")
            drawer.wait_for(state="visible", timeout=5000)
            for href in ALL_HREFS:
                assert drawer.locator(f'a[href="{href}"]').count() >= 1, (
                    f"Mobile drawer missing route link for {href}"
                )
            assert_zero_overflow(mob_page, "/reconcile mobile drawer open (375x812)")

            mob_page.keyboard.press("Escape")
            mob_page.wait_for_function(
                """() => {
                    const btn = document.querySelector('[data-testid="shell-menu-toggle"]');
                    return Boolean(btn && btn.getAttribute("aria-expanded") === "false");
                }""",
                timeout=5000,
            )
            assert toggle.get_attribute("aria-expanded") == "false", "Escape must collapse mobile drawer"
            assert not mob_errors, f"Mobile drawer page errors: {mob_errors}"
            print("MOBILE_DRAWER_PASS: toggle open + 7 routes + Escape close verified", flush=True)
            mob_page.close()

            # 4. /panel CFO Receipt print-isolation test
            print_page = browser.new_page(viewport={"width": 1366, "height": 900})
            print_errors: list[str] = []
            print_page.on("pageerror", lambda err: print_errors.append(str(err)))
            print_page.goto(f"{base_url}/panel", wait_until="networkidle", timeout=30000)
            print_page.locator("#cfo-receipt").wait_for(state="visible", timeout=10000)

            print_page.emulate_media(media="print")
            print_result = print_page.evaluate(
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
            print_page.emulate_media(media="screen")
            assert print_result["shellDisplay"] == "none", (
                f"Expected mission-shell display === 'none' during CFO receipt print, got {print_result}"
            )
            assert print_result["receiptDisplay"] not in ("none", "missing"), (
                f"Expected #cfo-receipt to stay visible during CFO receipt print, got {print_result}"
            )
            assert not print_errors, f"Print-isolation page errors: {print_errors}"
            print(f"PRINT_ISOLATION_PASS: {print_result}", flush=True)
            print_page.close()

        finally:
            browser.close()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Float402 R18 Cross-Route Playwright QA")
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path(tempfile.gettempdir()) / "float402-r18-qa",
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
    log_dir = Path(tempfile.mkdtemp(prefix="float402-r18-srv-"))
    log_path = log_dir / "next-start.log"
    proc: subprocess.Popen[bytes] | None = None

    print(f"OUT_DIR={out_dir}", flush=True)
    print(f"STARTING_SERVER={base_url}", flush=True)
    try:
        proc = start_local_server(port, log_path)
        wait_for_server(base_url, proc, log_path)
        run_qa(base_url, out_dir, brain_dir)
        print("QA_R18_ALL_PASS", flush=True)
    finally:
        stop_local_server(proc)
        shutil.rmtree(log_dir, ignore_errors=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"QA_R18_FAIL: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
