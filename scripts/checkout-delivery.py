"""Run from the repository root with Python Playwright and Chrome, ports 3415/4021 free."""
from pathlib import Path
import os, socket, subprocess, time, urllib.request
from playwright.sync_api import sync_playwright

REPO_ROOT = Path.cwd()
CHROME_PATH = os.environ.get("CHROME_PATH", r"C:\Program Files\Google\Chrome\Application\chrome.exe")
LOCAL_WEB_BASE = "http://localhost:3415"
CHECKOUT_BASE = "http://127.0.0.1:4021"
for port in (3415,4021):
 with socket.socket() as check:
  check.bind(("127.0.0.1", port))

def wait_http_ok(url):
 for attempt in range(40):
  try:
   with urllib.request.urlopen(url, timeout=2) as response:
    if response.status == 200: return
  except OSError: time.sleep(.25)
 raise RuntimeError(url)
web=subprocess.Popen(["node","node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","3415"],cwd=REPO_ROOT/"web",stdout=subprocess.DEVNULL)
api=subprocess.Popen(["node","checkout/server.mjs"],cwd=REPO_ROOT,stdout=subprocess.DEVNULL)
try:
 wait_http_ok(LOCAL_WEB_BASE)
 wait_http_ok(CHECKOUT_BASE+"/api/health")
 assert web.poll() is None and api.poll() is None
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=CHROME_PATH)
  p=b.new_page()
  p.set_default_timeout(4500)
  p.goto(LOCAL_WEB_BASE+'/checkout',wait_until='networkidle')
  def click(name):p.get_by_role('button',name=name).first.click()
  def state():return p.request.get(CHECKOUT_BASE+'/api/state').json()
  def wait(t):p.get_by_text(t,exact=True).first.wait_for()
  failed="PAID — ARTIFACT DELIVERY FAILED"
  delivered="PAID & ARTIFACT DELIVERED"
  url="**/artifact.svg"
  click("Request Chart Job")
  wait('HTTP 402 PAYMENT REQUIRED')
  invoice=state()['jobs'][0]['invoiceId']
  retry="Retry SVG Download"
  good='<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'
  for i,(label,status,mime,body) in enumerate([
   ('truncated',200,'image/svg+xml',good[:-8]),
   ('mime',200,'text/plain',good),
   ('root',200,'image/svg+xml','<html>'+good+'</html>'),
   ('server',500,'text/plain','error'),
   ('decode',200,'image/svg+xml',good)]):
   if label=='decode':p.evaluate("() => {window.oldDecode=Image.prototype.decode; Image.prototype.decode=async()=>{throw Error('decode failed')}}")
   p.route(url,lambda route:route.fulfill(status=status,content_type=mime,body=body),times=1)
   with p.expect_response(url):click("Authorize & Settle" if not i else retry)
   p.wait_for_timeout(220)
   print(label,'delivered?',p.get_by_text(delivered,exact=True).count(), 'failed?',p.get_by_text(failed,exact=True).count(),flush=True)
   wait(failed)
   assert p.get_by_role("button",name=retry).is_enabled()
   assert state()['state']['paidInvoices']==[invoice] and state()['state']['spentStroops']=='1200000'
   if label=='decode':p.evaluate("() => Image.prototype.decode=window.oldDecode")
  click(retry)
  wait(delivered)
  assert p.locator("figure img").evaluate('i=>i.naturalWidth>0')
  assert state()['state']['paidInvoices']==[invoice] and state()['state']['spentStroops']=='1200000'
  print("same invoice, 1200000, retry decoded",flush=True)
  assert '1 job' in p.locator('body').inner_text()
  p.evaluate("() => document.querySelector('figure img').dispatchEvent(new Event('error'))")
  wait(failed)
  click(retry)
  wait(delivered)
  # State lists only twenty recent jobs. The saved invoice must remain recoverable.
  for _ in range(20):
   assert p.request.post(CHECKOUT_BASE+"/api/jobs/chart",data={}).status==402
  p.route("**/api/jobs/job_*",lambda r:r.fulfill(status=503,json={}) if r.request.url.endswith("artifact.svg")==False else r.continue_())
  p.reload(wait_until="networkidle")
  wait(delivered)
  assert state()["state"]["paidInvoices"]==[invoice]
  assert "21 jobs" in p.locator("body").inner_text()
  p.unroute("**/api/jobs/job_*")
  print("older invoice outside recent history restored")
  p.add_init_script("let initial=Image.prototype.decode;Image.prototype.decode=function(){return new Promise(resolve=>window.finishOld=()=>resolve(initial.call(this)))}")
  p.reload(wait_until="domcontentloaded")
  p.wait_for_function("typeof window.finishOld==='function'")
  click("Request Chart Job")
  wait('HTTP 402 PAYMENT REQUIRED')
  p.evaluate("() => window.finishOld()")
  p.wait_for_timeout(350)
  assert '22 jobs' in p.locator('body').inner_text()
  assert not p.locator('figure img').count() and not p.get_by_text(delivered,exact=True).count()
  assert p.get_by_role('button',name='Authorize & Settle').is_enabled()
  assert p.evaluate('JSON.parse(sessionStorage.getItem("float402.checkout.recovery.v1")).job.invoiceId')==state()['jobs'][0]['invoiceId']
  click('Reset Ephemeral Session')
  p.wait_for_selector("text=Reset Session -> HTTP 200")
  assert '0 jobs' in p.locator('body').inner_text()
  print('img error, late decode, quote count and reset PASS')
  b.close()
finally:
 for proc in [web,api]:
  proc.terminate()
  proc.wait(timeout=10)
