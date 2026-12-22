"""Mobile UI regression for V8.0.30 layer clarity and reversible removal.
Use the same local Playwright setup as unassigned-entry.browser.py.
No production Drive or data, no external requests. JPEG fixtures verify original-byte retrieval.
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
buf=io.BytesIO(); Image.new('RGB',(60,40),'#9272bd').save(buf,'JPEG'); jpg=buf.getvalue()
checks=[]
def passed(x): checks.append(x); print('PASS',x,flush=True)

with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),args=['--no-sandbox','--disable-dev-shm-usage'])
 ctx=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block',accept_downloads=True)
 ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
 page=ctx.new_page();page.set_default_timeout(10000)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 decisions=[]
 page.on('dialog',lambda d:(d.accept() if not decisions or decisions.pop(0) else d.dismiss()))
 L=page.locator
 def ready(): page.wait_for_function('window.liliArchive?.store && !!document.querySelector("#archive-search") && !liliEditor.busy()')
 def location(text): expect(L('#archive-location')).to_contain_text(text);page.wait_for_function('!liliEditor.busy()')
 def select_family(fid):
  if not L('#archive-family').is_visible(): page.get_by_role('button',name='換家庭',exact=True).click()
  page.wait_for_function('!liliEditor.busy()');L('#archive-family').select_option(fid)
  expect(L('#archive-period')).to_be_visible()
 def select_period(pid): L('#archive-period').select_option(pid);location('週期總覽')
 def leave():
  page.get_by_role('button',name='保存並切換家庭',exact=True).first.click()
  location('家庭選擇');expect(L('#i-f')).to_have_value('')
 def start():
  if L('#archive-new-visit').count(): L('#archive-new-visit summary').click()
  page.get_by_role('button',name='建立新趟次',exact=True).click();location('趟次工作區')
 def screenshot(n):
  if os.getenv('QA_SCREEN_DIR'):
   path=Path(os.environ['QA_SCREEN_DIR']);path.mkdir(parents=True,exist_ok=True)
   page.screenshot(path=str(path/(n+'.png')),animations='disabled')
 page.goto(url,wait_until='domcontentloaded');ready()
 location('家庭選擇');location('先選家庭');expect(L('#i-f')).to_be_hidden();screenshot('01-root');passed('root clearly identified; no care editor before a visit')
 ids=page.evaluate("""async(jpg)=>{const M=await import('./archive-model.mjs'), S=liliArchive.store, f=M.newFamily('虛構家庭甲',['測試毛寶']), f2=M.newFamily('虛構家庭乙',['毛寶乙']);await S.saveFamily(f);await S.saveFamily(f2);const today=M.localDate(),day=new Date(today+'T12:00:00');day.setDate(day.getDate()-5);const past=day.getFullYear()+'-'+String(day.getMonth()+1).padStart(2,'0')+'-'+String(day.getDate()).padStart(2,'0');const p=M.newPeriod(f.id,past,past,3),another=M.newPeriod(f.id,today,today,2);await S.savePeriod(p);await S.savePeriod(another);const v=M.newVisit(f.id,p.id,past,'已封存測試'),d=liliEditor.capture();d.fields['i-h']=f.name;d.fields['i-pets']='測試毛寶';d.fields['i-f']='封存原文字';d.fields['i-report-name']='原始毛寶抬頭';d.archiveContext=M.visitContext(v);const blob=new Blob([Uint8Array.from(atob(jpg),c=>c.charCodeAt(0))],{type:'image/jpeg'});const archived=await S.saveVisit(M.buildSnapshot({visit:v,family:f,period:p,draft:d,reports:{1:blob,2:blob,3:blob},complete:true}));return {family:f.id,other:f2.id,period:p.id,another:another.id,past,archived:archived.id}}""",base64.b64encode(jpg).decode())
 page.reload(wait_until='domcontentloaded');ready()
 select_family(ids['family']);location('家庭總覽');location('虛構家庭甲');expect(L('[data-scope=family-history]')).to_be_visible();expect(L('#archive-visit-list')).to_have_count(0);screenshot('02-family');passed('family level is distinct, cross-period observations do not masquerade as visit history')
 select_period(ids['period']);expect(L('[data-scope=work]')).to_be_visible();expect(L('[data-scope=period-history]')).to_be_visible();screenshot('03-period')
 # The original archived fixture is an old date, and the new uncompleted one is entered through the real UI.
 L('#archive-visit-date').fill(ids['past']);L('#archive-visit-label').select_option('晚');start();location(ids['past']);expect(L('#archive-location')).to_contain_text('0/3 圖')
 page.locator('#i-f').fill('取消趟次原草稿');expect(L('#i-f')).to_have_value('取消趟次原草稿');L('input[data-id=p1]').set_input_files({'name':'fiction.jpg','mimeType':'image/jpeg','buffer':jpg});page.wait_for_function('async()=>Object.keys(await liliEditor.photos()).length===1')
 vid=page.evaluate('liliEditor.context().id');pic=page.evaluate('async()=> (await liliEditor.photos()).p1')
 screenshot('04-working');expect(L('#archive-location')).to_be_visible();leave();page.wait_for_function('async id=>{const v=await liliArchive.store.get("visits",id);return v?.draft.fields["i-f"]==="取消趟次原草稿"&&!!v.photos.p1}',arg=vid);saved=page.evaluate('async id=> (await liliArchive.store.get("visits",id)).photos.p1',vid);assert saved==pic, (len(saved or ''),len(pic or ''));passed('past-date active visit shows family/date/output count and saves actual draft without changing other records')
 select_family(ids['family']);select_period(ids['period']);row=L('#archive-period-incomplete [data-outing-key="'+vid+'"]');expect(row).to_be_visible()
 row.scroll_into_view_if_needed();screenshot('05-incomplete')
 remove=row.get_by_role('button',name='移除誤建紀錄',exact=True)
 expect(remove).to_be_visible();decisions.append(False);remove.click();expect(row).to_be_visible();assert not page.evaluate('async id=> (await liliArchive.store.get("visits",id)).removedAt',vid)
 passed('past unfinished visit has direct removable action; cancellation retains original')
 remove.click();page.wait_for_function('async id=>!!(await liliArchive.store.get("visits",id)).removedAt',arg=vid);expect(row).to_have_count(0);expect(L('#archive-removed-list')).to_be_attached()
 stored=page.evaluate('async id=>{const v=await liliArchive.store.get("visits",id);return [!!v.removedAt,v.draft.fields["i-f"],v.photos.p1,v.revision]}',vid)
 assert stored[:3]==[True,'取消趟次原草稿',pic], (stored[0],stored[1],len(stored[2] or ''),len(pic or ''))
 if not L('#archive-removed-list').evaluate('(e)=>e.open'): L('#archive-removed-list summary').click()
 L('#archive-removed-list').get_by_role('button',name='恢復這一趟').click();expect(row).to_be_visible()
 restored=page.evaluate('async id=>{const v=await liliArchive.store.get("visits",id);return [!!v.removedAt,v.draft.fields["i-f"],v.photos.p1,v.revision]}',vid)
 assert restored==[False,*stored[1:]]
 passed('old-date removal and restoration preserve text, photo, revision and original date')
 L('#archive-visit-list summary').first.click() if not L('#archive-visit-list').evaluate('(e)=>e.open') else None
 day=L('#archive-visit-list [data-history-date="'+ids['past']+'"]');day.locator('summary').first.click()
 outing=day.locator('[data-outing-key="'+ids['archived']+'"]');outing.locator('summary').first.click()
 old=outing.locator('[data-history-visit="'+ids['archived']+'"]')
 expect(old).to_contain_text('照護已完成');expect(old).to_contain_text('三頁已輸出')
 old.get_by_role('button',name='查閱高清圖',exact=True).click()
 viewer=old.locator('[data-history-viewer]');expect(viewer).to_contain_text('歷史原圖｜唯讀查閱');expect(viewer).to_contain_text('原始毛寶抬頭');expect(viewer).to_contain_text(ids['past']);location('週期總覽')
 assert page.evaluate('liliEditor.context()') is None
 viewer.locator('summary').first.click()
 with page.expect_download() as dl: viewer.get_by_role('link',name='下載高清圖').first.click()
 assert hashlib.sha256(Path(dl.value.path()).read_bytes()).digest()==hashlib.sha256(jpg).digest()
 viewer.scroll_into_view_if_needed();screenshot('06-preview')
 viewer.get_by_role('button',name='關閉預覽').click();expect(viewer).to_be_empty()
 passed('read-only old output identifies family/date/name and exact original JPEG; preview never binds editor')
 # Browsing has no active care form, does not populate a draft, and creates no visits.
 before=page.evaluate('liliEditor.capture()')
 page.get_by_role('button',name='返回家庭總覽',exact=True).click();location('家庭總覽');expect(L('#archive-visit-list')).to_have_count(0);expect(L('#i-f')).to_be_hidden()
 select_period(ids['another']);location('週期總覽');expect(L('#archive-adopt')).to_be_hidden()
 page.get_by_role('button',name='換家庭',exact=True).click();location('家庭選擇');assert page.evaluate('liliEditor.capture()')==before
 passed('family and period browsing never creates or rewrites a working draft')
 page.set_viewport_size({'width':320,'height':600});select_family(ids['family']);select_period(ids['another']);start();L('#workflow-nav [data-anchor=food]').click();page.wait_for_timeout(800)
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
 assert L('#archive-location').bounding_box()['y']>=-1 and L('#archive-location').bounding_box()['y']<8
 expect(L('#i-f')).to_be_visible();screenshot('07-narrow')
 passed('320px sticky status and food bookmark stay usable without horizontal overflow');leave()
 # Multi-area path: explicit area identity, removal is one complete outing only.
 page.set_viewport_size({'width':390,'height':844});L('#workflow-nav [data-anchor=basic]').click()
 # Start a real multi-area outing through the normal bound workflow.
 m=page.evaluate("""async()=>{const M=await import('./archive-model.mjs'),S=liliArchive.store;const f=await S.get('families', (await S.list('families')).find(x=>x.name==='虛構家庭乙').id),day=M.localDate(),p=M.newPeriod(f.id,day,day);await S.savePeriod(p);const mf=M.newFamily('虛構多區',['甲區寶','乙區寶']);mf.areas=M.makeAreas(['一區','二區']);await S.saveFamily(mf);const mp=M.newPeriod(mf.id,day,day);await S.savePeriod(mp);return {f:f.id,p:p.id,mf:mf.id,mp:mp.id}}""")
 page.reload(wait_until='domcontentloaded');ready()
 select_family(m['mf']);select_period(m['mp']);expect(L('#archive-multi-area')).to_be_checked()
 page.get_by_role('button',name='建立新趟次',exact=True).click();location('區域工作區');location('一區')
 page.locator('#i-f').fill('一區資料');expect(L('#i-f')).to_have_value('一區資料');L('input[data-id=p1]').set_input_files({'name':'fiction.jpg','mimeType':'image/jpeg','buffer':jpg});page.wait_for_function('async()=>!!(await liliEditor.photos()).p1');areaPic=page.evaluate('async()=> (await liliEditor.photos()).p1');L('#area-workspace button').filter(has_text='二區').click();location('二區');expect(L('#i-f')).to_have_value('');assert page.evaluate('async()=>Object.keys(await liliEditor.photos()).length')==0
 page.locator('#i-f').fill('二區資料');expect(L('#i-f')).to_have_value('二區資料');L('#area-workspace button').filter(has_text='一區').click();location('一區');expect(L('#i-f')).to_have_value('一區資料');assert page.evaluate('async()=> (await liliEditor.photos()).p1')==areaPic;L('#area-workspace button').filter(has_text='二區').click();location('二區');expect(L('#i-f')).to_have_value('二區資料');oid=page.evaluate('liliEditor.context().outingId');L('#workflow-nav [data-anchor=food]').click();page.wait_for_timeout(900);locbox=L('#archive-location').bounding_box();areabox=L('#area-workspace').bounding_box();assert locbox['y']>=-1 and locbox['y']<8 and areabox['y']>=locbox['y']+locbox['height']-1,(locbox,areabox);screenshot('08-area');leave()
 select_family(m['mf']);select_period(m['mp']);group=L('#archive-period-incomplete [data-outing-key="'+oid+'"]')
 expect(group.locator('[data-resume-visit]')).to_have_count(2);group.get_by_role('button',name='移除整趟誤建紀錄').click();expect(group).to_have_count(0)
 page.wait_for_function('async id=>{const v=(await liliArchive.store.list("visits")).filter(x=>x.outingId===id);return v.length===2&&v.every(x=>x.removedAt)}',arg=oid)
 original=page.evaluate('async id=>(await liliArchive.store.list("visits")).filter(x=>x.outingId===id).map(x=>[x.areaName,x.draft.fields["i-f"]]).sort()',oid)
 assert original==[['一區','一區資料'],['二區','二區資料']],original
 passed('multi-area working status follows current area; removal affects the whole outing atomically, retaining both records')
 assert not errors,errors
 print('TOTAL',len(checks),'passed; no page errors',flush=True)
 browser.close()
server.shutdown()
