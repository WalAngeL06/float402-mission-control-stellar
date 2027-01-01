import json,sys
from pathlib import Path
import pymupdf as fitz
from playwright.sync_api import sync_playwright
# Run while the local Next server listens on 127.0.0.1:3284.
# Use a new folder for each run. Test documents contain public Testnet data only.
from tempfile import mkdtemp
root=Path(__file__).resolve().parents[1]
out=base=Path(mkdtemp(prefix="float402-r14-"))
print("Test artifacts",out)
ev=json.loads((root/'src/data/verified-rpc-snapshot.json').read_text())
pay=next(t for t in ev['historicalTransfers'] if t['action']=='pay')
to=pay['to']
run=json.loads((root/'src/data/testnet-run.json').read_text())
ids=[t["invoiceId"] for t in run["confirmedTxs"] if t["action"]=="pay" and t["txHash"]==pay["txHash"]]
data=f'Invoice: INV-42\nVendor: {to}\nAmount due: 0.12 USDC'
def doc(text):
    pdf=fitz.open()
    page=pdf.new_page(width=690,height=335)
    page.insert_text((28,45),"Float402   /   TESTNET SAMPLE",fontsize=14,color=(0.1,0.3,0.4))
    for i,l in enumerate(text.splitlines()): page.insert_text((28,100+48*i),l,fontsize=14,fontname='cour')
    return pdf
pdf=doc(data)
pdf.save(out/'R14-sample.pdf')
pix=pdf[0].get_pixmap(matrix=fitz.Matrix(3,3))
pix.save(out/'R14-sample.png')
pix.save(base/'sample.jpg')
scan=fitz.open()
page=scan.new_page(width=690,height=335)
page.insert_image(page.rect,pixmap=pix)
scan.save(base/'scan.pdf')
page.insert_text((18,18),'Statement copy with a long digital header for a scanned invoice | Customer review only',fontsize=9)
scan.save(base/'mixed.pdf')
pdf.save(base/'locked.pdf',encryption=fitz.PDF_ENCRYPT_AES_256,owner_pw='sample',user_pw='sample')
doc(data.replace("Amount due", "Subtotal: 0.10 USDC\nAmount due")).save(out/'R14-AI.pdf')
csv=f'Reference,Vendor address,USDC amount,Mission invoice ID,Transaction hash\nINV-42,{to},0.12,{ids[0]},{pay["txHash"]}\nINV-43,{to},0.08,,'
(out/'R14-sample.csv').write_text(csv,encoding='utf-8')
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel="msedge")
    p=browser.new_page(viewport={"width":1366,"height":980})
    errors=[]
    p.on("pageerror",lambda err:errors.append(str(err)))
    p.on("console",lambda m:print(m.text[:220],flush=True) if m.type=='error' else None)
    p.on("request",lambda req:errors.append("Unexpected remote request") if not req.url.startswith(('http://127.0.0.1:','blob:','data:')) else None)
    p.goto('http://127.0.0.1:3284/reconcile',timeout=60000)
    p.wait_for_timeout(700)
    def load(path):
        p.locator('input[type=file]').set_input_files(path)
        p.wait_for_timeout(150)
        p.wait_for_function("!document.querySelector('input[type=file]').disabled && (document.querySelector('fieldset') || document.querySelector('main [role=alert]'))",timeout=90000)
        assert p.locator("main h2").first.inner_text()==path.name,p.locator("main [role=alert]").all_inner_texts()
        if not p.locator('fieldset').count():
            raise Exception(p.locator('main [role=alert]').first.inner_text())
        values=p.locator('fieldset input').evaluate_all('(xs)=>xs.map(x=>x.value)')
        print(str(path).split('\\')[-1],values[:3],flush=True)
        return values
    a=load(out/'R14-sample.csv')
    assert a[:3]==['INV-42',to,'0.12']
    p.get_by_text('Next',exact=True).first.click()
    p.get_by_text('Previous',exact=True).first.click()
    button=p.get_by_text('Replace all rows',exact=True)
    assert button.is_disabled()
    p.get_by_text('USDC only.',exact=False).first.click()
    button.click()
    assert p.locator('#entries').input_value()==csv.split('\n',1)[1]
    assert p.locator("article").get_by_text('Matched',exact=True).count()==1
    assert load(out/'R14-sample.pdf')[:3]==a[:3]
    if 'ai' in sys.argv:
        load(out/'R14-AI.pdf')
        p.get_by_text('Re-extract with local AI').click()
        p.wait_for_function("!document.querySelector('fieldset').disabled",timeout=130000)
        print('AI',p.locator('main [role=status],main [role=alert]').all_inner_texts(),flush=True)
        print(p.locator('fieldset input').evaluate_all('(xs)=>xs.map(x=>x.value)'),flush=True)
        p.screenshot(path=out/'R14-ai-screen.png',full_page=True)
        assert p.get_by_text('Local AI draft ready.',exact=False).count()
        assert p.locator('fieldset input').nth(2).input_value()=='0.12'
    if 'ocr' in sys.argv:
        for fn in [out/'R14-sample.png',base/'sample.jpg',base/'scan.pdf',base/'mixed.pdf']:
            row=load(fn)
            assert row[0]=='INV-42' and row[2]=='0.12'
            assert row[1] in ['',to]
            if not row[1]:
                assert button.is_disabled()
                p.locator('fieldset input').nth(1).fill(to)
            p.get_by_text('USDC only.',exact=False).first.click()
            button.click()
            assert p.locator('#entries').input_value()=='INV-42,'+to+',0.12,,'
    load(out/'R14-sample.csv')
    for width in [1366,375]:
        p.set_viewport_size(dict(width=width,height=980))
        p.wait_for_timeout(250)
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        p.screenshot(path=out/f'r14-{width}.png',full_page=True)
    p.locator('input[type=file]').set_input_files(dict(name='bad.pdf',mimeType='application/pdf',buffer=b'not a PDF'))
    p.locator('main [role=alert]').first.wait_for(timeout=4000)
    assert p.locator('fieldset').count()==1
    assert button.is_disabled()
    p.locator('input[type=file]').set_input_files(base/'locked.pdf')
    p.get_by_text("encryption",exact=False).first.wait_for(timeout=12000)
    assert p.locator('fieldset input').first.input_value()=='INV-42'
    if 'ocr' in sys.argv:
        p.route('**/ocr/eng.traineddata.gz',lambda route:route.abort())
        p.locator('input[type=file]').set_input_files(out/'R14-sample.png')
        p.get_by_text("Text recognition unavailable.",exact=False).first.wait_for(timeout=38000)
        assert p.locator('input[type=file]').is_enabled()
        assert p.locator('fieldset input').first.input_value()=='INV-42'
    assert not errors,errors
    print('PASS',flush=True)
    browser.close()


