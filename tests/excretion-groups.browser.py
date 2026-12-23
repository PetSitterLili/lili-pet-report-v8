"""V8.0.32 dynamic excretion groups and original report protection.
Isolated local browser, fictional photos and JPEG fixtures; external requests blocked.
"""
import os,io,base64,hashlib
from pathlib import Path
from threading import Thread
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright,expect
from PIL import Image
class QuietHandler(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(QuietHandler,directory=str(Path(__file__).resolve().parents[1])))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
buf=io.BytesIO();Image.new('RGB',(60,40),'#9272bd').save(buf,'JPEG');jpg=buf.getvalue()
checks=[]
def passed(x):checks.append(x);print('PASS',x,flush=True)
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-dev-shm-usage'])
 ctx=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block',accept_downloads=True)
 def route(r):
  if r.request.url.startswith(url):r.continue_()
  elif os.getenv('HTML2CANVAS_LOCAL') and r.request.url=='https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js':r.fulfill(path=os.environ['HTML2CANVAS_LOCAL'],content_type='application/javascript')
  else:r.abort()
 ctx.route('**/*',route)
 page=ctx.new_page();page.set_default_timeout(10000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));choices=[]
 page.on('dialog',lambda d:(d.accept() if not choices or choices.pop(0) else d.dismiss()))
 L=page.locator
 def ready():page.wait_for_function('window.liliArchive?.store && !!document.querySelector("#archive-search") && !liliEditor.busy()')
 def loc(t):expect(L('#archive-location')).to_contain_text(t);page.wait_for_function('!liliEditor.busy()')
 def family(id):
  if not L('#archive-family').is_visible():page.get_by_role('button',name='換家庭',exact=True).click()
  page.wait_for_function('!liliEditor.busy()');L('#archive-family').select_option(id);loc('家庭總覽')
 def period(id):L('#archive-period').select_option(id);loc('週期總覽')
 def start():page.get_by_role('button',name='建立新趟次').click();loc('趟次工作區')
 def leave():page.get_by_role('button',name='保存並切換家庭',exact=True).first.click();loc('家庭選擇')
 def add_stool():L('#add-poop').click()
 def add_urine():L('#add-urine').click()
 def s(i):return L('.poop-group').nth(i)
 def u(i):return L('.urine-row').nth(i)
 def stool(i,count,tag=None):
  s(i).locator('.poop-n').fill(count)
  if tag:s(i).get_by_text(tag,exact=True).click()
 def urine(i,count,size=None):
  u(i).locator('.urine-n').fill(count)
  if size:u(i).get_by_text(size,exact=True).click()
 def report_text():return page.evaluate("document.getElementById('stg-p-options').textContent")
 def reveal(selector):
  if not L(selector).evaluate('(e)=>e.open'):L(selector+' > summary').click()
 page.goto(url,wait_until='domcontentloaded');ready()
 ids=page.evaluate("""async()=>{const M=await import('./archive-model.mjs'),S=liliArchive.store,f=M.newFamily('虛構排泄家庭',['姆姆','豆豆']);await S.saveFamily(f);const p=M.newPeriod(f.id,'2026-12-01','2026-12-01',1),q=M.newPeriod(f.id,'2026-12-02','2026-12-02',1);await S.savePeriod(p);await S.savePeriod(q);return {f:f.id,p:p.id,q:q.id};}""")
 page.reload(wait_until='domcontentloaded');ready();family(ids['f']);period(ids['p']);start()
 expect(L('.poop-group')).to_have_count(0);expect(L('.urine-row')).to_have_count(0);assert report_text()=='';passed('new visit starts with zero excretion groups, blanks do not imply zero')
 add_stool();stool(0,'1','水分適中');s(0).get_by_text('色澤均勻',exact=True).click();s(0).get_by_text('份量充足',exact=True).click();s(0).get_by_text('成形良好',exact=True).click()
 add_urine();urine(0,'2','中小型');expect(s(0).locator('.poop-number')).to_have_text('便便');expect(u(0).locator('.urine-number')).to_have_text('尿塊')
 assert report_text()=='本次清理便便 1 份；水分適中、色澤均勻、份量充足、成形良好。本次清理尿塊 2 塊；大小：中小型。',report_text()
 assert '第 1 組' not in report_text();passed('one group uses quantity once, no serial number in report or editor')
 if os.getenv('HTML2CANVAS_LOCAL'):
  L('#gen-2').click();page.wait_for_function('liliEditor.reports()[2] instanceof Blob',timeout=30000)
  with page.expect_download() as dl:L('#dl-2').click()
  out=Path(dl.value.path());img=Image.open(out);assert img.format=='JPEG' and img.width>1000 and img.height>1000
  if os.getenv('QA_RENDER_PATH'):Path(os.environ['QA_RENDER_PATH']).write_bytes(out.read_bytes())
  passed('real chapter 2 JPEG generated and downloaded with simplified report text')

 add_stool();add_urine();assert '第 1 組' not in report_text();expect(s(0).locator('.poop-number')).to_contain_text('第 1 組')
 stool(1,'3','偏乾');urine(1,'4','大型');add_urine();urine(2,'少量','小型')
 assert '第 2 組便便：3 份' in report_text() and '第 3 組尿塊：少量' in report_text(),report_text()
 choices.append(False);u(1).get_by_role('button',name='移除',exact=True).click();expect(L('.urine-row')).to_have_count(3)
 u(1).get_by_role('button',name='移除',exact=True).click();expect(L('.urine-row')).to_have_count(2);expect(u(1).locator('.urine-n')).to_have_value('少量');assert '第 2 組尿塊：少量' in report_text() and '4 塊' not in report_text()
 s(1).get_by_role('button',name='移除',exact=True).click();expect(s(0).locator('.poop-number')).to_have_text('便便');assert '第 1 組便便' not in report_text()
 passed('unbounded add/removal, confirmation and contiguous visible numbers with unrelated groups intact')
 # Explicit zero vs missing, then restore original content.
 s(0).get_by_role('button',name='移除',exact=True).click();expect(L('.poop-group')).to_have_count(0)
 add_stool();stool(0,'0');assert '本次未觀察到便便。' in report_text()
 s(0).locator('.poop-n').fill('');assert '便便' not in report_text()
 stool(0,'1','偏乾');add_stool() # unused row may be omitted next time
 add_urine();urine(2,'','中型');assert '第 3 組尿塊：數量未記錄；大小：中型' in report_text()
 page.set_viewport_size({'width':320,'height':600});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
 vid=page.evaluate('liliEditor.context().id');before=report_text()
 leave();family(ids['f']);period(ids['p']);L('[data-resume-visit="'+vid+'"] button').click();loc('趟次工作區');assert report_text()==before,(report_text(),before);expect(L('.poop-group')).to_have_count(1);expect(L('.urine-row')).to_have_count(3)
 page.reload(wait_until='domcontentloaded');ready();loc('趟次工作區');assert report_text()==before
 passed('zero/missing stay distinct; arbitrary groups and sizes survive save, resume and reload; 320px layout fits')
 # Seal a synthetic report snapshot (only the image bytes are fixtures); verify new history content.
 sealed=page.evaluate("""async jpg=>{const M=await import('./archive-model.mjs'),S=liliArchive.store,ctx=liliEditor.context(),v=await S.get('visits',ctx.id),f=await S.get('families',ctx.familyId),p=await S.get('periods',ctx.periodId),d=liliEditor.capture(),blob=new Blob([Uint8Array.from(atob(jpg),c=>c.charCodeAt(0))],{type:'image/jpeg'});const saved=await S.saveVisit(M.buildSnapshot({visit:v,family:f,period:p,draft:d,reports:{1:blob,2:blob,3:blob},complete:true}));liliEditor.freeze(true);await liliEditor.replace(saved.draft,saved.photos,saved.reports);return saved.id;}""",base64.b64encode(jpg).decode())
 page.reload(wait_until='domcontentloaded');ready();expect(L('body')).to_have_attribute('data-workspace-mode','sealed');leave()
 family(ids['f']);reveal('#archive-excretion-history');card=L('[data-excretion-visit="'+sealed+'"]');expect(card).to_contain_text('偏乾');expect(card).to_contain_text('第 3 組・數量未記錄');expect(card).not_to_contain_text('第 1 組・1 份');card.get_by_role('button',name='查閱原始高清圖').click();viewer=card.locator('[data-history-viewer]');viewer.locator('summary').first.click()
 with page.expect_download() as dl:viewer.get_by_role('link',name='下載高清圖').first.click()
 assert hashlib.sha256(Path(dl.value.path()).read_bytes()).digest()==hashlib.sha256(jpg).digest();assert page.evaluate('liliEditor.context()') is None;passed('history numbers only multiple actual groups; original JPEG remains exact')
 # Old fixed blank first group with a meaningful second urine group restores only the used row.
 back=page.get_by_role('button',name='換家庭',exact=True);back.click();loc('家庭選擇');family(ids['f']);period(ids['q']);start()
 old=page.evaluate("""async()=>{const M=await import('./archive-model.mjs'),S=liliArchive.store,c=liliEditor.context(),v=await S.get('visits',c.id),f=await S.get('families',c.familyId),p=await S.get('periods',c.periodId),d=liliEditor.capture();d.fields['urine-count-1']='';d.fields['urine-count-2']='5';d.choices.push(['urine-size-2','中大型']);d.stoolGroups=[{count:'',valid:false,location:'',note:'',tags:{}}];const saved=await S.saveVisit(M.buildSnapshot({visit:v,family:f,period:p,draft:d,complete:false}));liliEditor.freeze(true);await liliEditor.replace(saved.draft,saved.photos,saved.reports);return saved.id;}""")
 page.reload(wait_until='domcontentloaded');ready();loc('趟次工作區');expect(L('.poop-group')).to_have_count(0);expect(L('.urine-row')).to_have_count(1);expect(u(0).locator('.urine-n')).to_have_value('5');expect(u(0).locator('.urine-number')).to_have_text('尿塊');assert '5 塊；大小：中大型' in report_text()
 passed('legacy fixed second-only urine group restored without empty first row')
 # Group IDs and selections must also stay local to one area on a shared visit.
 leave()
 multi=page.evaluate("""async id=>{const M=await import('./archive-model.mjs'),S=liliArchive.store,f=await S.get('families',id),next=M.editFamily(f,{});next.areas=M.makeAreas(['東區','南區']);await S.saveFamily(next);const p=M.newPeriod(id,'2026-12-03','2026-12-03');await S.savePeriod(p);return p.id;}""",ids['f'])
 page.reload(wait_until='domcontentloaded');ready();family(ids['f']);period(multi);page.get_by_role('button',name='建立新趟次').click();loc('東區')
 add_stool();stool(0,'2','偏乾');add_urine();urine(0,'2','中型');add_urine();urine(1,'1','小型');add_urine();urine(2,'7','大型')
 east=report_text();L('#area-workspace button').filter(has_text='南區').click();loc('南區');expect(L('.poop-group')).to_have_count(0);expect(L('.urine-row')).to_have_count(0);add_urine();urine(0,'1','中小型');south=report_text()
 L('#area-workspace button').filter(has_text='東區').click();loc('東區');assert report_text()==east;expect(L('.urine-row')).to_have_count(3)
 L('#area-workspace button').filter(has_text='南區').click();loc('南區');assert report_text()==south;expect(L('.urine-row')).to_have_count(1)
 passed('area A/B/A preserves distinct dynamic groups and correct numbering')
 assert not errors,errors
 print('TOTAL',len(checks),'passed; no page errors',flush=True);browser.close()
server.shutdown()
