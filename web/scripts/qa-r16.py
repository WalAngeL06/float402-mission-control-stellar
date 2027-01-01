"""End-to-end R16 Treasury QA script against local Next.js start server + local Ollama qwen3.5:9b."""

from pathlib import Path
from tempfile import mkdtemp
import json
import os
import shutil
import urllib.request
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = os.environ.get("QA_R16_URL", "http://127.0.0.1:3286/treasury")
REPORT_ENV = os.environ.get("QA_R16_REPORT", "").strip()
OUT_DIR = Path(os.environ.get("QA_R16_OUT", mkdtemp(prefix="float402-r16-")))
COPY_DIR = Path(os.environ["QA_R16_COPY"]) if os.environ.get("QA_R16_COPY") else None
OUT_DIR.mkdir(parents=True, exist_ok=True)
if COPY_DIR is not None:
    COPY_DIR.mkdir(parents=True, exist_ok=True)

FALLBACK_R15_REPORT = {
    "scope": "Stellar Testnet RPC check by transaction hash",
    "contract": "CCDEJYHJV5E7DXK2HJANNU4W4GFBAFMY4IBG5XAZS7WIY3JFLUH3TOBQ",
    "asset": "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    "check": {
        "checkedAt": "2026-12-31T13:38:00.235Z",
        "results": [
            {
                "hash": "04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36",
                "status": "verified",
                "payment": {
                    "id": "f32b1390386d086044d6a52b47f90232bb26e5d9da5754c8fbc8fecc4f603ebf",
                    "hash": "04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36",
                    "to": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
                    "amount": "0.12",
                    "ledger": 6494331,
                },
                "latestLedger": 6540121,
            },
            {
                "hash": "24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9",
                "status": "verified",
                "payment": {
                    "id": "2fe0e060095f23be7af4c9cbee41a0b251628a8c59b65f941c66997d39bc1ecb",
                    "hash": "24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9",
                    "to": "GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL",
                    "amount": "0.10",
                    "ledger": 6494332,
                },
                "latestLedger": 6540121,
            },
            {
                "hash": "31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619",
                "status": "verified",
                "payment": {
                    "id": "7cf97165767679ba9c6ac7b04b99562c7e5ddac1602d6972c85a27cce7a2cefc",
                    "hash": "31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619",
                    "to": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
                    "amount": "0.08",
                    "ledger": 6494334,
                },
                "latestLedger": 6540121,
            },
        ],
    },
    "partial": False,
    "sample": False,
    "rows": [
        {
            "ref": "INV-42",
            "to": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
            "amount": "0.12",
            "invoice": "f32b1390386d086044d6a52b47f90232bb26e5d9da5754c8fbc8fecc4f603ebf",
            "tx": "04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36",
            "status": "Matched",
            "evidence": [
                {
                    "id": "f32b1390386d086044d6a52b47f90232bb26e5d9da5754c8fbc8fecc4f603ebf",
                    "hash": "04794d86d99d4badfbbc5a43b8315309a285ef90b0edba595463de8eff25ae36",
                    "to": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
                    "amount": "0.12",
                    "ledger": 6494331,
                }
            ],
            "reviewed": True,
        },
        {
            "ref": "INV-43",
            "to": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
            "amount": "0.08",
            "invoice": "",
            "tx": "",
            "status": "Possible payment",
            "evidence": [
                {
                    "id": "7cf97165767679ba9c6ac7b04b99562c7e5ddac1602d6972c85a27cce7a2cefc",
                    "hash": "31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619",
                    "to": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
                    "amount": "0.08",
                    "ledger": 6494334,
                }
            ],
            "reviewed": False,
        },
    ],
    "unmatchedPayments": [
        {
            "id": "2fe0e060095f23be7af4c9cbee41a0b251628a8c59b65f941c66997d39bc1ecb",
            "hash": "24280e2f7a266229078a976932ff86dc08d20aef1da0be963be1ad34fa399fb9",
            "to": "GBNEQUZRWHNZP6JHFHDJC6PXJRGMHH3Y4RDVVHNCRJGZQEEQ4GL4YJCL",
            "amount": "0.10",
            "ledger": 6494332,
        },
        {
            "id": "7cf97165767679ba9c6ac7b04b99562c7e5ddac1602d6972c85a27cce7a2cefc",
            "hash": "31c1ca571774a3c3a368dd8068b2b8a81bf47a93e09098b8c428e4fb6d908619",
            "to": "GBA4UHJLTVVMXQZCRXFPBVIW4VXCQ6VFNESNZQCUKIQNS6UG4DHIBXE2",
            "amount": "0.08",
            "ledger": 6494334,
        },
    ],
}


