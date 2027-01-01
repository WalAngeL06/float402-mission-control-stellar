"""Run against npm run start -- -H 127.0.0.1 -p 3285. Only public Testnet evidence."""
from pathlib import Path
from tempfile import mkdtemp
import json
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
out=Path(mkdtemp(prefix="float402-r15-"))
print(out, flush=True)
records=json.loads((root/"src/data/testnet-run.json").read_text())["confirmedTxs"]
hashes={r["txHash"] for r in records if r["action"]=="pay"}
fund=next(r["txHash"] for r in records if r["action"]=="fund")
url="http://127.0.0.1:3285/reconcile"
endpoint="**/api/mission/payments"
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel="msedge")
    page=browser.new_page(viewport={"width":1366,"height":1000})
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(url,wait_until="networkidle")
    live=page.get_by_label("Live Testnet verification")
    auto=page.get_by_label("Auto-refresh every 30s")
    verified=page.get_by_text("3 of 3 payments verified",exact=False)
    approved=page.get_by_label("Reviewed against source")
    download=page.get_by_text("Export JSON")
    with page.expect_response(endpoint,timeout=25000) as response:
        live.check()
    raw=response.value
    assert raw.status==200 and raw.headers["cache-control"]=="no-store"
    payload=raw.request.post_data_json
    assert list(payload)==["hashes"] and set(payload["hashes"])==hashes
    result=raw.json()
    print("RPC",[(r["status"],r.get("latestLedger")) for r in result["results"]],flush=True)
    assert all(r["status"]=="verified" for r in result["results"])
    verified.wait_for(timeout=5000)
    approved.check()
    with page.expect_download() as event:
        download.click()
    report=json.loads(event.value.path().read_text())
    assert report["check"]==result and report["partial"] is False
    assert [r["status"] for r in report["rows"]]==["Matched","Possible payment","Amount differs"]
    assert report["rows"][0]["reviewed"]
    with page.expect_response(endpoint,timeout=25000):
        auto.check()
    verified.wait_for()
    assert approved.is_checked()
    for width in (1366,375):
        page.set_viewport_size({"width":width,"height":1000})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        page.screenshot(path=out/f"R15-{width}.png",full_page=True)
    with page.expect_response(endpoint,timeout=43000) as poll:
        pass
    assert poll.value.json()["checkedAt"]!=result["checkedAt"]
    verified.wait_for()
    print("auto-refresh PASS",flush=True)
    entries=page.locator("#entries")
    first=entries.input_value().splitlines()[0].split(",")
    entries.fill(",".join(first[:4]+[fund]))
    assert not live.is_checked()
    live.check()
    page.get_by_text("Invalid payment evidence",exact=True).wait_for(timeout=22000)
    assert not approved.count()
    page.get_by_text("Load sample").click()
    page.route(endpoint,lambda route:route.abort())
    live.check()
    page.get_by_text("Testnet check failed.",exact=False).wait_for(timeout=6000)
    assert download.is_disabled() and not approved.count()
    page.unroute(endpoint)
    page.route(endpoint,lambda route: route.fulfill(json={**result,"checkedAt":"2000-01-01T00:00:00.000Z"}))
    page.get_by_role("button",name="Refresh",exact=True).click()
    page.get_by_text("outside the 60-second window",exact=False).wait_for(timeout=6000)
    assert download.is_disabled()
    live.uncheck()
    assert approved.count()==1 and not approved.is_checked()
    assert not errors,errors
    print("PASS",flush=True)
    browser.close()
