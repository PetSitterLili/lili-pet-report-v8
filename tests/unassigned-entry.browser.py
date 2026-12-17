"""Targeted browser regression for Route B (V8.0.28+).
Run: python -m pip install playwright pillow
     python -m playwright install chromium
     python tests/unassigned-entry.browser.py
Optional: CHROMIUM_EXECUTABLE=/path/to/chromium
Only a local temporary site and fictional records are used; all external requests are blocked.
The sealed visit uses synthetic JPEG fixtures, not a fresh rendering test.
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
  page.locator('#archive-period').select_option(p)
  expect(page.get_by_role('button',name='建立新趟次',exact=True).or_(page.locator('#archive-new-visit')).first).to_be_attached()
 def start():
  if page.locator('#archive-new-visit').count():
   if not page.locator('#archive-new-visit').evaluate('(e)=>e.open'): page.locator('#archive-new-visit summary').click()
  page.get_by_role('button',name='建立新趟次',exact=True).click()
 def unassigned():
  mode('edit');expect(page.locator('#archive-unassigned-hint')).to_be_visible()
  expect(page.locator('#archive-unassigned-entry')).to_have_count(0)
  expect(page.locator('#i-f')).to_be_visible()
  for anchor in ['food','water','toilet','health','interaction','environment','output']:
   expect(page.locator('#workflow-nav [data-anchor="'+anchor+'"]')).to_be_visible()
  expect(page.locator('#archive-complete')).to_be_disabled()
  no_bound()
 def leave():
  page.get_by_role('button',name='保存並切換家庭',exact=True).first.click()
  unassigned()
 def bound(f):page.wait_for_function('(f)=>liliEditor.context()?.familyId===f',arg=f)
 def no_bound():assert page.evaluate('liliEditor.context()') is None
 def photo():
  page.locator('input[data-id="p1"]').set_input_files({"name":"fiction.jpg","mimeType":"image/jpeg","buffer":jpeg})
  page.wait_for_function('async()=>Object.keys(await liliEditor.photos()).length===1')
  return page.evaluate('async()=> (await liliEditor.photos()).p1')
 def capture():return page.evaluate('liliEditor.capture()')
 page.goto(url,wait_until='domcontentloaded');ready();unassigned();count(0);passed('fresh empty workspace opens all care bookmarks and editor with no B activation or visit')
 data=page.evaluate("""async()=>{let M=await import('./archive-model.mjs'), S=liliArchive.store, day=M.localDate(), result={};for(let n of ['A','B','M']){let f=M.newFamily('虛構'+n,['毛寶'+n]);if(n==='M')f.areas=M.makeAreas(['一區','二區']);await S.saveFamily(f);let p=M.newPeriod(f.id,day,day,4);await S.savePeriod(p);result[n]={f:f.id,p:p.id,day};}return result;}""")
 page.reload(wait_until='domcontentloaded'); ready();A,B,M=(data[n] for n in ['A','B','M'])
 unassigned();page.locator('#workflow-nav [data-anchor=food]').click();count(0);passed('direct food bookmark works before selecting any household or creating a visit')
 p1=photo();page.reload(wait_until='domcontentloaded');ready();mode('edit');assert page.evaluate('async()=> (await liliEditor.photos()).p1')==p1;no_bound();count(0);passed('photo-only unassigned B draft survives reload')
 page.locator('#i-f').fill('B-飲食測試');page.locator('#i-w').fill('B-補水測試')
 pick(B['f'],B['p']);expect(page.locator('#archive-adopt')).to_be_visible();expect(page.locator('#archive-adopt')).not_to_be_checked()
 start();expect(page.locator('#archive-toast')).to_contain_text('請先確認');no_bound();count(0);value('#i-f','B-飲食測試');passed('unchecked adoption refuses new visit and retains unassigned draft')
 page.locator('#archive-adopt').check();decisions.append(False);start()
 expect(page.locator('#archive-adopt')).to_be_enabled();no_bound();count(0);value('#i-f','B-飲食測試');assert page.evaluate('async()=> (await liliEditor.photos()).p1')==p1;passed('cancel adoption preserves text and photo with no accidental visit')
 start();bound(B['f']);expect(page.locator('#archive-unassigned-hint')).to_have_count(0);value('#i-f','B-飲食測試');value('#i-w','B-補水測試');count(1);assert page.evaluate('async()=> (await liliEditor.photos()).p1')==p1;bid=page.evaluate('liliEditor.context().id');passed('confirmed adoption saves actual B draft with identity text and photo')
 leave();no_bound();expect(page.locator('#i-f')).to_have_value('');assert page.evaluate('async()=>Object.keys(await liliEditor.photos()).length')==0;passed('switch family clears only workspace and immediately exposes all care sections')
 pick(A['f'],A['p']);expect(page.locator('#archive-adopt')).to_be_hidden();start();bound(A['f']);count(2);value('#i-f','');page.locator('#i-f').fill('A-獨立草稿');aid=page.evaluate('liliEditor.context().id');leave();passed('A normal path creates separate empty visit and saves independently')
 # Match the reported UX: a remembered family but no selected period on entry.
 page.locator('#archive-family').select_option(A['f']);expect(page.locator('#archive-period')).to_be_visible()
 page.reload(wait_until='domcontentloaded');ready();unassigned();expect(page.locator('#archive-period')).to_be_visible();value('#archive-period','');count(2)
 passed('remembered selected family without period still shows all care sections immediately')
 pick(A['f'],A['p']);# period has unfinished A; new panel collapsed
 page.locator('#archive-new-visit summary').click();page.locator('#archive-visit-label').select_option('自訂');page.locator('#archive-custom-label').fill('先選時段後記錄')
 expect(page.locator('#archive-adopt')).to_be_hidden()
 page.locator('#workflow-nav [data-anchor=food]').click();page.locator('#i-f').fill('B2-尚未歸戶')
 expect(page.locator('#archive-adopt')).to_be_visible();expect(page.locator('#archive-adopt')).not_to_be_checked()
 value('#archive-custom-label','先選時段後記錄');count(2);passed('first care edit after selecting family/period/custom label immediately reveals adoption without resetting label')
 page.locator('[data-resume-visit="'+aid+'"] button').click();expect(page.locator('#archive-toast')).to_contain_text('尚未歸屬');no_bound();count(2);value('#i-f','B2-尚未歸戶');passed('cannot overwrite existing A draft with unassigned B draft')
 pick(M['f'],M['p']);expect(page.locator('#archive-multi-area')).to_be_checked();start();expect(page.locator('#archive-toast')).to_contain_text('先使用單區模式歸檔');count(2);no_bound();value('#i-f','B2-尚未歸戶');passed('multi-area protection still blocks unassigned draft from being copied into areas')
 pick(B['f'],B['p']);
 page.locator('#archive-new-visit summary').click();page.locator('#archive-visit-label').select_option('自訂');page.locator('#archive-custom-label').fill('B2測試');page.locator('#archive-adopt').check();start();bound(B['f']);value('#i-f','B2-尚未歸戶');count(3);leave()
 pick(A['f'],A['p']);page.locator('[data-resume-visit="'+aid+'"] button').click();bound(A['f']);value('#i-f','A-獨立草稿');assert page.evaluate('async()=>Object.keys(await liliEditor.photos()).length')==0
 records=page.evaluate('async(id)=>{let v=await liliArchive.store.get("visits",id);return {f:v.familyId,text:v.draft.fields["i-f"],photo:v.photos.p1};}',bid)
 assert records=={'f':B['f'],'text':'B-飲食測試','photo':p1};passed('A/B interleaving preserves both original B photo and A text')
 leave()
 # Seed a synthetic sealed completed visit using the genuine store model + valid JPEG fixture.
 # This tests the sealed/leave states without re-running the already-verified image generator.
 sealed=page.evaluate("""async({f,p,day,jpg})=>{let M=await import('./archive-model.mjs'), S=liliArchive.store, family=await S.get('families',f), period=await S.get('periods',p), v=M.newVisit(f,p,day,'封存測試'),d=liliEditor.capture();d.fields['i-h']=family.name;d.fields['i-pets']='毛寶A';d.fields['i-f']='原封存文字';d.archiveContext=M.visitContext(v);let blob=new Blob([Uint8Array.from(atob(jpg),c=>c.charCodeAt(0))],{type:'image/jpeg'});let row=await S.saveVisit(M.buildSnapshot({visit:v,family,period,draft:d,reports:{1:blob,2:blob,3:blob},complete:true}));liliEditor.freeze(true);await liliEditor.replace(row.draft,row.photos,row.reports);return row.id;}""",dict(f=A['f'],p=A['p'],day=A['day'],jpg=base64.b64encode(jpeg).decode()))
 page.reload(wait_until='domcontentloaded');ready();page.wait_for_function('liliEditor.context() && document.body.dataset.workspaceMode==="sealed"')
 expect(page.locator('#archive-unassigned-hint')).to_have_count(0);expect(page.locator('#i-f')).to_be_hidden();expect(page.locator('#workflow-nav [data-anchor=food]')).to_be_hidden();expect(page.locator('#archive-complete')).to_be_disabled();passed('completed fixture stays sealed and cannot launch B inside completed visit')
 leave();assert page.evaluate('async()=>Object.keys(await liliEditor.photos()).length')==0
 page.locator('#i-f').fill('封存後新B');snap=page.evaluate("""async id=>{let v=await liliArchive.store.get('visits',id);return {text:v.draft.fields['i-f'],status:v.status,files:await Promise.all([1,2,3].map(async n=>Array.from(new Uint8Array(await v.reports[n].arrayBuffer()))))}}""",sealed)
 assert snap['text']=='原封存文字' and snap['status']=='completed' and all(bytes(x)==jpeg for x in snap['files']);passed('after leaving completed fixture B starts blank and archived JPEG bytes are untouched')
 assert not errors,errors
 print('TOTAL',len(checks),'passed; no page errors',flush=True)
 browser.close()

server.shutdown()
server.server_close()