def check_ollama_qwen() -> bool:
    try:
        with urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        models = [m.get("name", "") for m in data.get("models", [])]
        return any(name.startswith("qwen3.5:9b") for name in models)
    except Exception:
        return False


def main() -> None:
    has_qwen = check_ollama_qwen()
    print(f"OUT_DIR={OUT_DIR}", flush=True)
    print(f"OLLAMA_QWEN_LIVE={has_qwen}", flush=True)

    tampered_dir = Path(mkdtemp(prefix="float402-r16-bad-"))
    if REPORT_ENV:
        report_path = Path(REPORT_ENV)
        assert report_path.is_file(), f"Missing R15 report fixture: {report_path}"
        report_data = json.loads(report_path.read_text(encoding="utf-8"))
    else:
        report_path = tampered_dir / "r15-report.json"
        report_data = FALLBACK_R15_REPORT
        report_path.write_text(json.dumps(report_data), encoding="utf-8")

    tampered_path = tampered_dir / "tampered-report.json"
    tampered_data = {**report_data, "sample": True}
    tampered_path.write_text(json.dumps(tampered_data), encoding="utf-8")

    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge")
            page = browser.new_page(viewport={"width": 1366, "height": 900})
            page_errors: list[str] = []
            page.on("pageerror", lambda e: page_errors.append(str(e)))

            page.goto(URL, wait_until="networkidle")

            # 1. Baseline check (R11 parity)
            safe_val = page.get_by_test_id("safe-deployable-value")
            assert "1,995.00 USDC" in safe_val.inner_text(), safe_val.inner_text()
            page.get_by_test_id("treasury-tab-imports").click()
            brief = page.get_by_test_id("deterministic-brief")
            brief_text = brief.inner_text()
            assert "1,995" in brief_text or "1995" in brief_text, brief_text
            print("BASELINE_PASS", flush=True)

            # 2. Import R15-report.json: 0.12 settled excluded, 0.08 Day-0 reserved
            page.get_by_label("Payment review report").set_input_files(str(report_path))
            reconcile_box = page.get_by_test_id("reconcile-summary")
            reconcile_box.wait_for(timeout=5000)
            rec_text = reconcile_box.inner_text()
            assert "0.12 USDC" in rec_text and "Settled" in rec_text, rec_text
            assert "0.08 USDC" in rec_text and "Day-0 reserve" in rec_text, rec_text
            assert "INV-42" in rec_text and "INV-43" in rec_text, rec_text
            assert "Unmatched on-chain MissionVault payments" in rec_text, rec_text
            assert "1,994.92 USDC" in safe_val.inner_text(), safe_val.inner_text()
            print("R15_IMPORT_PASS: safeDeployable=1,994.92 USDC (0.12 excluded, 0.08 reserved)", flush=True)

            # 3. Add expected receivable & verify side-by-side comparison keeps conservative anchor
            page.get_by_test_id("treasury-tab-plan").click()
            page.locator("summary").filter(has_text="Expected receivables").click()
            page.get_by_role("button", name="Load sample receivable").click()
            zero_adj = page.get_by_test_id("zero-adjusted").inner_text()
            rec_adj = page.get_by_test_id("receivables-adjusted").inner_text()
            assert "1,994.92" in zero_adj, zero_adj
            assert "13,994.92" in rec_adj, rec_adj
            assert "1,994.92 USDC" in safe_val.inner_text(), safe_val.inner_text()
            print(f"RECEIVABLES_PASS: zero={zero_adj} vs receivables={rec_adj}", flush=True)

            # 4. Zero-setup AI Assistant test (Instant Engine / Gemini API default, zero red Ollama error)
            page.get_by_test_id("treasury-tab-imports").click()
            page.get_by_test_id("ai-ask-button").click()
            reply_loc = page.get_by_test_id("ai-reply")
            err_loc = page.get_by_test_id("ai-error")
            page.wait_for_function(
                """() => Boolean(
                    document.querySelector('[data-testid="ai-reply"]') ||
                    document.querySelector('[data-testid="ai-error"]')
                )""",
                timeout=15000,
            )
            if err_loc.count() > 0:
                raise AssertionError(f"Default AI returned error: {err_loc.inner_text()}")
            cited_text = page.get_by_test_id("ai-cited-numbers").inner_text()
            assert "Verified cited numbers" in cited_text, cited_text
            badge_text = page.get_by_test_id("ai-source-badge").inner_text()
            assert any(k in badge_text for k in ("Instant Engine", "Gemini API")), badge_text
            print(f"AI_DEFAULT_PASS: source={badge_text} {cited_text}", flush=True)

            if has_qwen:
                page.get_by_test_id("ai-settings-details").locator("summary").click()
                page.get_by_test_id("ai-ollama-toggle").check()
                page.get_by_test_id("ai-ask-button").click()
                page.wait_for_function(
                    """() => {
                        const b = document.querySelector('[data-testid="ai-source-badge"]');
                        return Boolean(b && b.textContent && b.textContent.includes('qwen3.5:9b'));
                    }""",
                    timeout=90000,
                )
                print("QWEN_LIVE_PASS", flush=True)

            # 5. Responsive layout checks & full-page screenshots (1366x900 & 375x812)
            for width, height, fname in (
                (1366, 900, "r16-1366.png"),
                (375, 812, "r16-375.png"),
            ):
                page.set_viewport_size({"width": width, "height": height})
                page.wait_for_timeout(200)
                dims = page.evaluate(
                    "() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth })"
                )
                assert dims["scrollWidth"] <= dims["clientWidth"], f"Horizontal overflow at {width}x{height}: {dims}"
                shot_path = OUT_DIR / fname
                page.screenshot(path=str(shot_path), full_page=True)
                if COPY_DIR is not None:
                    try:
                        shutil.copy2(shot_path, COPY_DIR / fname)
                    except OSError as copy_err:
                        print(f"COPY_WARN ({fname}): {copy_err}", flush=True)
                print(f"SCREENSHOT_PASS: {fname} {dims}", flush=True)

            # 6. Invalid / tampered JSON blocks results fail-closed
            page.set_viewport_size({"width": 1366, "height": 900})
            page.get_by_label("Payment review report").set_input_files(str(tampered_path))
            page.get_by_test_id("reconcile-error").wait_for(timeout=5000)
            page.get_by_test_id("results-paused").wait_for(timeout=5000)
            assert page.get_by_test_id("safe-hero").count() == 0
            print("FAIL_CLOSED_PASS", flush=True)

            # Clear invalid report and verify recovery
            page.get_by_role("button", name="Clear report").click()
            page.get_by_test_id("safe-hero").wait_for(timeout=5000)
            assert "1,995.00 USDC" in safe_val.inner_text(), safe_val.inner_text()
            print("RECOVERY_PASS", flush=True)

            assert not page_errors, f"Unexpected page errors: {page_errors}"
            print("QA_R16_ALL_PASS", flush=True)
            browser.close()
    finally:
        shutil.rmtree(tampered_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
