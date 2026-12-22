"""V8.0.31 mobile period removal/restore and excretion navigation regression.
Only isolated fictional data and JPEG fixtures; no real Drive or external requests.
"""
import os,io,base64,hashlib
from pathlib import Path
from threading import Thread
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright,expect
from PIL import Image
class QuietHandler(SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(QuietHandler,directory=str(Path(__file__).resolve().parents[1])))
Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
buf=io.BytesIO();Image.new('RGB',(60,40),'#9272bd').save(buf,'JPEG');jpg=buf.getvalue()
checks=[]
def passed(x):checks.append(x);print('PASS',x,flush=True)
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-dev-shm-usage'])
 ctx=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block',accept_downloads=True)
 ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
 page=ctx.new_page();page.set_default_timeout(10000)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)));choices=[]
 page.on('dialog',lambda d:(d.accept() if not choices or choices.pop(0) else d.dismiss()))
 L=page.locator
 def ready():page.wait_for_function('window.liliArchive?.store && !!document.querySelector("#archive-search") && !liliEditor.busy()')
 def location(t):
  expect(L('#archive-location')).to_contain_text(t);page.wait_for_function('!liliEditor.busy()')
 def family(id):
  if not L('#archive-family').is_visible():page.get_by_role('button',name='換家庭',exact=True).click()
  page.wait_for_function('!liliEditor.busy()');L('#archive-family').select_option(id);location('家庭總覽')
 def period(id):
  L('#archive-period').select_option(id);location('週期總覽');expect(L('#archive-period-management')).to_be_attached()
 def back():page.get_by_role('button',name='返回家庭總覽',exact=True).click();location('家庭總覽')
 def reveal(selector):
  if not L(selector).evaluate('(e)=>e.open'):L(selector+' > summary').click()
 def remove():page.get_by_role('button',name='移除誤建週期',exact=True).click()
 def restore(id):
  reveal('#archive-removed-periods')
  L('[data-removed-period="'+id+'"]').get_by_role('button',name='恢復此週期').click();location('週期總覽')
 page.goto(url,wait_until='domcontentloaded');ready()
 ids=page.evaluate("""async(jpg)=>{const M=await import('./archive-model.mjs'),S=liliArchive.store,f=M.newFamily('虛構驗收家庭',['姆姆','豆豆']),other=M.newFamily('隔離對照戶',['對照毛寶']);await S.saveFamily(f);await S.saveFamily(other);
 const a=M.newPeriod(f.id,'2026-12-01','2026-12-01',1),b=M.newPeriod(f.id,'2026-12-01','2026-12-01',2),c=M.newPeriod(f.id,'2026-12-02','2026-12-02',1),d=M.newPeriod(f.id,'2026-12-03','2026-12-03',1),e=M.newPeriod(other.id,'2026-12-01','2026-12-01',1);for(const p of [a,b,c,d,e])await S.savePeriod(p);
 const v=M.newVisit(f.id,c.id,c.start,'早'),draft=liliEditor.capture();draft.fields['i-h']=f.name;draft.fields['i-pets']='姆姆、豆豆';draft.fields['i-p']='單區排泄原文';draft.fields['i-report-name']='單區日誌';draft.archiveContext=M.visitContext(v);const blob=new Blob([Uint8Array.from(atob(jpg),c=>c.charCodeAt(0))],{type:'image/jpeg'});const archived=await S.saveVisit(M.buildSnapshot({visit:v,family:f,period:c,draft,photos:{p1:'data:image/jpeg;base64,'+jpg},reports:{1:blob,2:blob,3:blob},complete:true}));return {f:f.id,other:other.id,a:a.id,b:b.id,c:c.id,d:d.id,e:e.id,archived:archived.id};}""",base64.b64encode(jpg).decode())
 page.reload(wait_until='domcontentloaded');ready();family(ids['f']);period(ids['a']);expect(L('#archive-period-management')).to_be_visible();choices.append(False);remove();page.wait_for_function('!liliEditor.busy()');assert not page.evaluate('async id=>(await liliArchive.store.get("periods",id)).removedAt',ids['a']);passed('cancel empty past period removal preserves original')
 remove();location('家庭總覽');expect(L('#archive-period option[value="'+ids['a']+'"]')).to_have_count(0);expect(L('#archive-period option[value="'+ids['b']+'"]')).to_have_count(1)
 page.reload(wait_until='domcontentloaded');ready();family(ids['f']);expect(L('#archive-period option[value="'+ids['a']+'"]')).to_have_count(0);restore(ids['a'])
 assert page.evaluate('async id=>{const p=await liliArchive.store.get("periods",id);return p.revision===1&&!p.removedAt&&p.expectedVisits===1}',ids['a']);passed('old empty period removal survives reload; identical date neighbor unaffected and restored ID/revision unchanged')
 back();period(ids['d']);page.get_by_role('button',name='建立新趟次').click();location('趟次工作區');expect(L('#archive-period-management')).to_have_count(0);L('#i-f').fill('誤建趟次文字');L('input[data-id=p1]').set_input_files({'name':'fiction.jpg','mimeType':'image/jpeg','buffer':jpg});page.wait_for_function('async()=>!!(await liliEditor.photos()).p1');vid=page.evaluate('liliEditor.context().id');pic=page.evaluate('async()=> (await liliEditor.photos()).p1');page.get_by_role('button',name='保存並切換家庭',exact=True).first.click();location('家庭選擇');family(ids['f']);period(ids['d']);reveal('#archive-period-management');expect(L('#archive-period-management')).to_contain_text('請先確認並移除誤建趟次');expect(page.get_by_role('button',name='移除誤建週期')).to_have_count(0)
 row=L('#archive-period-incomplete [data-outing-key="'+vid+'"]');row.get_by_role('button',name='移除誤建紀錄').click();expect(row).to_have_count(0);page.wait_for_function('!liliEditor.busy()');remove();location('家庭總覽');restore(ids['d']);expect(L('#archive-removed-list')).to_be_attached();expect(row).to_have_count(0);reveal('#archive-removed-list');L('#archive-removed-list').get_by_role('button',name='恢復這一趟').click();expect(row).to_be_visible()
 assert page.evaluate('async id=>{const v=await liliArchive.store.get("visits",id);return [v.draft.fields["i-f"],v.photos.p1]}',vid)==['誤建趟次文字',pic];passed('draft blocks period removal; explicitly removed draft remains intact and separately recoverable')
 back();period(ids['c']);reveal('#archive-period-management');expect(L('#archive-period-management')).to_contain_text('含已完成照護紀錄');expect(page.get_by_role('button',name='移除誤建週期')).to_have_count(0)
 assert page.evaluate('async id=>{const S=liliArchive.store,p=await S.get("periods",id);try{await S.setPeriodRemoved(p,true);return false}catch(e){return e.message.includes("已完成")}}',ids['c']);passed('completed period protected by UI and storage transaction')
 back();reveal('#archive-excretion-history');expect(L('#archive-excretion-history > summary')).to_have_text('排泄觀察歷程');expect(L('#archive-excretion-history [data-excretion-area]')).to_have_count(0);card=L('[data-excretion-visit="'+ids['archived']+'"]');expect(card).to_be_visible();expect(card).to_contain_text('單區排泄原文');card.get_by_role('button',name='查閱原始高清圖').click();viewer=card.locator('[data-history-viewer]');expect(viewer).to_contain_text('單區日誌');viewer.locator('summary').first.click()
 with page.expect_download() as dl:viewer.get_by_role('link',name='下載高清圖').first.click()
 assert hashlib.sha256(Path(dl.value.path()).read_bytes()).digest()==hashlib.sha256(jpg).digest();assert page.evaluate('liliEditor.context()') is None;passed('single area history opens directly with exact original report, no context binding')
 # Same family becomes multi-area; past general record remains in its own group.
 multi=page.evaluate("""async(jpg)=>{const M=await import('./archive-model.mjs'),S=liliArchive.store,f=(await S.list('families')).find(f=>f.name==='虛構驗收家庭'),updated=M.editFamily(f,{});updated.areas=M.makeAreas(['甲區','乙區']);await S.saveFamily(updated);const p=M.newPeriod(f.id,'2026-12-04','2026-12-04');await S.savePeriod(p);const rows=M.newOuting(f.id,p.id,p.start,'晚',updated.areas);const d=v=>{const d=liliEditor.capture();d.fields['i-h']=f.name;d.fields['i-pets']='姆姆、豆豆';d.archiveContext=M.visitContext(v);return d};const saved=await S.saveOuting(rows.map(v=>M.buildSnapshot({visit:v,family:updated,period:p,draft:d(v)})));const blob=new Blob([Uint8Array.from(atob(jpg),c=>c.charCodeAt(0))],{type:'image/jpeg'});for(const v of saved){const draft=d(v);draft.fields['i-p']=v.areaName+'排泄原文';await S.saveVisit(M.buildSnapshot({visit:v,family:updated,period:p,draft,reports:{1:blob,2:blob,3:blob},complete:true}));}return saved.map(v=>({id:v.id,area:v.areaId,name:v.areaName}));}""",base64.b64encode(jpg).decode())
 page.reload(wait_until='domcontentloaded');ready();family(ids['f']);reveal('#archive-excretion-history');expect(L('#archive-excretion-history [data-excretion-area]')).to_have_count(3)
 for v in multi:
  group='[data-excretion-area="'+v['area']+'"]';reveal(group);expect(L(group+' [data-excretion-visit="'+v['id']+'"]')).to_contain_text(v['name']+'排泄原文')
  expect(L(group+' [data-excretion-visit]')).to_have_count(1)
 reveal('[data-excretion-area="single-area"]');expect(L('[data-excretion-area="single-area"] [data-excretion-visit="'+ids['archived']+'"]')).to_contain_text('單區排泄原文');passed('same family old single-area and named regions stay separate; no mixing')
 family(ids['other']);assert L('#archive-period option[value="'+ids['e']+'"]').count()==1;expect(L('#archive-removed-periods')).to_have_count(0);passed('other family unaffected')
 assert not errors,errors
 print('TOTAL',len(checks),'passed; no page errors',flush=True);browser.close()
server.shutdown()
