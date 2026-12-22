"""Targeted browser regression for bound-only care and legacy data recovery (V8.0.30+).
Run: python -m pip install playwright pillow
     python -m playwright install chromium
     python tests/unassigned-entry.browser.py
Optional: CHROMIUM_EXECUTABLE=/path/to/chromium
Only a local temporary site and fictional records are used; all external requests are blocked.
The legacy draft uses a fictional JPEG fixture.
"""
import os
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright,expect
from PIL import Image
import io,base64,json
class QuietHandler(SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(QuietHandler,directory=str(Path(__file__).resolve().parents[1])))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
image=io.BytesIO();Image.new('RGB',(48,32),(165,115,215)).save(image,'JPEG');jpeg=image.getvalue()
checks=[]
def passed(x):
 checks.append(x); print("PASS",x,flush=True)
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
 ctx=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block')
 ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(url) else route.abort())
 page=ctx.new_page();errors=[];page.on('pageerror', lambda e:errors.append(str(e)))
 page.set_default_timeout(9000)
 decisions=[]
 def dialog(d):
  print('DIALOG',d.message[:100],flush=True)
  if decisions: (d.accept if decisions.pop(0) else d.dismiss)()
  else: d.accept()
 page.on('dialog',dialog)
 def ready():
  page.wait_for_function('window.liliArchive?.store && !!document.querySelector("#archive-panel #archive-search")')
  expect(page.locator('#archive-family').or_(page.get_by_text('換家庭',exact=True)).first).to_be_attached()
 def mode(m):
  expect(page.locator('body')).to_have_attribute('data-workspace-mode',m)
 def count(n):
  page.wait_for_function('(n)=>liliArchive.store.list("visits").then(v=>v.length===n)',arg=n)
 def value(selector,val):expect(page.locator(selector)).to_have_value(val)
 def pick(f,p):
  if not page.locator('#archive-family').is_visible():
   page.get_by_role('button',name='換家庭',exact=True).click()
  page.locator('#archive-family').select_option(f)
  expect(page.locator('#archive-period')).to_be_visible()
  page.wait_for_function('!liliEditor.busy()');page.locator('#archive-period').select_option(p)
  page.wait_for_function('!liliEditor.busy()');expect(page.get_by_role('button',name='建立新趟次',exact=True).or_(page.locator('#archive-new-visit')).first).to_be_attached()
 def start():
  if page.locator('#archive-new-visit').count():
   if not page.locator('#archive-new-visit').evaluate('(e)=>e.open'): page.locator('#archive-new-visit summary').click()
  page.get_by_role('button',name='建立新趟次',exact=True).click()
 def unassigned():
  mode('setup');expect(page.locator('#archive-unassigned-hint')).to_be_visible()
  expect(page.locator('#i-f')).to_be_hidden()
  for anchor in ['food','water','toilet','health','interaction','environment','output']:
   expect(page.locator('#workflow-nav [data-anchor="'+anchor+'"]')).to_be_hidden()
  expect(page.locator('#archive-complete')).to_be_hidden()
  expect(page.locator('#archive-next')).to_be_hidden()
  no_bound()
 def leave():
  page.get_by_role('button',name='保存並切換家庭',exact=True).first.click()
  unassigned();page.wait_for_function('!liliEditor.busy()')
 def bound(f):
  page.wait_for_function('(f)=>liliEditor.context()?.familyId===f && !liliEditor.busy()',arg=f)
  mode('edit')
 def no_bound():assert page.evaluate('liliEditor.context()') is None
 def capture():return page.evaluate('liliEditor.capture()')
 page.goto(url,wait_until='domcontentloaded');ready();unassigned();count(0);passed('fresh workspace is browse-only, no care editor, output, or fake visit')
 data=page.evaluate("""async()=>{let M=await import('./archive-model.mjs'), S=liliArchive.store, day=M.localDate(), result={};for(let n of ['A','B','M']){let f=M.newFamily('虛構'+n,['毛寶'+n]);if(n==='M')f.areas=M.makeAreas(['一區','二區']);await S.saveFamily(f);let p=M.newPeriod(f.id,day,day,4);await S.savePeriod(p);result[n]={f:f.id,p:p.id,day};}return result;}""")
 page.reload(wait_until='domcontentloaded'); ready();A,B,M=(data[n] for n in ['A','B','M'])
 unassigned();initial=capture();pick(A['f'],A['p']);unassigned();expect(page.locator('#archive-adopt')).to_be_hidden()
 pick(B['f'],B['p']);unassigned();count(0);assert capture()==initial;passed('browse households and periods without editing or binding working data')
 start();bound(B['f']);count(1);value('#i-f','');leave();count(1);passed('empty real visit may safely save and leave, no forced completion')
 pick(A['f'],A['p']);start();bound(A['f']);page.locator('#i-f').fill('獨立草稿甲');value('#i-f','獨立草稿甲');aid=page.evaluate('liliEditor.context().id');leave()
 # Seed genuine legacy structure as persisted by earlier versions; do not expose a new unbound route.
 pic='data:image/jpeg;base64,'+base64.b64encode(jpeg).decode()
 page.evaluate("""async pic=>{let d=liliEditor.capture();d.fields['i-h']='虛構B';d.fields['i-pets']='毛寶B';d.fields['i-f']='舊版飲食';d.fields['i-w']='舊版補水';d.fields['i-report-name']='舊版抬頭';liliEditor.freeze(true);await liliEditor.replace(d,{p1:pic},{});liliEditor.freeze(false);}""",pic)
 page.reload(wait_until='domcontentloaded');ready();unassigned();expect(page.locator('#archive-legacy-recovery')).to_be_visible();old=capture();assert page.evaluate('async()=> (await liliEditor.photos()).p1')==pic
 page.locator('#archive-legacy-recovery summary').first.click();expect(page.locator('#archive-legacy-recovery')).to_contain_text('舊版飲食');passed('old unbound draft can be reviewed without reopening the removed editor')
 pick(A['f'],A['p']);page.locator('[data-resume-visit="'+aid+'"] button').click();expect(page.locator('#archive-toast')).to_contain_text('舊版未歸戶暫存');no_bound();assert capture()==old
 pick(M['f'],M['p']);start();expect(page.locator('#archive-toast')).to_contain_text('先使用單區模式歸檔');count(2);assert capture()==old;passed('legacy data cannot overwrite an active draft or leak into multiple areas')
 pick(B['f'],B['p']);page.locator('#archive-new-visit summary').click()
 page.locator('#archive-visit-label').select_option('自訂');page.locator('#archive-custom-label').fill('復原舊版')
 expect(page.locator('#archive-adopt')).to_be_visible();expect(page.locator('#archive-adopt')).not_to_be_checked()
 start();expect(page.locator('#archive-toast')).to_contain_text('請先確認');no_bound();count(2);assert capture()==old
 page.locator('#archive-adopt').check();decisions.append(False);start();page.wait_for_function('!liliEditor.busy()');no_bound();count(2);assert capture()==old;assert page.evaluate('async()=> (await liliEditor.photos()).p1')==pic
 passed('unchecked and cancelled recovery leave original text and photo untouched')
 start();bound(B['f']);value('#i-f','舊版飲食');value('#i-w','舊版補水');value('#i-report-name','舊版抬頭');count(3);assert page.evaluate('async()=> (await liliEditor.photos()).p1')==pic;bid=page.evaluate('liliEditor.context().id')
 leave();pick(A['f'],A['p']);page.locator('[data-resume-visit="'+aid+'"] button').click();bound(A['f']);value('#i-f','獨立草稿甲');assert page.evaluate('async()=>Object.keys(await liliEditor.photos()).length')==0
 assert page.evaluate('async id=>(await liliArchive.store.get("visits",id)).photos.p1',bid)==pic
 passed('confirmed recovery preserves source title, text, photos and separate active visit')
 leave();unassigned()
 # An old identity-only draft is not treated as a care session.
 page.evaluate("""async()=>{let d=liliEditor.capture();d.fields['i-h']='虛構A';d.fields['i-pets']='毛寶A';liliEditor.freeze(true);await liliEditor.replace(d,{},{});liliEditor.freeze(false);}""")
 page.reload(wait_until='domcontentloaded');ready();unassigned();expect(page.locator('#archive-legacy-recovery')).to_have_count(0);pick(M['f'],M['p']);start();bound(M['f']);assert page.evaluate('!!liliEditor.context().outingId');count(5)
 passed('obsolete browsing identity alone does not block a new multi-area visit')
 assert not errors,errors
 print('TOTAL',len(checks),'passed; no page errors',flush=True)
 browser.close()
server.shutdown()
server.server_close()
