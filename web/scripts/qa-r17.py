"""End-to-end R17 Controlled DeFi Guardrails & Live Testnet Pool Inspector QA script."""

from pathlib import Path
from tempfile import mkdtemp
import os
import re
import shutil
from playwright.sync_api import sync_playwright

URL = os.environ.get("QA_R17_URL", "http://127.0.0.1:3287/treasury")
OUT_DIR = Path(os.environ.get("QA_R17_OUT", mkdtemp(prefix="float402-r17-")))
COPY_DIR = Path(os.environ["QA_R17_COPY"]) if os.environ.get("QA_R17_COPY") else None
OUT_DIR.mkdir(parents=True, exist_ok=True)
if COPY_DIR is not None:
    COPY_DIR.mkdir(parents=True, exist_ok=True)


def parse_ledger_int(text: str) -> int:
    digits = re.sub(r"[^0-9]", "", text)
    assert digits, f"Could not parse ledger integer from: {text!r}"
    return int(digits)


def main() -> None:
    print(f"OUT_DIR={OUT_DIR}", flush=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge")
        page = browser.new_page(viewport={"width": 1366, "height": 900})
        page_errors: list[str] = []
        page.on("pageerror", lambda e: page_errors.append(str(e)))

        page.goto(URL, wait_until="networkidle")

        page.get_by_test_id("treasury-tab-defi").click()
        panel = page.get_by_test_id("defi-guard-panel")
        panel.wait_for(timeout=10000)
        pre_badge = page.get_by_test_id("defi-verdict-badge").inner_text()
        assert "Awaiting Live Pool Inspection" in pre_badge, pre_badge
        readonly_text = page.get_by_test_id("defi-readonly-notice").inner_text()
        assert "Zero private keys, zero signing, zero fund movement" in readonly_text, readonly_text

        # 1. Inspect Blend v2 Testnet (live Soroban Testnet RPC)
        page.get_by_test_id("defi-target-select").select_option("blend-testnet-v2")
        page.get_by_test_id("defi-inspect-btn").click()
        page.get_by_test_id("defi-telemetry").wait_for(timeout=25000)

        ledger_text = page.get_by_test_id("defi-latest-ledger").inner_text()
        ledger_num = parse_ledger_int(ledger_text)
        assert ledger_num > 6_500_000, f"Expected live Testnet ledger > 6,500,000, got {ledger_num}"

        util_text = page.get_by_test_id("defi-utilization").inner_text()
        liq_text = page.get_by_test_id("defi-liquidity").inner_text()
        badge_text = page.get_by_test_id("defi-verdict-badge").inner_text()
        assert "BLOCKED" in badge_text and "0.0000000" in badge_text, badge_text

        checklist_text = page.get_by_test_id("defi-checklist").inner_text()
        assert "ASSET_MISMATCH" in checklist_text, checklist_text
        assert "UTILIZATION_CIRCUIT_BREAKER" in checklist_text, checklist_text

        sim_box = page.get_by_test_id("defi-unsigned-sim")
        sim_box.wait_for(timeout=5000)
        sim_status = page.get_by_test_id("defi-sim-status").inner_text()
        sim_txhash = page.get_by_test_id("defi-sim-txhash").inner_text()
        assert "Rejected during simulation" in sim_status, sim_status
        assert "None (unsigned simulation)" in sim_txhash, sim_txhash
        assert not re.search(r"\b[0-9a-fA-F]{64}\b", sim_txhash), f"Unexpected hash in txhash: {sim_txhash}"

        print(
            f"BLEND_LIVE_PASS: ledger={ledger_num} util={util_text} liquidity={liq_text}",
            flush=True,
        )

        # 2. Switch to DeFindex Testnet Discovery and inspect live
        page.get_by_test_id("defi-target-select").select_option("defindex-testnet")
        page.get_by_test_id("defi-inspect-btn").click()
        page.get_by_test_id("defi-telemetry").wait_for(timeout=25000)

        defindex_badge = page.get_by_test_id("defi-verdict-badge").inner_text()
        assert "BLOCKED" in defindex_badge and "0.0000000" in defindex_badge, defindex_badge
        probe_err = page.get_by_test_id("defi-probe-error").inner_text()
        assert (
            "MissingValue" in probe_err
            or "rejected during simulation" in probe_err.lower()
            or "failed" in probe_err.lower()
        ), probe_err
        print(f"DEFINDEX_LIVE_PASS: {probe_err}", flush=True)

        # 3. Switch back to Blend v2 Testnet, inspect, test Emergency Halt & invalid policy fail-closed
        page.get_by_test_id("defi-target-select").select_option("blend-testnet-v2")
        page.get_by_test_id("defi-inspect-btn").click()
        page.get_by_test_id("defi-telemetry").wait_for(timeout=25000)

        # Toggle Emergency Halt ON -> assert EMERGENCY_HALT shown -> toggle OFF
        halt_box = page.get_by_test_id("policy-emergency-halt")
        halt_box.check()
        assert "EMERGENCY_HALT" in page.get_by_test_id("defi-checklist").inner_text()
        halt_box.uncheck()
        print("EMERGENCY_HALT_PASS", flush=True)

        # Invalid max utilization "999" -> fail-closed policy alert -> reset to "85"
        max_util_input = page.get_by_test_id("policy-max-util")
        max_util_input.fill("999")
        policy_err = page.get_by_test_id("defi-policy-error")
        policy_err.wait_for(timeout=5000)
        assert "BLOCKED" in page.get_by_test_id("defi-verdict-badge").inner_text()
        assert "0.0000000" in page.get_by_test_id("defi-verdict-badge").inner_text()

        max_util_input.fill("85")
        page.wait_for_function(
            "() => !document.querySelector('[data-testid=\"defi-policy-error\"]')",
            timeout=5000,
        )
        assert "UTILIZATION_CIRCUIT_BREAKER" in page.get_by_test_id("defi-checklist").inner_text()
        print("INVALID_POLICY_FAIL_CLOSED_PASS", flush=True)

        # 4. Responsive overflow checks & full-page screenshots at 1366x900 and 375x812
        for width, height, fname in (
            (1366, 900, "r17-1366.png"),
            (375, 812, "r17-375.png"),
        ):
            page.set_viewport_size({"width": width, "height": height})
            page.wait_for_timeout(250)
            dims = page.evaluate(
                "() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth })"
            )
            assert dims["scrollWidth"] <= dims["clientWidth"], (
                f"Horizontal overflow at {width}x{height}: {dims}"
            )
            shot_path = OUT_DIR / fname
            page.screenshot(path=str(shot_path), full_page=True)
            if COPY_DIR is not None:
                shutil.copy2(shot_path, COPY_DIR / fname)
            print(f"SCREENSHOT_PASS: {fname} {dims}", flush=True)

        assert not page_errors, f"Unexpected page errors: {page_errors}"
        print("QA_R17_ALL_PASS", flush=True)
        browser.close()


if __name__ == "__main__":
    main()
