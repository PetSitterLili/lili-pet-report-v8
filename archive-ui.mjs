import {newFamily,editFamily,newPeriod,newVisit,localDate,namesFromText,buildSnapshot,reportReady,verifyParents,periodAllowsDate,makeAreas,newOuting,visitContext,sameVisitIdentity,sameOuting,outingProgress,finalVisitReminder,careComplete,historyByDate,healthHistory,excretionHistory,historyOrdinals,stoolGroupsFromDraft,stoolGroupHasData,urineGroupsFromDraft} from './archive-model.mjs';
import {openArchive} from './archive-store.mjs';
import {DriveVault,requestGoogleToken,AuthRequired} from './drive-vault.mjs';
import {SyncEngine} from './archive-sync.mjs';
import {CLIENT_ID,VAULT_MODE} from './drive-config.mjs';
const E=window.liliEditor,panel=document.getElementById('archive-panel'),completeBtn=document.getElementById('archive-complete'),nextBtn=document.getElementById('archive-next');
const el=(tag,text='',cls='')=>{const x=document.createElement(tag);x.textContent=text;if(cls)x.className=cls;return x;};
const button=(text,fn,primary=false)=>{const b=el('button',text,'archive-button'+(primary?' primary':''));b.type='button';b.onclick=()=>run(fn);return b;};
const input=(type,id,placeholder='',value='')=>{const x=el('input');x.type=type;x.id=id;x.placeholder=placeholder;x.value=value;x.setAttribute('aria-label',placeholder);if(type==='text'||type==='search'){x.name='lili-archive-'+id;x.autocomplete='off';}return x;};
const line=(...children)=>{const d=el('div','','archive-line');d.append(...children);return d;};
const card=(...children)=>{const d=el('div','','archive-card');d.append(...children);return d;};
const cap=t=>el('p',t,'archive-caption');
let store,selectedFamily='',selectedPeriod='',working=null,dirty=false,busy=false,saveTimer=null,idleTask=null,statusText='',statusDot='🟠',urls=[],selectionToken=0;
const status=el('div','','archive-status');status.setAttribute('role','status');
const content=el('div');
const locationBar=el('div','','archive-location');locationBar.id='archive-location';locationBar.setAttribute('aria-label','目前工作位置');locationBar.hidden=true;panel.before(locationBar);
let locationFamily=null,locationPeriod=null;
const areaBar=el('section','','area-workspace');areaBar.id='area-workspace';areaBar.hidden=true;panel.after(areaBar);
const manualComplete=button('確認此區照護已完成',()=>confirmArea(),true);manualComplete.id='area-manual-complete';manualComplete.hidden=true;completeBtn.before(manualComplete);
let areaRows=[];
const areaLabels=['飲食','飲水','排泄','健康','互動','環境'];
const pendingInfo=el('div','','archive-caption');
const conflictPanel=el('div');conflictPanel.id='archive-conflicts';let conflictErrors=[],conflictUrls=[];
const cloudPanel=el('div','','archive-card'),cloudStatus=el('div','🟠 雲端尚未連接','archive-status'),cloudActions=el('div','','archive-line');
cloudStatus.setAttribute('role','status');
let vault=null,engine=null,cloudTimer=null,lastInteraction=Date.now(),cloudActive=false,authActive=false,needsRefresh=false,cloudRetry=0,lastCloudSuccess='',cloudDot='🟠',cloudMessage='尚未連接 Google Drive';
function cloudLabel(t,dot='🟠'){cloudDot=dot;cloudMessage=t;cloudStatus.textContent=dot+' '+(VAULT_MODE==='test'?'[隔離測試] ':'')+t;const summary=document.getElementById('archive-cloud-summary');if(summary)summary.textContent=dot+' '+t;}
function cloudButton(text,handler){const b=el('button',text,'archive-button');b.type='button';b.onclick=handler;return b;}
const connectButton=cloudButton('連接 Google Drive',connectCloud),retryButton=cloudButton('重新同步',()=>scheduleCloud(0)),disconnectButton=cloudButton('中斷連線',()=>{vault?.disconnect();clearTimeout(cloudTimer);cloudLabel('雲端未連接；本機紀錄保留');refreshPending().catch(displayError);updateCloudButtons();}),refreshButton=cloudButton('更新歷史列表',()=>run(async()=>{needsRefresh=false;await render();updateCloudButtons();}));
cloudActions.append(connectButton,retryButton,disconnectButton,refreshButton);const cloudDetails=el('details');cloudDetails.id='archive-cloud-details';const cloudSummary=el('summary','🟠 雲端尚未連接');cloudSummary.id='archive-cloud-summary';cloudPanel.append(cloudStatus,cap('完成照護後只備份三張高清日誌及少量結構化紀錄。未完成內容與拍攝素材暫存在本機。'),cloudActions,pendingInfo,conflictPanel);cloudDetails.append(cloudSummary,cloudPanel);
function updateCloudButtons(){conflictPanel.querySelectorAll('button').forEach(b=>b.disabled=busy||cloudActive);const connected=!!vault?.connected();connectButton.hidden=connected||!CLIENT_ID;connectButton.disabled=authActive||!CLIENT_ID;retryButton.hidden=!connected;retryButton.disabled=cloudActive;disconnectButton.hidden=!connected;disconnectButton.disabled=cloudActive;refreshButton.hidden=!needsRefresh;refreshButton.disabled=busy;}
function continueCloud(){return !!vault?.connected()&&navigator.onLine;}
function canStartCloud(){return continueCloud()&&!document.hidden&&!busy&&!E.busy()&&(!dirty||!E.context())&&!idleTask&&Date.now()-lastInteraction>=1800;}
function scheduleCloud(delay=2800){clearTimeout(cloudTimer);if(!vault?.connected())return;cloudTimer=setTimeout(runCloud,delay);}
async function connectCloud(){
 if(authActive||!CLIENT_ID||!store)return;
 if(VAULT_MODE==='production'&&(location.origin!=='https://petsitterlili.github.io'||!location.pathname.startsWith('/lili-pet-report-v8/'))){cloudLabel('正式雲端僅開放正式日誌網址','🔴');return;}
 if(VAULT_MODE==='test'&&!['localhost','127.0.0.1'].includes(location.hostname)){cloudLabel('隔離測試只允許在本機測試瀏覽器連線','🔴');return;}
 authActive=true;updateCloudButtons();cloudLabel('Google 授權中');
 try{
   // Must be invoked immediately from the user's button click.
   const {token,expiresIn}=await requestGoogleToken(CLIENT_ID);await vault.connect(token,expiresIn);cloudRetry=0;cloudLabel((VAULT_MODE==='test'?'隔離測試環境・':'')+'已連接・準備同步');notify('✓ Google Drive 已連接，開始備份本機紀錄');scheduleCloud(100);
 }catch(e){const t=e.message||'連線未完成';cloudLabel(t,'🔴');notify(t+'；本機資料保留',true);}finally{authActive=false;updateCloudButtons();await refreshPending();}
}
async function runCloud(){
 if(cloudActive||!vault?.connected()){if(vault?.token&&!vault.connected()){cloudLabel('授權已到期，請重新連接');updateCloudButtons();}return;}
 if(!canStartCloud()){if(navigator.onLine&&!document.hidden)scheduleCloud(3000);else cloudLabel('等待網路或重新開啟');return;}
 cloudActive=true;updateCloudButtons();cloudLabel('正在同步・仍可繼續照護');
 try{
   const result=await engine.sync({shouldContinue:continueCloud,onProgress:p=>{if(p.phase==='inventory')cloudLabel('正在檢查雲端紀錄');else if(p.phase==='prepare')cloudLabel('正在整理'+({family:'家庭',period:'週期',visit:'照護紀錄'}[p.kind]||'資料'));else if(p.phase==='asset')cloudLabel('備份檔案 '+p.index+'/'+p.total+'・已確認 '+formatMB(p.doneBytes)+' / '+formatMB(p.totalBytes));else if(p.phase==='commit')cloudLabel('檔案已確認，正在保存照護索引');},canImport:(kind,id)=>{const c=E.context();return !busy&&!E.busy()&&!idleTask&&(!c||id!==({family:c.familyId,period:c.periodId,visit:c.id}[kind]));}});
   conflictErrors=result.errors.filter(e=>e.conflict);await renderConflicts();
   if(result.pulled){needsRefresh=true;if(!busy&&!dirty&&!panel.contains(document.activeElement)&&!document.querySelector('#archive-report-zoom[open]')){await render();needsRefresh=false;}}
   if(result.errors.length){const conflicts=result.errors.filter(e=>e.conflict).length;cloudRetry=Math.min(cloudRetry+1,5);cloudLabel((conflicts?conflicts+' 筆版本需確認；':'')+result.errors[0].message,'🔴');scheduleCloud(Math.min(120000,15000*2**cloudRetry));}
   else if(result.paused){cloudLabel('已完成的檔案已保留・等待續接');scheduleCloud(3000);}
   else{cloudRetry=0;const q=await store.queued(),rows=await store.visitIndex(),ready=new Set(rows.filter(v=>v.status==='completed'&&v.renderState==='ready').map(v=>v.id)),remaining=q.filter(v=>ready.has(v.id)).length;if(remaining){cloudLabel('仍有 '+remaining+' 份日誌已完成・待備份','🟠');}else{lastCloudSuccess=new Date().toISOString();cloudLabel('已完成日誌備份完成・'+localTime(lastCloudSuccess),'🟢');if(result.pushed||result.pulled)notify('✓ Google Drive 同步完成');}scheduleCloud(60000);}
 }catch(e){cloudLabel(e instanceof AuthRequired?'Google 授權已到期，請重新連接':(e.message||'同步未完成')+'；本機資料保留','🔴');if(vault.connected())scheduleCloud(30000);}
 finally{cloudActive=false;updateCloudButtons();await refreshPending().catch(displayError);await refreshVisitStatuses().catch(displayError);const ctx=E.context();if(ctx&&!dirty&&!busy){const saved=await store.get('visits',ctx.id).catch(()=>null);if(saved?.syncState==='synced'&&saved.revision===working?.revision)setStatus(saved.status==='completed'?'本次照護已歸檔・雲端已備份':'本機草稿已保存・雲端已備份','🟢');}}
}
window.addEventListener('online',()=>scheduleCloud(1000));
window.addEventListener('offline',()=>{clearTimeout(cloudTimer);if(vault?.connected())cloudLabel('離線・等待同步');});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)scheduleCloud(1000);});
document.addEventListener('input',()=>{lastInteraction=Date.now();scheduleCloud();},{passive:true});
document.addEventListener('pointerdown',()=>{lastInteraction=Date.now();if(!cloudActive)scheduleCloud();},{passive:true});
function conflictCaption(kind){return {family:'家庭資料',period:'照護週期',visit:'照護趟次'}[kind]||'紀錄';}
function visitSyncLabel(v){if(v.status==='draft')return '🟠 尚未完成・本機暫存';return ({synced:'🟢 已同步',waiting:'🟠 本機已存・待同步',syncing:cloudActive?'🟠 同步處理中':'🟠 待確認同步',failed:'🔴 同步未完成・本機保留',conflict:'🔴 版本待確認','pending-render':'🟠 高清報告待補'})[v.syncState]||'🟠 本機已存';}
async function refreshVisitStatuses(){if(!selectedFamily||!selectedPeriod)return;const rows=await store.visitsFor(selectedFamily,selectedPeriod),byId=new Map(rows.map(v=>[v.id,v]));document.querySelectorAll('[data-sync-visit]').forEach(node=>{const v=byId.get(node.dataset.syncVisit);if(v)node.textContent=visitSyncLabel(v);});}
function localTime(value){if(!value)return '未記錄';const d=new Date(value);return Number.isFinite(+d)?d.toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}):String(value);}
function describeRecord(kind,record){
 if(!record)return ['無本機紀錄'];
 if(kind==='family')return ['家庭：'+record.name,'毛寶：'+(record.pets||[]).filter(p=>p.active).map(p=>p.name).join('、')];
 if(kind==='period')return ['日期：'+record.start+' 至 '+record.end,'預計趟次：'+(record.expectedVisits??'未填'),...(record.serviceDates?['指定日期：'+record.serviceDates.join('、')]:[])];
 const d=record.draft||{},h=d.health||{},fields=d.fields||{};
 const lines=[(record.date||'')+' '+(record.visitLabel||''),'狀態：'+(record.status==='completed'?'已完成':'草稿'),'家庭：'+(fields['i-h']||'未填'),'毛寶：'+(fields['i-pets']||'未填')];
 const counts=stoolGroupsFromDraft(d);
 if(counts.length)lines.push('便便：'+counts.map(g=>[g.location,String(g.count??'').trim()||'數量未填',...(g.states?.length?g.states:[{tags:g.tags||{}}]).map(st=>[...Object.values(st.tags||{}),st.note].filter(Boolean).join('、')),g.note].filter(Boolean).join('；')).join('｜'));
 const urine=urineGroupsFromDraft(d);if(urine.length)lines.push('尿塊：'+urine.map(g=>[g.raw||'數量未填',...g.sizes].join('；')).join('｜'));
 for(const [k,label] of [['i-f','飲食'],['i-w','飲水'],['i-p','排泄補充'],['i-m','健康補充'],['i-b','互動'],['i-t','小語'],['i-sa','環境補充']])if(fields[k])lines.push(label+'：'+fields[k]);
 for(const r of d.foodRemainingByPet||[])if(r.name&&(r.dry||r.wet))lines.push(r.name+'・抵達時剩餘量：'+[r.dry?'乾飼料 '+r.dry:'',r.wet?'濕食 '+r.wet:''].filter(Boolean).join('、'));
 const portions=String(fields['i-manual-feed-portions']??'').trim();if(/^\d+$/.test(portions)&&Number(portions)>0)lines.push('乾飼料：餵食器已手動出糧 '+portions+' 份');
 if(fields['i-report-name']?.trim())lines.push('本次日誌顯示名稱：'+fields['i-report-name']);
 const choices=(d.choices||[]).filter(x=>!/^urine-size-\d+$/.test(x[0])).map(x=>x[1]).filter(Boolean);if(choices.length)lines.push('已選項目：'+choices.join('、'));
 const obs=(h.observations||[]).map(o=>o.label+'：'+o.choice+(o.phrase?'，'+o.phrase:'')+(o.pets?.length?'（'+o.pets.join('、')+'）':''));if(obs.length)lines.push(...obs);
 const med=(h.medical||[]).map(o=>o.label+(o.pets?.length?'（'+o.pets.join('、')+'）':''));if(h.other)med.push(h.other);if(med.length)lines.push('醫囑：'+med.join('、'));
 const body=(h.body||[]).map(o=>o.label+(o.pets?.length?'（'+o.pets.join('、')+'）':''));if(h.vomit)body.push('嘔吐：'+h.vomit);if(h.vomit==='有'&&h.vomitCleaned)body.push('嘔吐物已清理');if(body.length)lines.push('健康：'+body.join('、'));
 if(d.tags?.length)lines.push('環境：'+d.tags.join('、'));if(d.followReasons?.length)lines.push('需留意：'+d.followReasons.join('、'));
 lines.push('照片 '+Object.keys(record.photos||{}).length+' 張・高清報告 '+Object.keys(record.reports||{}).length+' 張');
 return lines;
}
function versionCard(kind,label,record){
 const d=card(el('strong',label),cap(record?'版本 '+record.revision+'・'+localTime(record.updatedAt||record.createdAt):'尚無紀錄'));
 describeRecord(kind,record).forEach(t=>d.append(cap(t)));
 if(record){const detail=el('details');detail.append(el('summary','完整結構化紀錄'));const {photos,reports,...data}=record;const pre=el('pre',JSON.stringify(data,null,2));pre.style.whiteSpace='pre-wrap';pre.style.overflowWrap='anywhere';detail.append(pre);d.append(detail);}
 if(kind==='visit'&&record){
  const pics=el('details');pics.append(el('summary','查看照片與高清報告'));let loaded=false;pics.ontoggle=()=>{if(!pics.open||loaded)return;loaded=true;
   for(const [slot,data] of Object.entries(record.photos||{})){if(!/^data:image\/(?:png|jpeg|jpg|webp|gif|avif|bmp);base64,/i.test(data))continue;const img=el('img','','archive-report');img.src=data;img.loading='lazy';img.alt=slot;pics.append(cap(slot),img);}
   for(const [n,blob] of Object.entries(record.reports||{})){if(!(blob instanceof Blob))continue;const url=URL.createObjectURL(blob);conflictUrls.push(url);const img=el('img','','archive-report');img.src=url;img.loading='lazy';img.alt='報告 '+n;pics.append(cap('報告 '+n),img);}
  };d.append(pics);
 }
 return d;
}
async function exportConflict(backup){
 const convert=async record=>{const out={...record,reports:{}};for(const [n,b] of Object.entries(record.reports||{})){if(b instanceof Blob)out.reports[n]=await new Promise((resolve,reject)=>{const fr=new FileReader();fr.onload=()=>resolve(fr.result);fr.onerror=reject;fr.readAsDataURL(b);});}return out;};
 const data={...backup,local:await convert(backup.local),remote:await convert(backup.remote)};
 const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));const link=el('a');link.href=url;link.download='照護衝突備存_'+backup.date+'_'+backup.id+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
async function showConflict(kind,id,target){
 if(cloudActive||!vault?.connected())throw Error('請等同步結束並連接 Drive 後查看');
 const view=await engine.inspectConflict(kind,id);target.replaceChildren();
 target.append(versionCard(kind,'本機版本',view.local));
 for(const [i,v] of view.versions.entries())target.append(versionCard(kind,'雲端版本'+(view.versions.length>1?' '+(i+1):''),v.record));
 if(!view.versions.length)target.append(cap('雲端版本不存在，不會自動刪除或重新建立本機資料。'));
 if(!view.eligible){target.append(cap('目前只允許比較。家庭／週期不一致、多個雲端版本或歸檔識別不符時，不提供自動選擇。'));return;}
 if(E.context()?.id===id){target.append(cap('請先保存並返回家庭選擇，再處理這一趟的版本。'));return;}
 target.append(cap('選擇前會在本機備存兩份完整資料。保留本機會建立新雲端版本；採用雲端則使用已驗證版本。備存不納入週期統計，建議下載備存檔。'));
 const choose=choice=>async()=>{
  if(cloudActive||!vault?.connected()||E.context()?.id===id)throw Error('請先離開正在編輯的趟次，並等待同步結束');
  if(!confirm(choice==='local'?'保留本機版本，並建立新雲端版本？兩份完整快照會先備存於本機。':'採用雲端版本？本機原紀錄會完整備存於本機，可下載。'))return;
  await engine.chooseVisit({id,expectedLocalHash:view.localHash,expectedHead:view.versions[0].hash,choice,canChoose:k=>E.context()?.id!==k});
  conflictErrors=conflictErrors.filter(e=>e.id!==id);conflictPanel.querySelectorAll('details[open]').forEach(d=>d.open=false);await render();await renderConflicts();cloudLabel('版本已選擇・兩份資料已本機備存');scheduleCloud(0);
 };
 target.append(line(button('保留本機版本',choose('local')),button('採用雲端版本',choose('remote'))));
}
async function renderConflicts(){
 if(!store)return;
 // Do not discard an open comparison while the user is reading or choosing.
 if(conflictPanel.querySelector('details[open]'))return;
 conflictUrls.forEach(u=>URL.revokeObjectURL(u));conflictUrls=[];conflictPanel.replaceChildren();
 const queued=(await store.queued()).filter(q=>q.state==='conflict');
 const items=[...conflictErrors];for(const q of queued)if(!items.some(e=>e.kind==='visit'&&e.id===q.id))items.push({kind:'visit',id:q.id,message:'版本待確認'});
 if(items.length){
  const d=el('details');d.append(el('summary','⚑ 版本待確認（'+items.length+'）'));
  for(const item of items){
   const table={family:'families',period:'periods',visit:'visits'}[item.kind];if(!table)continue;
   const row=await store.get(table,item.id),f=row?.familyId?await store.get('families',row.familyId):null;
   const label=item.kind==='family'?row?.name:item.kind==='period'?((f?.name||'')+' '+(row?.start||'')+' 至 '+(row?.end||'')):((f?.name||'')+' '+(row?.date||'')+' '+(row?.visitLabel||''));
   const target=el('div'),box=card(el('strong',conflictCaption(item.kind)+' '+(label||'雲端紀錄')),cap(item.message),button('比較版本',()=>showConflict(item.kind,item.id,target)),target);d.append(box);
  }conflictPanel.append(d);
 }
 const backups=await store.conflictBackups();
 if(backups.length){
  const d=el('details');d.append(el('summary','版本備存（'+backups.length+'）'));
  for(const meta of backups.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))){
   const family=await store.get('families',meta.familyId);const target=el('div'),box=card(el('strong',(family?.name||'家庭')+'｜'+meta.date+' '+meta.visitLabel),cap(localTime(meta.createdAt)+'・'+(meta.choice==='local'?'保留本機':'採用雲端')),line(button('查看備存',async()=>{const b=await store.get('conflicts',meta.id);target.replaceChildren(versionCard('visit','原本機版本',b.local),versionCard('visit','原雲端版本',b.remote));}),button('下載兩份備存',async()=>exportConflict(await store.get('conflicts',meta.id)))),target);d.append(box);
  }conflictPanel.append(d);
 }
 updateCloudButtons();
}
const toast=el('div');toast.id='archive-toast';toast.hidden=true;toast.setAttribute('role','status');document.body.append(toast);let toastTimer;
function notify(message,error=false){clearTimeout(toastTimer);toast.textContent=message;toast.classList.toggle('error',error);toast.hidden=false;toastTimer=setTimeout(()=>toast.hidden=true,error?6500:3500);}
function stepCard(label,title,detail,toggle){
 const box=el('div','','archive-step');const head=line(el('span',label,'archive-step-label'),toggle);box.append(head,el('strong',title));if(detail)box.append(cap(detail));return box;
}
function nextHint(t){return el('div',t,'archive-next-step');}
function sectionGroup(title,detail,kind,...children){
 const section=el('section','','archive-scope');section.dataset.scope=kind;
 section.append(el('h3',title,'archive-scope-title'));if(detail)section.append(cap(detail));
 section.append(...children.filter(Boolean));return section;
}
function updateContextBanner(){
 const ctx=E.context(),f=locationFamily,p=locationPeriod;
 let stage,detail,state;
 if(ctx){
  const reports=E.reports(),outputCount=[1,2,3].filter(n=>reports[n] instanceof Blob).length;
  if(sealed()){stage=ctx.outingId?'此區封存｜原圖鎖定':'已完成封存｜原圖鎖定';state='sealed';}
  else if(completedReady()&&dirty){stage='已封存｜更動尚未確認';state='warning';}
  else if(working&&careComplete(working)){stage=ctx.outingId?'此區已完成｜待補或確認':'照護已完成｜待補或確認';state='completed';}
  else{stage=ctx.outingId?'區域工作區｜照護編輯中':'趟次工作區｜照護編輯中';state='working';}
  detail=(f?.id===ctx.familyId?f.name:working?.draft?.fields?.['i-h']||'本次家庭')+' · '+ctx.date+(ctx.visitLabel?' '+ctx.visitLabel:'')+(ctx.areaName?' · '+ctx.areaName:'');
  if(!sealed())stage+=' · '+outputCount+'/3 圖';
 }else{
  state='unassigned';
  if(f&&p){stage='週期總覽｜尚未開啟趟次';detail=f.name+' · '+periodTitle(p);}
  else if(f){stage='家庭總覽｜尚未選週期';detail=f.name+' · 尚未開始照護';}
  else{stage='家庭選擇｜尚未進入家庭';detail='先選家庭，再選週期與趟次';}
 }
 const title=stage+'\n'+detail;
 if(locationBar.title!==title||locationBar.dataset.state!==state){locationBar.dataset.state=state;locationBar.replaceChildren(el('strong',stage),el('span',detail));locationBar.title=title;}locationBar.hidden=false;
}
function removalButton(g){
 if(g.records.length!==g.expected)return null;
 const b=button(g.expected>1?'移除整趟誤建紀錄':'移除誤建紀錄',()=>changeRemoved(g.records,true));
 b.classList.add('archive-remove-action');return b;
}
function recordState(v){
 const done=careComplete(v),ready=v.renderState==='ready';
 const row=el('div','','archive-state-row');
 const care=el('span',done?'照護已完成':v.finalChecklistPending?'離場檢點待確認':'尚未完成','archive-state-chip');care.dataset.state=done?'complete':'draft';
 const output=el('span',ready?'三頁已輸出':'高清圖未齊','archive-state-chip');output.dataset.state=ready?'output':'pending';
 row.append(care,output);return row;
}
function setStatus(text,dot='🟠'){statusText=text;statusDot=dot;status.textContent=dot+' '+text;status.hidden=dot!=='🔴'&&!/未歸屬|變更・本機暫存|待補產生/.test(text);}
function completedReady(v=working){return !!v&&v.status==='completed'&&v.renderState==='ready';}
function sealed(){return !!E.context()&&working?.id===E.context().id&&completedReady()&&!dirty;}
// Browsing is not a care session. Only a bound visit opens the editor.
let setupHasCare=false;
function workspaceMode(){return !E.context()?'setup':sealed()?'sealed':'edit';}
function assertSetup(){if(E.context())throw Error('本次照護已綁定家庭與週期；請先保存並切換家庭');}
function updateButtons(){completeBtn.disabled=!store||busy||!E.context()||sealed();nextBtn.disabled=!store||busy;nextBtn.hidden=!E.context();content.querySelectorAll('button').forEach(b=>b.disabled=busy);areaBar.querySelectorAll('button').forEach(b=>b.disabled=busy||b.dataset.missing==='true');manualComplete.disabled=busy||!E.context()||sealed();updateCloudButtons();}
function displayError(e){const t='未完成：'+(e?.message||e)+'；現有本機資料保留';setStatus(t,'🔴');notify(t,true);}
function nameLocks(){const c=E.context();completeBtn.textContent=c?.outingId?'完成此區・輸出三頁':'完成本次照護・本機歸檔';manualComplete.hidden=!c?.outingId||sealed();document.getElementById('i-h').readOnly=!!c;document.getElementById('i-pets').readOnly=!!c;E.setWorkspaceMode(workspaceMode());if(!locationBar.hidden)updateContextBanner();}
function activeNames(f){return f.pets.filter(p=>p.active).map(p=>p.name);}
function visitIdentityFields(v){const fields=v?.draft?.fields||{};return {'i-h':String(fields['i-h']??''),'i-pets':String(fields['i-pets']??'')};}
function protectVisitIdentity(v){E.protectVisitIdentity(visitIdentityFields(v));}
function verifyVisitTextIdentity(draft,visit){
 const expected=visitIdentityFields(visit);
 if(!visit.draft)return;
 for(const key of Object.keys(expected))if(String(draft.fields?.[key]??'')!==expected[key])throw Error('本次照護的家庭身分文字異常，原紀錄保留，請重新開啟趟次');
}

function contextFor(v){return visitContext(v);}
function emptyDraft(f=null,v=null){return {schema:75,reportNamePolicy:'area-first',fields:{'i-h':f?.name||'','i-pets':f?activeNames(f).join('、'):'','i-report-name':'','i-s':'ㄌㄌ'},tags:[],choices:[],stoolGroups:[],health:{observations:[],medical:[],body:[],manualFollow:false},petAssignments:{},legacyHealth:{},followReasons:[],archiveContext:v?contextFor(v):null};}
async function unassignedHasCareData(){
 const d=E.capture(),h=d.health||{};
 return Object.entries(d.fields).some(([k,v])=>!['i-s','i-h','i-pets','i-report-name'].includes(k)&&String(v).trim())||d.tags.length||d.choices.length||d.foodRemainingByPet?.length||d.stoolGroups.some(stoolGroupHasData)||h.manualFollow||h.observations?.length||h.medical?.length||h.body?.length||!!h.vomit||!!h.other||Object.values(d.petAssignments||{}).some(v=>Array.isArray(v)&&v.length)||Object.keys(d.legacyHealth).length||Object.keys(await E.photos()).length>0;
}
async function legacyUnassignedHasData(){return !!E.capture().fields['i-report-name']?.trim()||await unassignedHasCareData();}
async function legacyRecovery(){
 const draft=E.capture(),photos=await E.photos();
 const details=el('details');details.id='archive-legacy-recovery';
 details.append(el('summary','舊版未歸戶暫存｜'+Object.keys(photos).length+' 張照片'),cap('這份舊版資料尚未歸入任何趟次。選擇正確家庭與週期後，可明確帶入新單區趟次；瀏覽與更新不會清除它。'));
 describeRecord('visit',{draft,photos,status:'draft'}).filter(t=>t.trim()).forEach(t=>details.append(cap(t)));
 const pics=el('details');pics.append(el('summary','查看暫存照片'));let loaded=false;
 pics.ontoggle=()=>{if(!pics.open||loaded)return;loaded=true;for(const [key,value] of Object.entries(photos)){const img=el('img');img.src=value;img.alt=key;img.style.cssText='max-width:100%;max-height:260px;object-fit:contain';pics.append(img);}};
 if(Object.keys(photos).length)details.append(pics);
 return details;
}
function formatMB(n){return n<1000000?(n/1000).toFixed(1)+' KB':(n/1000000).toFixed(1)+' MB';}
function visitBytes(v){const text=new Blob([JSON.stringify(v.draft||{})]).size,photos=Object.values(v.photos||{}).reduce((n,s)=>n+(typeof s==='string'?s.length:0),0),reports=Object.values(v.reports||{}).reduce((n,b)=>n+(b?.size||0),0);return {text,photos,reports};}
async function refreshPending(){const q=await store.queued(),rows=await store.visitIndex(),ready=new Set(rows.filter(v=>v.status==='completed'&&v.renderState==='ready').map(v=>v.id)),count=q.filter(v=>ready.has(v.id)).length,unfinished=q.length-count;pendingInfo.textContent=count?count+' 份日誌已完成・待備份（本機已存）':'沒有待備份的已完成日誌';if(unfinished)pendingInfo.textContent+='；'+unfinished+' 份日誌未完成或待輸出，暫存在本機。';if(!vault?.connected())pendingInfo.textContent+='；Drive 尚未連接。';}
function schedule(){if(!E.context())return;refreshAreaBar();lastInteraction=Date.now();scheduleCloud();dirty=true;updateContextBanner();clearTimeout(saveTimer);if(completedReady()&&E.context()?.id===working.id){setStatus('已完成日誌有尚未確認的更動；原成品保留','🔴');return;}setStatus('照護內容已變更・本機暫存中');if(E.context())saveTimer=setTimeout(()=>{if(busy||E.busy()){schedule();return;}idleTask=saveCurrent(false,false).then(async saved=>{updateContextBanner();if(saved?.outingId&&completedReady(saved)&&!dirty){nameLocks();await render();}}).catch(displayError).finally(()=>idleTask=null);},1800);}
function cleanComparable(value){
 if(Array.isArray(value))return value.map(cleanComparable);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).filter(k=>!['petRefs','otherPetRefs','vomitPetRefs','notePetRefs'].includes(k)).sort().map(k=>[k,cleanComparable(value[k])]));
 return value;
}
function comparableDraft(draft){
 const d=structuredClone(draft);
 if(d?.fields)for(const key of ['i-report-name','i-manual-feed-portions','i-vomit-note','note-body-soft','note-body-diarrhea','note-body-straining','note-body-appetite-change','note-body-skin','note-body-discharge'])if(!d.fields[key]?.trim())delete d.fields[key];
 // Removing an unused placeholder is a display migration, not an edit.
 if(d?.fields)for(const key of Object.keys(d.fields))if(/^urine-count-\d+$/.test(key)&&!String(d.fields[key]??'').trim())delete d.fields[key];
 if(d){d.stoolGroups=stoolGroupsFromDraft(d);if(d.fields)delete d.fields['poop-count'];}
 for(const g of d?.stoolGroups||[]){
  if(!g.note?.trim())delete g.note;if(!g.location?.trim())delete g.location;
  if(g.valid===undefined)g.valid=/^\d+$/.test(String(g.count??'').trim())&&Number.isSafeInteger(Number(g.count));
  if(!g.tags)g.tags={};
 }
 if(d?.foodRemainingByPet?.length===0)delete d.foodRemainingByPet;
 if(d?.health){if(!d.health.vomitNote?.trim())delete d.health.vomitNote;for(const b of d.health.body||[])if(!b.note?.trim())delete b.note;}
 return cleanComparable(d);
}
function sameSnapshot(draft,photos,existing){return !!existing&&JSON.stringify(comparableDraft(draft))===JSON.stringify(comparableDraft(existing.draft))&&JSON.stringify(cleanComparable(photos))===JSON.stringify(cleanComparable(existing.photos));}
// Internal departure checklist, never added to guardian-facing rendered reports.
const finalChecklistItems=[
 ['keys','鑰匙已依約定歸還（或無需歸還）'],
 ['handover','交接／留言事項已確認（含無待交接事項）'],
 ['belongings','隨身物品與應帶走的物品已確認'],
 ['security','門窗、門鎖及隔離門已確認安全']
];
function checklistEvidence(){return {checkedAt:new Date().toISOString(),items:finalChecklistItems.map(([key])=>key)};}
function checkboxRow(text,klass='departure-check'){
 const row=el('label','',klass),check=el('input');check.type='checkbox';row.append(check,el('span',text));return {row,check};
}
function openChoiceDialog(dialog,fallback,configure){
 if(typeof dialog.showModal!=='function')return Promise.resolve(fallback());
 return new Promise(resolve=>{
  let result={kind:'cancel'};
  const finish=value=>{result=value;dialog.close();};
  dialog.addEventListener('cancel',event=>{event.preventDefault();finish({kind:'cancel'});});
  dialog.addEventListener('close',()=>{dialog.remove();resolve(result);},{once:true});
  configure(finish);document.body.append(dialog);
  try{dialog.showModal();}catch(error){dialog.remove();resolve(fallback());}
 });
}
async function showFinalVisitReminder(notice){
 const title=notice.confirmed?'本週期最後一趟照護':'請確認是否為本週期最後一趟';
 const progress=notice.expected===null?'本次完成後共 '+notice.completed+' 趟・未設定預計總趟次':'本次完成後 '+notice.completed+' / '+notice.expected+' 趟';
 const reasons=[];
 if(!notice.confirmed){
  reasons.push(notice.onLastDate?'本次為週期最後服務日':'週期最後服務日：'+notice.lastDate);
  if(notice.expected!==null&&notice.completed!==notice.expected)reasons.push('完成趟數與預計不同');
  if(notice.otherUnfinished)reasons.push('另有 '+notice.otherUnfinished+' 趟尚未完成');
 }
 const fallback=()=>{
  if(!notice.confirmed&&!confirm(title+'\n'+progress+'\n本次確實是最後一趟嗎？')){
   return confirm('確定尚有後續照護，本次只完成一般照護？')?{kind:'not-final'}:{kind:'cancel'};
  }
  for(const [,text] of finalChecklistItems)if(!confirm(text+'？\n未確認可返回照護，暫存未完成。'))return {kind:'cancel'};
  return {kind:'checked',checklist:checklistEvidence()};
 };
 const dialog=el('dialog');dialog.id='final-visit-reminder';dialog.setAttribute('role','alertdialog');dialog.setAttribute('aria-labelledby','final-visit-title');dialog.setAttribute('aria-describedby','final-visit-description');
 const heading=el('h2',title);heading.id='final-visit-title';
 const detail=el('div');detail.id='final-visit-description';
 const reason=el('p',reasons.join('・'),'final-visit-reason');reason.hidden=!reasons.length;
 detail.append(el('p',progress,'final-visit-progress'),reason,el('p','最後離場檢點','final-visit-key'),el('p','確認每一項後，才可完成最後一趟歸檔。','final-visit-other'));
 const checks=finalChecklistItems.map(([key,text])=>checkboxRow(text));checks[0].row.classList.add('departure-key-check');
 const ack=el('button','全部確認・完成歸檔','final-visit-ack');ack.type='button';ack.disabled=true;
 const notFinal=el('button','本次尚非最後一趟・保存本次','departure-secondary');notFinal.type='button';
 const cancel=el('button','返回照護・先暫存','departure-secondary');cancel.type='button';
 const counter=el('p','已確認 0 / '+checks.length+' 項','departure-count');counter.setAttribute('aria-live','polite');
 for(const {check} of checks)check.addEventListener('change',()=>{const n=checks.filter(c=>c.check.checked).length;counter.textContent='已確認 '+n+' / '+checks.length+' 項';ack.disabled=n!==checks.length;});
 dialog.append(heading,detail,...checks.map(c=>c.row),counter,ack,notFinal,cancel);
 return openChoiceDialog(dialog,fallback,finish=>{
  ack.onclick=()=>{if(checks.every(c=>c.check.checked))finish({kind:'checked',checklist:checklistEvidence()});};
  notFinal.onclick=()=>{if(!notice.confirmed||confirm('系統判斷已達最後一趟，確定仍有後續照護？'))finish({kind:'not-final'});};
  cancel.onclick=()=>finish({kind:'cancel'});
 });
}
async function showAreaDeparture(pending,missing,nextText){
 const dialog=el('dialog');dialog.id='area-departure';dialog.setAttribute('aria-labelledby','area-departure-title');dialog.setAttribute('role','dialog');
 const heading=el('h2','離開前確認未完成區域');heading.id='area-departure-title';
 const checks=pending.map(v=>({v,...checkboxRow(v.areaName+' 已完成／本次無需照護')}));const confirmBtn=el('button','確認勾選區域並繼續','departure-primary');confirmBtn.type='button';confirmBtn.disabled=true;
 const draft=el('button','只暫存離開','departure-secondary');draft.type='button';const cancel=el('button','返回照護','departure-secondary');cancel.type='button';
 for(const {check} of checks)check.addEventListener('change',()=>{confirmBtn.disabled=!checks.some(c=>c.check.checked);});
 dialog.append(heading,el('p','已完成或本次無需照護的區域，可在此確認，不必切回填寫或產圖。未勾選的區域仍保留未完成。'),...checks.map(c=>c.row));
 if(missing.length)dialog.append(el('p','尚未還原：'+missing.join('、')+'，不會代為確認。'));
 dialog.append(confirmBtn,draft,cancel);
 return openChoiceDialog(dialog,()=>{
  if(!confirm('保存目前紀錄並'+nextText+'？'))return {kind:'cancel'};
  const selected=pending.filter(v=>confirm('「'+v.areaName+'」已完成或本次無需照護？')).map(v=>v.id);
  return selected.length?{kind:'confirm',ids:selected}:{kind:'draft'};
 },finish=>{confirmBtn.onclick=()=>{const ids=checks.filter(c=>c.check.checked).map(c=>c.v.id);if(ids.length)finish({kind:'confirm',ids});};draft.onclick=()=>finish({kind:'draft'});cancel.onclick=()=>finish({kind:'cancel'});});
}
async function saveCurrent(complete=false,force=false,manual=false,{deferFinalPrompt=false}={}){
 const ctx=E.context();if(!ctx)return null;
 if(!dirty&&!force&&!complete&&!manual&&working)return working;
 await E.settle();
 const startRev=E.revision(),snapshotDraft=E.capture(),photos=await E.photos();
 if(E.revision()!==startRev&&!complete){schedule();return working;}
 const f=await store.get('families',ctx.familyId),p=await store.get('periods',ctx.periodId);
 if(!f||!p)throw Error('找不到這趟照護的家庭或週期');
 const existing=await store.get('visits',ctx.id);
 if(existing&&working&&existing.revision!==working.revision)throw Error('另一個視窗已修改此趟次，請勿覆蓋');
 if(!existing&&(!working||working.id!==ctx.id))throw Error('找不到工作中的趟次');
 const visit=existing||working;verifyParents(visit,f,p);if(!sameVisitIdentity(visit,ctx))throw Error('工作區歸屬不一致，拒絕保存');verifyVisitTextIdentity(snapshotDraft,visit);
 if(E.revision()!==startRev){if(complete)throw Error('保存期間內容已變更，請重試');schedule();return working;}
 const unchanged=sameSnapshot(snapshotDraft,photos,existing);
 const newlyRendered=Object.keys(E.reports()).some(n=>!(existing?.reports?.[n] instanceof Blob));
 if(unchanged&&(completedReady(existing)||(!complete&&!manual&&!newlyRendered))){working=existing;dirty=false;E.restoreReports(existing.reports);return existing;}
 if(completedReady(existing)&&!complete)throw Error('已完成日誌有未確認修改；請先確認更正或保留原成品');
 let reports=E.reports(),holdCompletion=!!visit.finalChecklistPending,finalChecklist;
 if(!careComplete(visit)&&(complete||manual||(visit.outingId&&reportReady(reports)))){
  const notice=finalVisitReminder(p,await store.visitsFor(ctx.familyId,ctx.periodId),visit);
  if(notice){
   if(deferFinalPrompt||(holdCompletion&&!complete&&!manual))holdCompletion=true;
   else{
    const result=await showFinalVisitReminder(notice);
    holdCompletion=result.kind==='cancel';
    finalChecklist=result.checklist;
   }
  }else holdCompletion=false;
 }
 // Deferred checks retain all current content and rendered JPEGs as a draft.
 if(holdCompletion){complete=false;manual=false;}
 // Completed visits with changed content become pending-render, not falsely current.
 if(complete)reports=await E.renderAll();
 if(completedReady(existing)&&!reportReady(reports))throw Error('更正後的三頁尚未完整生成，原已歸檔成品保留');
 if(E.revision()!==startRev){if(complete)throw Error('生成期間內容已改變，請重試');schedule();return working;}
 const saved=await store.saveVisit(buildSnapshot({visit,family:f,period:p,draft:snapshotDraft,photos,reports,complete:complete||manual,holdCompletion,finalChecklist,...(ctx.outingId?{blockProgress:E.progress()}: {})}));
 working=saved;dirty=E.revision()!==startRev;
 if(dirty)schedule();else setStatus(saved.renderState==='pending-render'?'已本機歸檔・高清圖待補產生':saved.status==='completed'?'本機已歸檔':'本機草稿已保存');
 if(saved.outingId){areaRows=areaRows.map(v=>v.id===saved.id?{...saved,photos:undefined,reports:undefined}:v);refreshAreaBar();}
 await refreshPending();scheduleCloud();return saved;
}
async function run(fn){
 if(busy||E.busy()){notify('目前操作尚未完成，請稍候再試');return;}
 busy=true;clearTimeout(saveTimer);updateButtons();
 try{if(idleTask)await idleTask;E.freeze(true);await fn();}
 catch(e){displayError(e);}
 finally{E.freeze(false);busy=false;nameLocks();updateButtons();if(dirty&&E.context())schedule();refreshAreaBar();scheduleCloud();}
}
async function preserveBeforeSwitch(){
 if(E.context()){const saved=await saveCurrent(false,true);if(!saved||saved.id!==E.context().id)throw Error('尚未確認本次照護已保存');return saved;}
 if(await legacyUnassignedHasData())throw Error('舊版未歸戶暫存仍在，請先確認歸入正確的新單區趟次');
}
async function confirmOutstandingAreas(ctx,nextText){
 const saved=await saveCurrent(false,true,false,{deferFinalPrompt:true});if(!saved||saved.id!==ctx.id)throw Error('尚未安全暫存目前區域');
 const scope=await store.visitsFor(ctx.familyId,ctx.periodId),peers=scope.filter(v=>sameOuting(v,ctx));
 const pending=peers.filter(v=>!careComplete(v)),missing=ctx.outingAreas.filter(a=>!peers.some(v=>v.areaId===a.id)).map(a=>a.name);
 if(!pending.length&&!missing.length)return null;
 const choice=await showAreaDeparture(pending,missing,nextText);
 if(choice.kind==='cancel')return false;
 if(choice.kind==='draft')return true;
 const selected=pending.filter(v=>choice.ids.includes(v.id));
 if(selected.length!==choice.ids.length||!selected.length)throw Error('區域選擇已變更');
 const f=await store.get('families',ctx.familyId),p=await store.get('periods',ctx.periodId);
 if(!f||!p)throw Error('找不到對應家庭或週期');
 let checklist;
 const last=selected.at(-1);
 if(!missing.length&&selected.length===pending.length){
  const projected=scope.map(v=>selected.some(a=>a.id===v.id)&&v.id!==last.id?{...v,status:'completed',finalChecklistPending:false}:v);
  const notice=finalVisitReminder(p,projected,last);
  if(notice){
   const result=await showFinalVisitReminder(notice);
   if(result.kind==='cancel')return false;
   checklist=result.checklist;
  }
 }
 const snapshots=[];
 for(const index of selected){
  const v=await store.get('visits',index.id);
  if(!v||v.removedAt||v.revision!==index.revision||!sameVisitIdentity(v,index)||!sameOuting(v,ctx)||careComplete(v))throw Error('待確認區域已變更，原紀錄保留');
  snapshots.push(buildSnapshot({visit:v,family:f,period:p,draft:v.draft,photos:v.photos||{},reports:v.reports||{},complete:true,blockProgress:v.blockProgress,...(v.id===last.id&&checklist?{finalChecklist:checklist}:{})}));
 }
 const committed=await store.saveOutingConfirmations(snapshots,peers);
 const current=committed.find(v=>v.id===ctx.id);
 if(current){working=current;dirty=false;E.restoreReports(current.reports);}
 const byId=new Map(committed.map(v=>[v.id,v]));
 areaRows=areaRows.map(v=>byId.has(v.id)?{...byId.get(v.id),photos:undefined,reports:undefined}:v);
 await refreshPending();refreshAreaBar();scheduleCloud();return true;
}
async function confirmLeave(nextText){
 const ctx=E.context();if(!ctx)return true;
 let v=await store.get('visits',ctx.id);
 if(!v)throw Error('找不到目前照護紀錄');
 const identity=v.draft?.fields?.['i-h']||'目前家庭';
 if(completedReady(v)&&dirty)throw Error('已完成日誌有未確認的更動，請先確認更正或保留原成品');
 if(ctx.outingId){const result=await confirmOutstandingAreas(ctx,nextText);if(result!==null)return result;v=await store.get('visits',ctx.id);}
 const state=completedReady(v)?'已完成並歸檔':v.outingId&&careComplete(v)?'此區照護已完成，成品待補，本機資料保留':'尚未完成，將保存為本機暫存';
 const backup=v.syncState==='synced'&&!dirty?'已同步雲端':'本機保存後仍可繼續備份，不必等待同步';
 return confirm(identity+'｜'+v.date+' '+v.visitLabel+(v.areaName?'・'+v.areaName:'')+'\n'+state+'；'+backup+'。\n確定保存這一趟、清空工作區並'+nextText+'？');
}
async function restoreCompleted(){
 const ctx=E.context(),v=ctx&&await store.get('visits',ctx.id);
 if(!completedReady(v)||!confirm('確定放棄尚未確認的更動，恢復原本已歸檔日誌？'))return;
 await E.replace(v.draft,v.photos||{},v.reports);working=v;dirty=false;await render();notify('✓ 原成品已保留');
}
function refreshAreaBar(){
 const ctx=E.context();areaBar.hidden=!ctx?.outingId;
 if(!ctx?.outingId){areaBar.replaceChildren();return;}
 const previousScroll=areaBar.querySelector('.area-tabs')?.scrollLeft||0;
 const rows=areaRows.filter(v=>sameOuting(v,ctx)),byArea=new Map(rows.map(v=>[v.areaId,v]));
 const current=working?.id===ctx.id?working:null;
 const states=E.progress(),activeDone=!!current&&!current.finalChecklistPending&&(current.status==='completed'||reportReady(E.reports()));
 const finished=ctx.outingAreas.filter(a=>a.id===ctx.areaId?activeDone:careComplete(byArea.get(a.id)||{})).length;
 const heading=el('div','','area-header');heading.append(el('strong','本次區域照護'),el('span','已完成 '+finished+' / '+ctx.outingAreas.length+' 區'));
 const tabs=el('div','','area-tabs');
 for(const a of ctx.outingAreas){
  const v=byArea.get(a.id),active=a.id===ctx.areaId,done=active?activeDone:!!v&&careComplete(v);
  const b=el('button','','area-tab');b.type='button';b.dataset.areaId=a.id;b.dataset.missing=String(!v&&!active);b.disabled=busy||(!v&&!active);
  b.setAttribute('aria-pressed',String(active));b.setAttribute('aria-label',a.name+(done?'，照護已完成':'，照護未完成'));
  b.append(el('span',a.name+(done?' ✓':'')+(v||active?'':'・待還原'),'area-tab-name'));
  const strip=el('span','','area-strip');
  const progress=active&&!(sealed()&&current?.archiveMode==='report-only')?states:(v?.blockProgress||Array(6).fill('pending'));
  areaLabels.forEach((label,i)=>{const block=el('span','','area-segment');block.dataset.state=progress[i]||'pending';block.title=label+'：'+({pending:'尚未記錄',editing:'編輯中',rendered:'已輸出'}[block.dataset.state]);strip.append(block);});
  b.append(strip);if(!active&&v)b.onclick=()=>run(()=>switchArea(v));tabs.append(b);
 }
 const note=el('div',ctx.areaName+'｜'+(activeDone?'照護已完成'+(reportReady(E.reports())?'・三頁已輸出':'・成品可稍後補輸出'):'照護進行中'),'area-note');
 areaBar.replaceChildren(heading,tabs,note);tabs.scrollLeft=previousScroll;
 manualComplete.hidden=activeDone||sealed();manualComplete.disabled=busy;
}
async function switchArea(target){
 const ctx=E.context();if(!ctx?.outingId||!sameOuting(ctx,target)||target.id===ctx.id)throw Error('只能切換本次到府的區域');
 const saved=await preserveBeforeSwitch();if(!saved||!sameVisitIdentity(saved,ctx))throw Error('目前區域未安全保存');
 const latest=await store.get('visits',target.id);if(!latest||!sameVisitIdentity(latest,target)||!sameOuting(ctx,latest))throw Error('找不到正確區域紀錄');
 const d=structuredClone(latest.draft);d.archiveContext=contextFor(latest);
 await E.replace(d,latest.photos||{},latest.reports||{});working=latest;dirty=false;nameLocks();await render();E.jump('food');notify('✓ 已切換至 '+latest.areaName);
}
async function confirmArea(){
 const ctx=E.context();if(!ctx?.outingId||sealed())return;
 if(!confirm('確認「'+ctx.areaName+'」已完成本次照護？不必填滿所有區塊，成品可稍後補輸出。'))return;
 const saved=await saveCurrent(false,true,true);if(!saved||saved.id!==ctx.id)throw Error('區域尚未安全保存');
 await render();if(!careComplete(saved)){notify('離場檢點尚未完成・已暫存');return;}notify('✓ '+ctx.areaName+' 照護已確認完成');
}
async function startOuting(f,p,date,label){
 if(E.context()){
  const ctx=E.context();if(ctx.familyId!==f.id||ctx.periodId!==p.id)throw Error('不能跨家庭建立趟次');
  if(!await confirmLeave('開始下一趟'))return;await preserveBeforeSwitch();
 }else if(await legacyUnassignedHasData())throw Error('目前有未歸屬暫存，請先使用單區模式歸檔，避免混入多區');
 const zones=newOuting(f.id,p.id,date,label,f.areas);
 const rows=await store.saveOuting(zones.map(v=>buildSnapshot({visit:v,family:f,period:p,draft:emptyDraft(f,v),blockProgress:Array(6).fill('pending')})));
 const first=rows[0];await E.replace(first.draft,{},{});working=first;dirty=false;selectedFamily=f.id;selectedPeriod=p.id;nameLocks();await render();E.jump('food');notify('✓ 已建立 '+rows.length+' 個區域，可自由切換');
}
async function startVisit(f,p,date,label,adopt){
 const visit=newVisit(f.id,p.id,date,label);verifyParents(visit,f,p);
 if(E.context()){
   const ctx=E.context();if(ctx.familyId!==f.id||ctx.periodId!==p.id)throw Error('請先保存並切換家庭，不能跨家庭建立趟次');
   if(!await confirmLeave('開始下一趟'))return;
   await preserveBeforeSwitch();
 }
 else if(await legacyUnassignedHasData()){
   if(!adopt)throw Error('請先確認是否將目前未歸屬暫存帶入新趟次');
   if(!confirm('將目前暫存（包含照片）歸入「'+f.name+'」'+date+' '+label+'？'))return;
   // Archive first; a failure before context binding cannot remove the old buffer.
   const d=E.capture(),photos=await E.photos();
   d.fields['i-h']=f.name;d.fields['i-pets']=activeNames(f).join('、');d.archiveContext=contextFor(visit);
   working=await store.saveVisit(buildSnapshot({visit,family:f,period:p,draft:d,photos}));
   await E.replace(d,photos,{});dirty=false;selectedFamily=f.id;selectedPeriod=p.id;nameLocks();await render();setStatus('已帶入暫存・本機草稿已保存');notify('✓ 本次照護已建立，暫存已帶入');E.jump('food');return;
 }
 const d=emptyDraft(f,visit);working=await store.saveVisit(buildSnapshot({visit,family:f,period:p,draft:d}));
 await E.replace(d,{},{});dirty=false;selectedFamily=f.id;selectedPeriod=p.id;nameLocks();await render();setStatus('新趟次已建立・本機草稿已保存');notify('✓ 本次照護已建立，可以開始填寫');E.jump('food');
}
async function openVisit(v){
 if(!v.outingId&&v.archiveMode==='report-only'&&v.status==='completed'&&v.renderState==='ready')throw Error('此日誌已封存，請直接查閱高清圖，不需重新渲染');
 if(E.context()?.id===v.id){E.jump(sealed()?'basic':'food');return;}
 if(E.context())throw Error('請先保存目前趟次，再開啟其他照護紀錄');
 await preserveBeforeSwitch();
 const latest=await store.get('visits',v.id);if(!latest||latest.removedAt||!sameVisitIdentity(latest,v))throw Error('找不到正確趟次');
 const d=structuredClone(latest.draft);d.archiveContext=contextFor(latest);
 await E.replace(d,latest.photos,latest.reports);working=latest;dirty=false;selectedFamily=v.familyId;selectedPeriod=v.periodId;nameLocks();await render();setStatus(latest.status==='completed'?'已開啟歷史紀錄，可修改後重新完成':'已開啟本機草稿');if(!sealed())E.jump('food');
}
async function changePeriodRemoved(period,remove){
 assertSetup();
 if(cloudActive||engine?.running)throw Error('請等待目前同步結束，再操作');
 const f=await store.get('families',period.familyId);
 if(!f||selectedFamily!==period.familyId)throw Error('目前家庭與週期不符');
 const detail=remove?'僅在本機移除這個週期，不刪除原始趟次或 Google Drive 備份。先前移除的趟次仍可在恢復週期後單獨恢復。':'恢復後重新列出此週期；原本已移除的趟次不會自動恢復。';
 if(!confirm(f.name+'｜'+periodTitle(period)+'\n'+detail+'\n確定'+(remove?'移除':'恢復')+'此照護週期？'))return;
 await store.setPeriodRemoved(period,remove);
 selectedPeriod=remove?'':period.id;await render();
 if(remove)document.getElementById('archive-removed-periods')?.setAttribute('open','');
 notify(remove?'✓ 誤建週期已移除，可恢復':'✓ 照護週期已恢復');
}
async function changeRemoved(rows,remove){
 if(E.context())throw Error('請先保存並切換家庭，再管理誤建紀錄');
 if(cloudActive||engine?.running)throw Error('請等待目前同步結束，再操作');
 const first=rows[0],family=await store.get('families',first.familyId);
 const target=(family?.name||'家庭')+'｜'+first.date+' '+first.visitLabel+(first.outingId?'｜'+rows.map(v=>v.areaName).join('、'):'');
 const detail=remove?'移除後不計入照護進度、不再備份；原資料可在本機「已移除紀錄」恢復。已存在的 Drive 備份不會被刪除。':'恢復後重新列入照護進度與備份。';
 if(!confirm(target+'\n共 '+rows.length+' 份日誌。\n'+detail+'\n確定'+(remove?'移除這一趟':'恢復這一趟')+'？'))return;
 await store.setRemoved(rows,remove);await render();
 document.getElementById(remove?'archive-removed-list':'archive-visit-list')?.setAttribute('open','');
 notify(remove?'✓ 誤建紀錄已移除，可恢復':'✓ 照護紀錄已恢復');
}
async function next(){
 if(!E.context()){selectedFamily='';selectedPeriod='';await render();return;}
 if(!await confirmLeave('選擇下一戶'))return;
 await preserveBeforeSwitch();await E.replace(emptyDraft(),{},{});working=null;dirty=false;selectedFamily='';selectedPeriod='';setupHasCare=false;nameLocks();await render();setStatus('上一戶已保留；請選擇下一個家庭');notify('✓ 上一趟已保留，現在可選擇下一戶');
}
async function finish(){
 const ctx=E.context();if(!ctx)throw Error('請先建立家庭、週期與趟次');
 if(E.observationIssues().length){E.jump('health');throw Error(E.observationIssues().join('；'));}
 if(Object.keys(E.capture().legacyHealth||{}).some(k=>['energy','appetite','mood'].includes(k)))throw Error('請先確認舊版星等觀察');
 // Already finished journals are not silently regenerated or overwritten.
 if(sealed())return;
 if(completedReady()){if(!confirm('本次已完成歸檔。確定使用目前更動重新產生三頁成品？原成品會保留至新三頁全部成功。'))return;await E.flushWorkingDraft();}
 else{const first=await saveCurrent(false,true,false,{deferFinalPrompt:true});if(!first)throw Error('未能保存照護草稿');}
 const saved=await saveCurrent(true,true);
 await render();if(!saved||!careComplete(saved)){notify('離場檢點尚未完成・已暫存');return;}setStatus(reportReady(saved.reports)?'本次照護已完成・三頁高清圖已本機歸檔':'照護資料已歸檔・高清圖待補產生','🟠');notify(reportReady(saved.reports)?'✓ 本次照護已保存，三張高清圖已歸檔':'照護已保存，高清圖待補產生',!reportReady(saved.reports));
}
// Read-only viewer uses its own object URL. It never changes or regenerates saved JPEGs.
function openReportZoom(blob,title,opener){
 if(document.getElementById('archive-report-zoom'))return;
 const dialog=el('dialog');dialog.id='archive-report-zoom';dialog.setAttribute('aria-label',title+'・高清原圖');
 const head=el('header','','report-zoom-head'),heading=el('strong',title),close=el('button','關閉 ×','report-zoom-close');close.type='button';close.setAttribute('aria-label','關閉大圖');
 head.append(heading,close);
 const stage=el('div','','report-zoom-stage');stage.setAttribute('aria-label','雙指縮放、單指拖移原圖');
 const img=el('img');img.alt=title;img.draggable=false;const imageUrl=URL.createObjectURL(blob);
 const loading=el('p','原圖載入中…','report-zoom-loading');stage.append(img,loading);
 const foot=el('footer','','report-zoom-foot'),hint=el('span','雙指縮放・單指拖移','report-zoom-hint');
 const controls=el('div','','report-zoom-controls'),minus=el('button','−'),plus=el('button','＋'),reset=el('button','還原'),value=el('span','100%','report-zoom-percent');
 for(const [b,label] of [[minus,'縮小'],[plus,'放大'],[reset,'還原大小與位置']]){b.type='button';b.setAttribute('aria-label',label);b.disabled=true;}
 controls.append(minus,value,plus,reset);foot.append(hint,controls);dialog.append(head,stage,foot);
 let ready=false,scale=1,x=0,y=0,w=0,h=0,viewW=0,viewH=0,closed=false,gestureMoved=false,down=null,lastTap=null,resize=null;
 const pointers=new Map(),maxScale=8;
 const clamp=(v,low,high)=>Math.max(low,Math.min(high,v));
 const setPosition=()=>{
  if(!ready)return;
  const dw=w*scale,dh=h*scale;
  x=dw<=viewW?(viewW-dw)/2:clamp(x,viewW-dw,0);
  y=dh<=viewH?(viewH-dh)/2:clamp(y,viewH-dh,0);
  img.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
  value.textContent=Math.round(scale*100)+'%';minus.disabled=scale<=1;plus.disabled=scale>=maxScale;reset.disabled=scale===1&&Math.abs(y-(h<=viewH?(viewH-h)/2:0))<.5;
 };
 const layout=(initial=false)=>{
  if(!ready)return;
  const oldW=w,oldH=h,oldX=x,oldY=y,oldVW=viewW,oldVH=viewH;
  viewW=stage.clientWidth;viewH=stage.clientHeight;if(!viewW||!viewH)return;
  // Start at screen width (or natural width). Long reports can be dragged immediately.
  w=Math.min(viewW,img.naturalWidth);h=w*img.naturalHeight/img.naturalWidth;
  img.style.width=w+'px';img.style.height=h+'px';
  if(initial||!oldW){scale=1;x=(viewW-w)/2;y=0;}
  else{x=viewW/2-(oldVW/2-oldX)*w/oldW;y=viewH/2-(oldVH/2-oldY)*h/oldH;}
  setPosition();
 };
 const point=e=>{const r=stage.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};};
 const center=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
 const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
 const zoomAt=(next,from,to=from)=>{
  if(!ready)return;
  const target=clamp(next,1,maxScale),ratio=target/scale;
  x=to.x-(from.x-x)*ratio;y=to.y-(from.y-y)*ratio;scale=target;setPosition();
 };
 const viewportCenter=()=>({x:viewW/2,y:viewH/2});
 const toggleAt=p=>{if(scale>1){scale=1;x=0;y=0;setPosition();}else zoomAt(2.5,p);};
 // Android may suppress a compatibility click immediately after a touch drag.
 // Handle a real short touch on controls directly and ignore its duplicate click.
 const control=(button,action)=>{
  let start=null,lastTouch=-Infinity;
  button.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'&&!button.disabled)start={id:e.pointerId,x:e.clientX,y:e.clientY};});
  button.addEventListener('pointercancel',()=>start=null);
  button.addEventListener('pointerup',e=>{
   if(e.pointerType!=='touch'||!start||start.id!==e.pointerId)return;
   const p=start;start=null;const r=button.getBoundingClientRect();
   if(button.disabled||Math.hypot(e.clientX-p.x,e.clientY-p.y)>14||e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)return;
   lastTouch=performance.now();e.preventDefault();action();
  });
  button.addEventListener('click',e=>{if(performance.now()-lastTouch<800&&(e.pointerType==='touch'||e.sourceCapabilities?.firesTouchEvents||e.detail!==0))return;if(!button.disabled)action();});
 };
 control(minus,()=>zoomAt(scale/1.5,viewportCenter()));control(plus,()=>zoomAt(scale*1.5,viewportCenter()));
 control(reset,()=>{scale=1;x=0;y=0;setPosition();});
 control(close,()=>dialog.close());
 stage.addEventListener('pointerdown',e=>{
  if(!ready||(e.pointerType==='mouse'&&e.button!==0)||pointers.size>=2)return;
  e.preventDefault();const p=point(e);
  if(!pointers.size){down={p,time:performance.now(),id:e.pointerId};gestureMoved=false;}
  else{gestureMoved=true;lastTap=null;}
  pointers.set(e.pointerId,p);try{stage.setPointerCapture(e.pointerId);}catch{}
 });
 stage.addEventListener('pointermove',e=>{
  if(!pointers.has(e.pointerId))return;
  e.preventDefault();const before=[...pointers.values()],old=pointers.get(e.pointerId),p=point(e);
  if(down&&distance(down.p,p)>7)gestureMoved=true;
  pointers.set(e.pointerId,p);
  if(pointers.size===2){const after=[...pointers.values()],d=distance(before[0],before[1]);if(d>1)zoomAt(scale*distance(after[0],after[1])/d,center(before[0],before[1]),center(after[0],after[1]));gestureMoved=true;}
  else{x+=p.x-old.x;y+=p.y-old.y;setPosition();}
 });
 const end=e=>{
  if(!pointers.has(e.pointerId))return;
  const p=point(e),wasTap=e.type==='pointerup'&&pointers.size===1&&!gestureMoved&&down?.id===e.pointerId&&performance.now()-down.time<300&&distance(p,down.p)<8;
  pointers.delete(e.pointerId);if(stage.hasPointerCapture(e.pointerId))stage.releasePointerCapture(e.pointerId);
  if(wasTap){const now=performance.now();if(lastTap&&now-lastTap.time<330&&distance(lastTap.p,p)<30){toggleAt(p);lastTap=null;}else lastTap={p,time:now};}
  else if(e.type!=='pointerup'||gestureMoved)lastTap=null;
  if(!pointers.size)down=null;
 };
 for(const type of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(type,end);
 stage.addEventListener('wheel',e=>{if(!ready)return;e.preventDefault();if(e.ctrlKey||e.metaKey)zoomAt(scale*Math.exp(-e.deltaY*.003),point(e));else{x-=e.deltaX;y-=e.deltaY;setPosition();}},{passive:false});
 dialog.addEventListener('keydown',e=>{
  if(!ready||e.target instanceof HTMLButtonElement)return;
  if(e.key==='+'||e.key==='='){e.preventDefault();zoomAt(scale*1.5,viewportCenter());}
  else if(e.key==='-'){e.preventDefault();zoomAt(scale/1.5,viewportCenter());}
  else if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();x+=e.key==='ArrowLeft'?80:e.key==='ArrowRight'?-80:0;y+=e.key==='ArrowUp'?80:e.key==='ArrowDown'?-80:0;setPosition();}
 });
 const cleanup=()=>{
  if(closed)return;closed=true;resize?.disconnect();URL.revokeObjectURL(imageUrl);dialog.remove();document.documentElement.classList.remove('report-zoom-open');
  if(opener?.isConnected)opener.focus({preventScroll:true});
 };
 dialog.addEventListener('close',cleanup,{once:true});
 // Keep the archive underneath at exactly the same scroll position.
 document.body.append(dialog);document.documentElement.classList.add('report-zoom-open');
 try{dialog.showModal();close.focus({preventScroll:true});}catch{cleanup();return;}
 img.addEventListener('load',()=>{if(closed||!img.naturalWidth)return;ready=true;loading.hidden=true;layout(true);if(typeof ResizeObserver==='function'){resize=new ResizeObserver(()=>{if(!closed&&(viewW!==stage.clientWidth||viewH!==stage.clientHeight))layout();});resize.observe(stage);}},{once:true});
 img.addEventListener('error',()=>{if(!closed)loading.textContent='無法開啟原圖，請關閉後重試。';},{once:true});
 img.src=imageUrl;
}
function renderReports(v,container){
 urls.forEach(u=>URL.revokeObjectURL(u));urls=[];
 content.querySelectorAll('[data-history-viewer],[data-current-report]').forEach(n=>{if(n!==container)n.replaceChildren();});
 const current=container.hasAttribute('data-current-report'),name=archivedReportName(v);
 container.classList.add('archive-report-viewer');
 const top=line(el('strong',current?'本次已保存的成品':'歷史原圖｜唯讀查閱','archive-viewer-title'));
 const close=el('button','關閉預覽','archive-button');close.type='button';close.onclick=()=>{urls.forEach(u=>URL.revokeObjectURL(u));urls=[];container.replaceChildren();};top.append(close);
 container.prepend(top,cap((v.draft?.fields?.['i-h']||'家庭')+' · '+v.date+(v.visitLabel?' '+v.visitLabel:'')+(v.areaName?' · '+v.areaName:'')+(name?' · '+name:'')));
 if(!current)container.append(cap('查閱原圖不會開啟或切換照護工作區。'));
 for(let n=1;n<=3;n++){
   const blob=v.reports?.[n];if(!(blob instanceof Blob)){container.append(cap('第 '+n+' 頁尚未產生'));continue;}
   const url=URL.createObjectURL(blob);urls.push(url);const details=el('details');details.append(el('summary','第 '+n+' 頁高清日誌・'+formatMB(blob.size)));
   const image=el('img','','archive-report');image.loading='lazy';image.src=url;image.alt='第 '+n+' 頁照護日誌';
   const zoom=el('button','','archive-report-zoom-trigger');zoom.type='button';zoom.setAttribute('aria-label','放大第 '+n+' 頁高清日誌');zoom.append(image,el('span','點擊放大','archive-report-zoom-hint'));zoom.onclick=()=>openReportZoom(blob,image.alt,zoom);
   const a=el('a','下載高清圖');a.href=url;a.download='[ㄌㄌ照護]_'+v.date+(v.areaName?'_'+v.areaName:'')+'_0'+n+'.jpg';details.append(zoom,a);container.append(details);
 }
}
function periodCalendar(today){
 const range={start:today,end:today},selected=new Set();
 const container=el('div','','period-calendar');
 const title=el('strong'),summary=cap(''),grid=el('div','','period-days'),modeRow=el('div','','period-mode');
 summary.setAttribute('aria-live','polite');
 let month=new Date(today+'T12:00:00'),anchor='',mode='range';
 month.setDate(1);
 function control(text,label,action){
  const b=el('button',text);b.type='button';b.setAttribute('aria-label',label);b.onclick=action;return b;
 }
 function switchMode(next){if(mode===next)return;mode=next;anchor='';paint();}
 const rangeBtn=control('連續日期','連續日期',()=>switchMode('range')),datesBtn=control('指定日期','指定日期',()=>switchMode('dates'));
 modeRow.append(rangeBtn,datesBtn);
 function dates(){return [...selected].sort();}
 function paint(){
  const year=month.getFullYear(),m=month.getMonth(),list=dates();
  title.textContent=year+' 年 '+(m+1)+' 月';
  rangeBtn.setAttribute('aria-pressed',String(mode==='range'));datesBtn.setAttribute('aria-pressed',String(mode==='dates'));
  summary.textContent=mode==='dates'?(list.length?'已選 '+list.length+' 天：'+list.map(d=>d.slice(5).replace('-','/')).join('、'):'逐一點選服務日期，可跨月、再點取消'):(range.start===range.end?range.start:range.start+' 至 '+range.end)+'｜'+(anchor?'再點結束日，單日可直接建立':'點起日，再點迄日');
  grid.replaceChildren();
  for(const day of '日一二三四五六')grid.append(el('small',day));
  for(let n=0;n<month.getDay();n++)grid.append(el('span'));
  for(let day=1;day<=new Date(year,m+1,0).getDate();day++){
   const iso=[year,String(m+1).padStart(2,'0'),String(day).padStart(2,'0')].join('-');
   const cell=control(String(day),iso,()=>{
    if(mode==='dates'){if(selected.has(iso))selected.delete(iso);else selected.add(iso);}
    else if(anchor){[range.start,range.end]=[anchor,iso].sort();anchor='';}
    else{range.start=range.end=anchor=iso;}
    paint();grid.querySelector('[aria-label="'+iso+'"]').focus({preventScroll:true});
   });
   cell.setAttribute('aria-pressed',String(mode==='dates'?selected.has(iso):range.start<=iso&&iso<=range.end));
   if(iso===today)cell.setAttribute('aria-current','date');grid.append(cell);
  }
 }
 const step=offset=>{month.setMonth(month.getMonth()+offset);paint();};
 const header=line(control('‹','上個月',()=>step(-1)),title,control('›','下個月',()=>step(1)));
 container.append(modeRow,header,grid,summary);paint();
 return {container,range,serviceDates:()=>mode==='dates'?dates():undefined};
}
function periodTitle(p){return p.start+(p.end!==p.start?' 至 '+p.end:'')+(p.serviceDates?'（指定 '+p.serviceDates.length+' 天）':'');}
function periodDetail(p){return (p.expectedVisits?'共 '+p.expectedVisits+' 趟':'總趟次未指定')+(p.serviceDates?'｜服務日期：'+p.serviceDates.map(d=>d.slice(5).replace('-','/')).join('、'):'');}
function defaultVisitDate(p){const today=localDate();return periodAllowsDate(p,today)?today:p.serviceDates?'':p.start;}
function suggestedVisitLabel(date){
 if(date!==localDate())return '';
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Taipei',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
 return hour<11?'早':hour<17?'中':'晚';
}
function historyLabel(g,ordinals=new Map()){
 const label=g.visitLabel||'不指定時段';
 const created=g.createdAt&&Number.isFinite(Date.parse(g.createdAt))?new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(g.createdAt)):'';
 const explicit=g.records?.length===1?String(g.records[0].draft?.fields?.['i-report-name']??'').trim():'';
 return label+(explicit&&explicit!==label?'・'+explicit:'')+(ordinals.has(g.key)?'・第 '+ordinals.get(g.key)+' 趟':'')+(created?'・建檔 '+created:'');
}
function archivedReportName(v){
 const fields=v?.draft?.fields||{};return [fields['i-report-name'],v?.draft?.reportNamePolicy==='area-first'?v?.areaName:'',fields['i-pets'],fields['i-h']].map(x=>String(x??'').trim()).find(Boolean)||'';
}
function reportNameCaption(v){
 const name=archivedReportName(v);
 return name?cap('日誌抬頭：'+name):null;
}
function historyProgress(g){
 return g.expected>1?g.completed+' / '+g.expected+' 區完成・'+g.outputReady+' 區已輸出':(g.completed?'已完成':'尚未完成')+'・'+(g.outputReady?'高清圖備妥':'高清圖待補');
}
function historyResume(g){
 const v=g.records.find(r=>r.id===g.resumeId);
 return v?button('繼續照護'+(v.areaName?'・'+v.areaName:''),()=>openVisit(v),true):null;
}
function todayHistory(f,periods,visits){
 const {todayIncomplete}=historyByDate(visits,{familyId:f.id}),ordinals=historyOrdinals(visits);
 if(!todayIncomplete.length)return null;
 const panel=card(el('strong','今日尚未完成的照護'),cap('請選擇原趟次繼續；不會自動建立或開啟日誌。'));
 panel.id='archive-today-incomplete';
 for(const g of todayIncomplete){
  const p=periods.find(p=>p.id===g.periodId),d=card(el('strong',g.date+'・'+historyLabel(g,ordinals)),cap(historyProgress(g)));
  d.dataset.outingKey=g.key;
  if(p)d.append(cap('週期：'+periodTitle(p)));
  const resume=historyResume(g);
  if(resume&&p){
   d.append(resume,button('前往此週期管理紀錄',async()=>{assertSetup();selectedPeriod=p.id;await render();}));
  }
  else d.append(cap('部分區域或週期尚未還原，請先確認紀錄。'));
  panel.append(d);
 }
 return panel;
}
// The selected period always exposes unfinished visits, even if their date is not today.
function periodIncompletePanel(f,p,visits,familyVisits){
 const {incomplete}=historyByDate(visits,{familyId:f.id,periodId:p.id}),ordinals=historyOrdinals(familyVisits);
 if(!incomplete.length)return null;
 const panel=card(el('strong','尚未完成的照護（'+incomplete.length+' 趟）'),cap('直接續編或移除誤建／取消的趟次，不必打開歷史檔案。'));panel.classList.add('archive-incomplete-panel');
 panel.id='archive-period-incomplete';
 for(const g of [...incomplete].sort((a,b)=>a.date.localeCompare(b.date)||a.createdAt.localeCompare(b.createdAt)||a.key.localeCompare(b.key))){
  const d=card(el('strong',g.date+'・'+historyLabel(g,ordinals)),cap(historyProgress(g)));d.classList.add('archive-visit-card');d.dataset.outingKey=g.key;
  for(const v of g.records){
   const row=el('div','','archive-health-item');row.dataset.resumeVisit=v.id;
   const done=careComplete(v);row.append(el('strong',v.areaName||'本趟照護'),recordState(v));
   const name=reportNameCaption(v);if(name)row.append(name);
   if(!done)row.append(button('繼續照護'+(v.areaName?'・'+v.areaName:''),()=>openVisit(v),v.id===g.resumeId));
   d.append(row);
  }
   const remove=removalButton(g);
  if(remove)d.append(line(remove));
  else d.append(cap('部分區域尚未還原，請先確認原紀錄。'));
  panel.append(d);
 }
 return panel;
}
// Read-only, lazy family-wide timeline. No changes to capture, archive or sync.
function healthHistoryPanel(f,visits,periods){
 const panel=el('details','','archive-card');panel.id='archive-health-history';
 panel.append(el('summary','毛寶健康觀察歷程'));
 const body=el('div');panel.append(body);
 let ready=false;
 panel.addEventListener('toggle',()=>{
  if(!panel.open||ready)return;ready=true;
  const model=healthHistory(f,visits),ordinals=historyOrdinals(visits),byVisit=new Map(visits.map(v=>[v.id,v])),byPeriod=new Map(periods.map(p=>[p.id,p]));
  body.append(cap('跨照護週期，僅顯示已完成且未移除的本機日誌。未完成草稿不納入，沒有個別紀錄不代表狀態正常。'),cap('已完成 '+model.completedJournals+' 份日誌・有健康內容 '+model.recordedJournals+' 份・未記錄健康 '+model.unrecordedJournals+' 份'));
  const dimensions=[['energy','精神活力'],['mood','心情與互動'],['appetite','食慾狀態']];
  function rowCard(row,pet=null){
   const v=byVisit.get(row.visitId),d=card(el('strong',row.date+'・'+historyLabel({visitLabel:row.visitLabel,createdAt:row.createdAt,key:row.outingId||row.visitId},ordinals)+(row.areaName?'・'+row.areaName:'')));
   d.dataset.healthVisit=row.visitId;const name=reportNameCaption(v);if(name)d.append(name);
   const p=byPeriod.get(row.periodId);
   if(p)d.append(cap('週期：'+periodTitle(p)));
   if(pet){
    for(const [key,label] of dimensions){
     const items=row.items.filter(i=>i.kind==='observation'&&i.key===key);
     if(!items.length)d.append(cap(label+'：未記錄'));
    }
   }
   for(const item of row.items){
    const label=item.label+(item.value?'：'+item.value:''),wrap=el('div','','archive-health-item');
    wrap.append(el('strong',label));
    if(item.note)wrap.append(el('div',item.note));
    if(pet&&item.recordedName&&item.recordedName!==pet.name)wrap.append(cap('原紀錄名稱：'+item.recordedName));
    if(item.reason)wrap.append(cap((item.names?.length?item.names.join('、')+'｜':'')+item.reason));
    if(item.follow&&item.kind!=='follow')wrap.append(el('div','⚑ 持續留意','archive-flag'));
    d.append(wrap);
   }
   if(v){
    const viewer=el('div');viewer.dataset.historyViewer='true';
    d.append(button('查閱原始高清圖',async()=>{
     const latest=await store.get('visits',v.id);if(!latest||latest.removedAt||!sameVisitIdentity(latest,v))throw Error('找不到正確趟次');
     content.querySelectorAll('[data-history-viewer],[data-current-report]').forEach(n=>n.replaceChildren());renderReports(latest,viewer);
    }),viewer);
   }
   return d;
  }
  function section(label,rows,pet=null,kind=''){
   const sec=el('details','','archive-card');sec.dataset.healthSection=kind;
   if(pet)sec.dataset.healthPet=pet.petId;
   sec.append(el('summary',label+'（'+rows.length+' 份日誌）'));
   if(!rows.length)sec.append(cap('目前沒有可歸屬的紀錄；未記錄不等於沒有異常。'));
   else sec.addEventListener('toggle',()=>{
    if(!sec.open||sec.dataset.loaded)return;sec.dataset.loaded='true';
    for(const row of rows)sec.append(rowCard(row,pet));
   });
   body.append(sec);
  }
  for(const pet of model.pets.filter(p=>p.active||p.rows.length))section(pet.name+(pet.active?'':'（歷史毛寶）'),pet.rows,pet,'pet');
  section('整體／共用觀察（不推定個別）',model.shared,null,'shared');
  section('歸屬待確認',model.unknown,null,'unknown');
 });
 return panel;
}
// Read-only family-wide excretion timeline, separated by actual care area.
function excretionHistoryPanel(f,visits,periods){
 const panel=el('details','','archive-card');panel.id='archive-excretion-history';
 panel.append(el('summary','排泄觀察歷程'));const body=el('div');panel.append(body);
 const dimensions={moist:'水分',color:'色澤',amount:'份量',shape:'型態'};
 const quantity=(q,unit)=>q.kind==='exact'?q.raw+' '+unit:q.kind==='text'?q.raw:'數量未記錄';
 function section(row,area,byVisit,byPeriod,ordinals){
  const d=card(el('strong',row.date+'・'+historyLabel({visitLabel:row.visitLabel,createdAt:row.createdAt,key:row.outingId||row.visitId},ordinals)));
  d.dataset.excretionVisit=row.visitId;const name=reportNameCaption(byVisit.get(row.visitId));if(name)d.append(name);
  const p=byPeriod.get(row.periodId);if(p)d.append(cap('週期：'+periodTitle(p)));
  if(row.areaName&&row.areaName!==area.name)d.append(cap('原區域名稱：'+row.areaName));
  if(!row.hasData)d.append(cap('此份日誌未記錄排泄；不等於零。'));
  else{
   if(row.stool.length){
    const stools=el('div','','archive-health-item');stools.append(el('strong','便便'));
    for(const [i,g] of row.stool.entries()){
     const block=card(el('strong',(row.stool.length>1?'第 '+(i+1)+' 組・':'')+quantity(g.quantity,'份')));
     if(g.legacyLocation)block.append(cap('原紀錄位置：'+g.legacyLocation));
     for(const [j,st] of g.states.entries()){
      const values=Object.entries(st.tags).filter(([,value])=>value).map(([key,value])=>(dimensions[key]?dimensions[key]+'：':'')+value);
      if(g.states.length>1)block.append(el('div','狀態 '+(j+1)+(values.length?'｜'+values.join('、'):'')));else if(values.length)block.append(el('div',values.join('、')));
      if(st.note)block.append(el('div',st.note));
     }
     if(g.note)block.append(el('div','補充：'+g.note));
     stools.append(block);
    }
    d.append(stools);
   }
   if(row.urine.length){
    const urine=el('div','','archive-health-item');urine.append(el('strong','尿塊'));
    for(const [i,g] of row.urine.entries())urine.append(cap((row.urine.length>1?'第 '+(i+1)+' 組・':'')+quantity(g.quantity,'塊')+(g.sizes.length?'｜大小：'+g.sizes.join('、'):'')));
    d.append(urine);
   }
   if(row.note)d.append(el('div','排泄補充：'+row.note,'archive-health-item'));
   if(row.legacy)d.append(el('div','原排泄觀察：'+row.legacy,'archive-health-item'));
   if(row.followReasons.length)d.append(el('div','⚑ 持續留意：'+row.followReasons.join('、'),'archive-flag'));
  }
  if(row.maintenance?.length)d.append(el('div','✅ 清潔維護：'+row.maintenance.join('、'),'archive-health-item'));
  const v=byVisit.get(row.visitId);
  if(v){const viewer=el('div');viewer.dataset.historyViewer='true';
   d.append(button('查閱原始高清圖',async()=>{
    const latest=await store.get('visits',v.id);if(!latest||latest.removedAt||!sameVisitIdentity(latest,v))throw Error('找不到正確趟次');
    content.querySelectorAll('[data-history-viewer],[data-current-report]').forEach(n=>n.replaceChildren());renderReports(latest,viewer);
   }),viewer);
  }
  return d;
 }
 let ready=false;panel.addEventListener('toggle',()=>{
  if(!panel.open||ready)return;ready=true;
  const model=excretionHistory(f,visits),ordinals=historyOrdinals(visits),byVisit=new Map(visits.map(v=>[v.id,v])),byPeriod=new Map(periods.map(p=>[p.id,p]));
  body.append(cap('跨照護週期，僅顯示已完成且未移除的本機日誌。不推定排泄紀錄屬於哪位毛寶。'),cap('已完成 '+model.completedJournals+' 份日誌・有排泄紀錄 '+model.recordedJournals+' 份・未記錄排泄 '+model.unrecordedJournals+' 份'));
  if(!model.areas.length)body.append(cap('目前尚無已完成日誌。'));
  // Single-area families show the journals directly. Retain original named
  // area groups when historical records actually use multiple-area care.
  if(model.areas.length===1&&!model.areas[0].areaId){
   const area=model.areas[0];for(const row of area.rows)body.append(section(row,area,byVisit,byPeriod,ordinals));return;
  }
  for(const area of model.areas){
   const sec=el('details','','archive-card');sec.dataset.excretionArea=area.key;sec.append(el('summary',area.name+'（'+area.rows.length+' 份日誌）'));
   sec.addEventListener('toggle',()=>{if(!sec.open||sec.dataset.loaded)return;sec.dataset.loaded='true';for(const row of area.rows)sec.append(section(row,area,byVisit,byPeriod,ordinals));});
   body.append(sec);
  }
 });
 return panel;
}
function historyRecord(v,ctx,{readOnly=false}={}){
 const d=card(el('strong',v.areaName||'本趟日誌'),recordState(v));d.classList.add('archive-history-record');
 d.dataset.historyVisit=v.id;const name=reportNameCaption(v);if(name)d.append(name);if(v.finalChecklist?.checkedAt)d.append(cap('末趟離場檢點已確認・'+localTime(v.finalChecklist.checkedAt)));
 if(!readOnly){const syncLabel=cap(visitSyncLabel(v));syncLabel.dataset.syncVisit=v.id;d.append(syncLabel);}
 const viewer=el('div');viewer.dataset.historyViewer='true';const actions=line();
 if(!readOnly&&!ctx&&careComplete(v)&&(v.outingId||v.renderState!=='ready'))actions.append(button(v.renderState==='ready'?'開啟原區域（非預覽）':'開啟原趟次補輸出',()=>openVisit(v)));
 actions.append(button('查閱高清圖',async()=>{
  const latest=await store.get('visits',v.id);if(!latest||latest.removedAt||!sameVisitIdentity(latest,v))throw Error('找不到正確趟次');
  content.querySelectorAll('[data-history-viewer],[data-current-report]').forEach(n=>n.replaceChildren());
  if(!readOnly){const size=visitBytes(latest);viewer.append(cap('結構化 '+formatMB(size.text)+'・照護照片 '+formatMB(size.photos)+'・高清圖 '+formatMB(size.reports)+'・合計 '+formatMB(size.text+size.photos+size.reports)));}renderReports(latest,viewer);
 }));
 d.append(actions,viewer);return d;
}
function historyList(f,p,visits,ctx,totals,familyVisits){
 const list=el('details','','archive-card');list.id='archive-visit-list';list.classList.add('archive-history-list');list.append(el('summary','照護紀錄（'+totals.started+' 趟'+(visits.some(v=>v.outingId)?'・'+visits.length+' 份日誌':'')+'）'),cap(ctx?'展開日期與趟次查閱原圖；先保存離開才能管理紀錄。':'展開日期 → 趟次 → 查閱原圖；未完成的趟次請由上方續編。'));
 const {dates}=historyByDate(visits,{familyId:f.id,periodId:p.id}),ordinals=historyOrdinals(familyVisits);
 for(const day of dates){
  const date=el('details','','archive-card archive-history-date');date.dataset.historyDate=day.date;date.append(el('summary',day.date+'・'+day.outings.length+' 趟'));
  for(const g of day.outings){
   const outing=el('details','','archive-card archive-history-outing');outing.dataset.outingKey=g.key;
   outing.append(el('summary',historyLabel(g,ordinals)+'｜'+historyProgress(g)));
   if(!ctx){
    const actions=line();
    const remove=removalButton(g);if(remove)actions.append(remove);
    if(actions.childElementCount)outing.append(actions);
   }
   if(g.records.length<g.expected)outing.append(cap('部分區域尚未還原；不視為已完成，不可整趟移除。'));
   for(const v of g.records)outing.append(historyRecord(v,ctx));
   date.append(outing);
  }
  list.append(date);
 }
 return list;
}
// An independent read-only entrance to the same archived records and original images.
function familyJournalPanel(f,periods,visits){
 if(!periods.length)return null;
 const panel=el('details','','archive-scope archive-family-journals');panel.id='archive-family-journals';panel.dataset.scope='period-history';
 panel.append(el('summary','歷史照護日誌（'+periods.length+' 個週期）'),cap('依週期及服務順序查閱原圖，不會開啟照護工作區。'));
 const ordered=[...periods].sort((a,b)=>b.start.localeCompare(a.start)||b.end.localeCompare(a.end)||a.id.localeCompare(b.id));
 const byTitle=new Map(),ordinals=historyOrdinals(visits);
 for(const p of ordered){const key=periodTitle(p);if(!byTitle.has(key))byTitle.set(key,[]);byTitle.get(key).push(p.id);}
 const byPeriod=new Map();
 for(const v of visits){if(v.familyId!==f.id||v.removedAt)continue;if(!byPeriod.has(v.periodId))byPeriod.set(v.periodId,[]);byPeriod.get(v.periodId).push(v);}
 const slotRank=label=>label==='早'?0:label==='中'?1:label==='晚'?2:3;
 for(const p of ordered){
  const rows=byPeriod.get(p.id)||[],totals=outingProgress(rows),title=periodTitle(p),same=byTitle.get(title);
  const period=el('details','','archive-card archive-journal-period');period.dataset.journalPeriod=p.id;
  period.append(el('summary',title+(same.length>1?'・同日期週期 '+(same.indexOf(p.id)+1):'')+'｜'+totals.started+' 趟'));
  let built=false;
  period.addEventListener('toggle',()=>{
   if(!period.open||built)return;
   try{
    const {dates}=historyByDate(rows,{familyId:f.id,periodId:p.id});
    const body=el('div');
    if(!totals.started)body.append(cap('這個週期尚無日誌。'));
    else{
     body.append(cap('已完成 '+totals.completed+' / '+totals.started+' 趟'+(rows.some(v=>v.outingId)?'・共 '+rows.length+' 份區域日誌':'')));
     for(const day of [...dates].reverse()){
      const outings=[...day.outings].sort((a,b)=>slotRank(a.visitLabel)-slotRank(b.visitLabel)||a.createdAt.localeCompare(b.createdAt)||a.key.localeCompare(b.key));
      for(const g of outings){
       const outing=el('details','','archive-card archive-history-outing');outing.dataset.journalOuting=g.key;
       const slot=g.visitLabel||'不指定時段',ordinal=ordinals.has(g.key)?'・第 '+ordinals.get(g.key)+' 趟':'';
       outing.append(el('summary',g.date+'・'+slot+ordinal+'｜'+historyProgress(g)));
       if(g.records.length<g.expected)outing.append(cap('部分區域尚未還原。'));
       for(const v of g.records)outing.append(historyRecord(v,null,{readOnly:true}));
       body.append(outing);
      }
     }
    }
    period.append(body);built=true;
   }catch(error){displayError(error);}
  });
  panel.append(period);
 }
 return panel;
}
async function render(){
 const token=++selectionToken;const families=(await store.list('families')).sort((a,b)=>a.name.localeCompare(b.name,'zh-Hant'));
 if(token!==selectionToken)return;
 urls.forEach(u=>URL.revokeObjectURL(u));urls=[];content.replaceChildren();
 const ctx=E.context();
 if(ctx){selectedFamily=ctx.familyId;selectedPeriod=ctx.periodId;setupHasCare=false;}
 else setupHasCare=await legacyUnassignedHasData();
 if(token!==selectionToken)return;
 locationFamily=families.find(f=>f.id===selectedFamily)||null;locationPeriod=null;
 nameLocks();updateButtons();updateContextBanner();
 if(!ctx){
  const hint=cap('先選家庭與週期，建立或續編趟次後即可開始照護。瀏覽時不會建立照護紀錄。');hint.id='archive-unassigned-hint';
  content.append(hint);if(setupHasCare)content.append(await legacyRecovery());
 }
 const search=input('search','archive-search','搜尋家庭名稱或毛寶');
 const familySelect=el('select');familySelect.id='archive-family';familySelect.setAttribute('aria-label','選擇家庭');
 const searchResults=el('div','','family-search-results');searchResults.hidden=true;searchResults.setAttribute('aria-label','家庭搜尋結果');search.setAttribute('aria-controls','archive-search-results');searchResults.id='archive-search-results';
 const chooseFamily=id=>run(async()=>{assertSetup();selectedFamily=id;selectedPeriod='';await render();if(selectedFamily)notify('✓ 家庭已選定，請選擇照護週期');else notify('✓ 已返回家庭選擇・暫存保留');});
 const create=el('details');create.id='archive-create-family';create.append(el('summary','＋ 建立家庭'));
 const existingSelection=families.find(f=>f.id===selectedFamily);
 const identityDraft=E.capture().fields;
 const preexisting=!ctx&&!existingSelection&&setupHasCare;
 const familyName=input('text','archive-family-name','家庭名稱',preexisting?identityDraft['i-h']||'':'');
 const petNames=input('text','archive-pet-names','毛寶名單（頓號分隔）',preexisting?identityDraft['i-pets']||'':'');
 const noMatch=el('div','','archive-card');noMatch.hidden=true;noMatch.id='archive-no-match';
 const noMatchText=cap('找不到符合的家庭，已將搜尋文字帶入建立家庭。');
 const asPets=el('button','改帶入毛寶名單','archive-button');asPets.type='button';
 let autoName=null,autoPets=null,autoOpened=false,asPetMode=false;
 function clearAuto(){if(autoName!==null&&familyName.value===autoName)familyName.value='';if(autoPets!==null&&petNames.value===autoPets)petNames.value='';autoName=autoPets=null;}
 function offerNew(raw){
   noMatch.hidden=false;
   if(!create.open){create.open=true;autoOpened=true;}
   if(asPetMode){
     if(autoName!==null&&familyName.value===autoName)familyName.value='';autoName=null;
     if(!petNames.value||petNames.value===autoPets){petNames.value=raw;autoPets=raw;noMatchText.textContent='找不到符合的家庭，已帶入毛寶名單；請補上家庭名稱。';}
     else noMatchText.textContent='找不到符合的家庭；已保留你手動填寫的毛寶名單。';
   }else{
     if(!familyName.value||familyName.value===autoName){familyName.value=raw;autoName=raw;noMatchText.textContent='找不到符合的家庭，已將搜尋文字帶入家庭名稱。';}
     else noMatchText.textContent='找不到符合的家庭；已保留你手動填寫的家庭名稱。';
   }
   asPets.textContent=asPetMode?'改帶入家庭名稱':'改帶入毛寶名單';
 }
 asPets.onclick=()=>{clearAuto();asPetMode=!asPetMode;offerNew(search.value.trim());};
 noMatch.append(noMatchText,asPets);
 function fillFamilies(){
   const raw=search.value.trim(),q=raw.toLowerCase(),matches=families.filter(f=>!q||(f.name+' '+activeNames(f).join(' ')).toLowerCase().includes(q));
   familySelect.replaceChildren(new Option(matches.length?'選擇家庭':'找不到符合的家庭',''));
   matches.forEach(f=>familySelect.append(new Option(f.name+(activeNames(f).length?'｜'+activeNames(f).join('、'):''),f.id)));
   familySelect.value=matches.some(f=>f.id===selectedFamily)?selectedFamily:'';
   searchResults.replaceChildren();searchResults.hidden=!raw;
   if(raw){familySelect.hidden=true;const status=cap(matches.length?'找到 '+matches.length+' 個家庭':'沒有符合的家庭');status.setAttribute('role','status');searchResults.append(status);
     for(const f of matches){const b=el('button',f.name,'archive-button');b.type='button';if(activeNames(f).length)b.append(el('span',activeNames(f).join('、'),'family-result-meta'));b.onclick=()=>chooseFamily(f.id);searchResults.append(b);}
   }else familySelect.hidden=false;
   if(raw&&!matches.length)offerNew(raw);else{noMatch.hidden=true;clearAuto();asPetMode=false;if(autoOpened&&!familyName.value&&!petNames.value){create.open=false;autoOpened=false;}}
 }
 search.oninput=fillFamilies;
 familySelect.onchange=()=>chooseFamily(familySelect.value);
 create.append(familyName,petNames,button('建立家庭',async()=>{assertSetup();const f=newFamily(familyName.value,namesFromText(petNames.value|| (familyName.value.includes('、')?familyName.value:'')));if(families.some(x=>x.name===f.name)&&!confirm('已有同名家庭，確定建立不同家庭？'))return;await store.saveFamily(f);selectedFamily=f.id;selectedPeriod='';await render();notify('✓ 家庭已建立，接著選擇或建立照護週期');},true));
 const familyPicker=el('div');familyPicker.append(search,searchResults,familySelect,noMatch,create);familyPicker.hidden=!!existingSelection;
 if(existingSelection){const toggle=el('button',ctx?'已鎖定':'換家庭','archive-button');toggle.type='button';if(ctx){toggle.hidden=true;familyPicker.hidden=true;}else toggle.onclick=()=>chooseFamily('');content.append(stepCard(ctx?'趟次家庭・已鎖定':'已選家庭',existingSelection.name,activeNames(existingSelection).join('、'),toggle));}
 else{familyPicker.className='archive-card archive-family-picker';familyPicker.prepend(el('strong','選擇照護家庭'));}
 content.append(familyPicker);fillFamilies();
 const f=families.find(x=>x.id===selectedFamily);if(!f){await refreshPending();return;}
 if(ctx&&ctx.familyId!==f.id)throw Error('目前照護家庭識別不一致');
 const edit=el('details','','archive-card archive-family-edit');edit.append(el('summary','編輯家庭資料'));
 const rename=input('text','archive-rename','家庭名稱',f.name),names=input('text','archive-roster','毛寶名單（頓號分隔）',activeNames(f).join('、'));
 const renamePet=el('select');renamePet.append(new Option('指定既有毛寶改名（選填）',''));f.pets.filter(p=>p.active).forEach(p=>renamePet.append(new Option(p.name,p.id)));
 const newPetName=input('text','archive-pet-rename','新名稱（選填）');
 const areaNames=input('text','archive-area-names','多區域名稱（頓號分隔，選填）',(f.areas||[]).map(a=>a.name).join('、'));
 edit.append(rename,names,renamePet,newPetName,cap('多區域照護可在此設定區域名稱（至少兩區）；留白維持一般單區。'),areaNames,button('更新家庭資料',async()=>{
   assertSetup();let renames={};let desired=namesFromText(names.value);
   if(renamePet.value){const old=f.pets.find(x=>x.id===renamePet.value);if(!newPetName.value.trim())throw Error('請輸入新的毛寶名稱');renames[old.id]=newPetName.value.trim();desired=desired.map(n=>n===old.name?renames[old.id]:n);}
   const next=editFamily(f,{name:rename.value,petNames:desired,renames});const areaList=areaNames.value.split(/[、,，\n]/).map(s=>s.trim()).filter(Boolean);if(areaList.length)next.areas=makeAreas(areaList,f.areas||[]);else delete next.areas;await store.saveFamily(next);await render();
 }));edit.hidden=!!ctx;content.append(edit);
 const allPeriods=(await store.list('periods')).filter(p=>p.familyId===f.id).sort((a,b)=>b.start.localeCompare(a.start));
 const periods=allPeriods.filter(p=>!p.removedAt),removedPeriods=allPeriods.filter(p=>p.removedAt);
 if(token!==selectionToken)return;
 let familyVisits=[];
 let todayPanel=null;
 if(!ctx){
  familyVisits=await store.visitIndex(f.id);
  if(token!==selectionToken)return;
  if(!periods.some(p=>p.id===selectedPeriod))todayPanel=todayHistory(f,periods,familyVisits);

 }
 const pSelect=el('select');pSelect.id='archive-period';pSelect.setAttribute('aria-label','照護週期');pSelect.append(new Option('選擇照護週期',''));periods.forEach(p=>pSelect.append(new Option(periodTitle(p),p.id)));pSelect.value=selectedPeriod;
 pSelect.onchange=()=>run(async()=>{assertSetup();selectedPeriod=pSelect.value;await render();if(selectedPeriod)notify('✓ 照護週期已選定');});
 const pNew=el('details');pNew.append(el('summary','＋ 建立照護週期'));
 const calendar=periodCalendar(localDate()),expected=input('number','archive-expected','整個週期共幾趟（選填）');expected.min='1';expected.step='1';
 pNew.append(calendar.container,cap('指定日期可跳著選；預計總趟數另填，同一天多趟也可以。不確定可留白。'),expected,button('建立週期',async()=>{assertSetup();const p=newPeriod(f.id,calendar.range.start,calendar.range.end,expected.value===''?null:Number(expected.value),calendar.serviceDates());const same=periods.find(x=>x.start===p.start&&x.end===p.end&&JSON.stringify(x.serviceDates)===JSON.stringify(p.serviceDates));if(same&&!confirm('已有相同日期的照護週期，確定另建一個？'))return;await store.savePeriod(p);selectedPeriod=p.id;await render();notify('✓ 照護週期已建立，接著開始本次照護');},true));
 const p=periods.find(x=>x.id===selectedPeriod),periodPicker=el('div');locationPeriod=p||null;updateContextBanner();periodPicker.append(pSelect,pNew);periodPicker.hidden=!!p;
 if(p){const toggle=el('button','返回家庭總覽','archive-button');toggle.type='button';toggle.hidden=!!ctx;toggle.onclick=()=>run(async()=>{assertSetup();selectedPeriod='';await render();notify('✓ 已返回家庭總覽・暫存保留');});content.append(stepCard(ctx?'趟次週期・已鎖定':'目前週期',periodTitle(p),periodDetail(p),toggle));}
 else{periodPicker.className='archive-card';periodPicker.prepend(el('strong','選擇照護週期'));if(!periods.length)pNew.open=true;}
 content.append(periodPicker);if(!p){
  if(!ctx&&removedPeriods.length){
   const bin=el('details','','archive-card');bin.id='archive-removed-periods';bin.append(el('summary','已移除週期（'+removedPeriods.length+'・可恢復）'),cap('僅在本機移除，原始紀錄及既有 Drive 備份保留。'));
   for(const old of removedPeriods){const row=card(el('strong',periodTitle(old)),cap(periodDetail(old)),button('恢復此週期',()=>changePeriodRemoved(old,false)));row.dataset.removedPeriod=old.id;bin.append(row);}
   content.append(bin);
  }
  if(!ctx){if(todayPanel)content.append(sectionGroup('今日照護捷徑','可進入原趟次，或前往原週期管理。','work',todayPanel));
   const journals=familyJournalPanel(f,periods,familyVisits);if(journals)content.append(journals);
   content.append(sectionGroup('家庭觀察歷程','跨週期・唯讀查閱，不會開啟趟次。','family-history',healthHistoryPanel(f,familyVisits,periods),excretionHistoryPanel(f,familyVisits,periods)));
  }
  await refreshPending();return;
 }
 const visits=await store.visitsFor(f.id,p.id);if(token!==selectionToken)return;areaRows=visits;refreshAreaBar();
 if(!ctx){
  const source=await store.visitIndex(f.id,p.id,{includeRemoved:true});if(token!==selectionToken)return;
  const management=el('details','','archive-card');management.id='archive-period-management';management.append(el('summary','管理本週期'));
  if(source.some(careComplete))management.append(cap('含已完成照護紀錄，為保護原始日誌不可移除整個週期。'));
  else if(visits.length)management.append(cap('週期仍有未完成趟次；請先確認並移除誤建趟次，才能移除週期。'));
  else{const remove=button('移除誤建週期',()=>changePeriodRemoved(p,true));remove.classList.add('archive-remove-action');management.append(cap('移除後仍可從家庭總覽恢復；不刪除原始資料。'),remove);management.open=true;}
  content.append(management);
 }
 const date=p.serviceDates?el('select'):input('date','archive-visit-date','照護日期',defaultVisitDate(p));
 if(p.serviceDates){date.id='archive-visit-date';date.setAttribute('aria-label','照護日期');date.append(new Option('選擇服務日期',''));for(const d of p.serviceDates)date.append(new Option(d,d));date.value=defaultVisitDate(p);}
 else{date.min=p.start;date.max=p.end;}
 const label=el('select');label.id='archive-visit-label';label.setAttribute('aria-label','照護時段');
 for(const slot of ['','早','中','晚','自訂'])label.append(new Option(slot||'不指定時段',slot));
 label.value=suggestedVisitLabel(date.value);
 const custom=input('text','archive-custom-label','自訂趟次名稱');custom.hidden=true;
 let manualLabel=false;
 label.onchange=()=>{manualLabel=true;custom.hidden=label.value!=='自訂';if(!custom.hidden)custom.focus();};
 date.onchange=()=>{if(!manualLabel)label.value=suggestedVisitLabel(date.value);};
 const startCard=card(el('strong','開始本次照護'),cap('本次到府的日期與早／中／晚（同日多趟可區分）'),line(date,label),custom);
 const multi=el('input');multi.type='checkbox';multi.id='archive-multi-area';multi.checked=!!f.areas;const multiLabel=el('label','本次使用多區域照護','archive-adopt-label');multiLabel.prepend(multi);if(f.areas)startCard.append(multiLabel,cap(f.areas.map(a=>a.name).join('、')));
 const adopt=el('input');adopt.type='checkbox';adopt.id='archive-adopt';const adoptLabel=el('label','帶入舊版未歸戶暫存（含照片）','archive-adopt-label');adoptLabel.prepend(adopt);
 if(!ctx){
  const adoptPanel=el('div');adoptPanel.id='archive-adopt-panel';
  const needsAdoption=await legacyUnassignedHasData();
  adoptPanel.hidden=!needsAdoption;
  adoptPanel.append(cap('僅供舊版暫存復原，請確認家庭、日期與趟次正確；多區域不可直接帶入。'),adoptLabel);startCard.append(adoptPanel);
 }
 startCard.append(button('建立新趟次',async()=>{if(!date.value||!periodAllowsDate(p,date.value))throw Error('請選擇本次服務日期');const visitLabel=label.value==='自訂'?custom.value.trim():label.value;if(visits.some(v=>v.date===date.value&&v.visitLabel===visitLabel)&&!confirm('同一天已有相同趟次，確定新增另一趟？'))return;if(f.areas&&multi.checked)await startOuting(f,p,date.value,visitLabel);else await startVisit(f,p,date.value,visitLabel,adopt.checked);},true));
 const totals=outingProgress(visits),completed=totals.completed;
 const activeVisit=ctx?.familyId===f.id&&ctx?.periodId===p.id?visits.find(v=>v.id===ctx.id):null;
 const over=p.expectedVisits!=null&&completed>p.expectedVisits;
 const overview=card(el('strong',over?'已完成 '+completed+' 筆趟次紀錄':'照護進度 '+completed+(p.expectedVisits?' / '+p.expectedVisits:'')+' 趟'));
 if(over)overview.append(cap('原預計 '+p.expectedVisits+' 趟；現存紀錄超過預計，不自動合併舊紀錄。'));
 if(activeVisit){const done=sealed(),group=totals.groups.find(g=>g.key===(activeVisit.outingId||activeVisit.id)),allDone=group?.completed===group?.expected,currentSync=cap(visitSyncLabel(activeVisit));currentSync.dataset.syncVisit=activeVisit.id;overview.append(cap(activeVisit.date+' '+activeVisit.visitLabel+(activeVisit.areaName?'・'+activeVisit.areaName:'')+'｜'+(done?(activeVisit.outingId?'此區已完成・已鎖定':'本次已完成・已鎖定'):activeVisit.status==='completed'?(activeVisit.outingId?'此區已確認・成品待補':'待確認成品'):'照護進行中')),currentSync);
 if(activeVisit.outingId)overview.append(cap('區域照護 '+group.completed+' / '+group.expected+' 區・三頁輸出 '+group.outputReady+' / '+group.expected+' 區'));
 if(done){
  overview.append(cap('本次日誌已歸檔，可以查看或下載。App 無法確認你是否已透過 LINE 傳送給家長。'));
  if(!activeVisit.outingId||allDone)overview.append(button('開始下一趟照護',async()=>{startCard.hidden=!startCard.hidden;if(!startCard.hidden){date.value=defaultVisitDate(p);if(!manualLabel)label.value=suggestedVisitLabel(date.value);startCard.scrollIntoView({block:'nearest',behavior:'smooth'});}},true));overview.append(line(button('查看本次日誌',async()=>{const latest=await store.get('visits',activeVisit.id);const viewer=el('div');overview.querySelector('[data-current-report]')?.remove();viewer.dataset.currentReport='true';renderReports(latest,viewer);overview.append(viewer);}),button('保存並切換家庭',next)));
 }else{
  overview.append(button('保存並切換家庭',next));
  if(activeVisit.outingId&&careComplete(activeVisit)&&allDone)overview.append(button('開始下一趟照護',async()=>{startCard.hidden=!startCard.hidden;},true));
  if(completedReady()&&dirty)overview.append(cap('舊版留下尚未確認的更動，原成品仍保留。'),button('保留原成品・放棄未確認更動',restoreCompleted));
 }
 startCard.hidden=true;
 }else{startCard.hidden=false;}
 const workSection=sectionGroup(ctx?'目前開啟的趟次':'本週期照護管理',ctx?'這是目前工作中的紀錄，下方歷史原圖不會自動帶入。':'在這裡管理尚未完成的趟次，或建立新趟次。','work',overview);content.append(workSection);
 const incompletePanel=!ctx?periodIncompletePanel(f,p,visits,familyVisits):null;
 if(incompletePanel){workSection.append(incompletePanel);const newSection=el('details','','archive-card archive-new-visit');newSection.id='archive-new-visit';newSection.append(el('summary','＋ 建立另一趟照護'),startCard);workSection.append(newSection);}
 else workSection.append(startCard);
 const list=historyList(f,p,visits,ctx,totals,ctx?visits:familyVisits);
 const historySection=sectionGroup('本週期歷史紀錄','已建立的趟次依日期收納；展開與查閱原圖不會切換工作區。','period-history',list);
 content.append(historySection);
 if(!ctx)content.append(sectionGroup('家庭觀察歷程','跨週期・唯讀查閱，不限目前週期。','family-history',healthHistoryPanel(f,familyVisits,periods),excretionHistoryPanel(f,familyVisits,periods)));
 if(!ctx){
  const removed=(await store.visitIndex(f.id,p.id,{includeRemoved:true})).filter(v=>v.removedAt);
  if(removed.length){const bin=el('details');bin.id='archive-removed-list';const groups=outingProgress(removed).groups;bin.append(el('summary','已移除紀錄（'+groups.length+' 趟・可恢復）'),cap('僅在本機移除，不會刪除已存在的 Drive 備份。'));
   for(const g of groups){const v=g.records[0];bin.append(card(el('strong',v.date+' '+v.visitLabel),cap(g.records.length+' 份日誌'+(v.outingId?'｜'+g.records.map(r=>r.areaName).join('、'):'')),button('恢復這一趟',()=>changeRemoved(g.records,false))));}
   historySection.append(bin);
  }
 }
 await refreshPending();
}
async function init(){
 for(let i=0;i<100&&!E.ready();i++)await new Promise(r=>setTimeout(r,100));if(!E.ready())throw Error('原日誌暫存未能開啟');
 if(navigator.locks){
   const acquired=await new Promise(resolve=>{navigator.locks.request('lili-report-v8-live-working-editor',{mode:'exclusive',ifAvailable:true},lock=>{resolve(!!lock);if(lock)return new Promise(()=>{});}).catch(()=>resolve(false));});
   if(!acquired){E.freeze(true);throw Error('另一個日誌視窗正在使用工作區，請關閉另一個視窗後重新開啟');}
 }
 store=await openArchive();vault=new DriveVault(store,{mode:VAULT_MODE});engine=new SyncEngine(store,vault);panel.replaceChildren(el('div','基本資料與照護管理','editor-title'),status,cloudDetails,content);if(!CLIENT_ID)cloudLabel('雲端備份尚未啟用');else cloudLabel('尚未連接 Google Drive・本機紀錄保留');updateCloudButtons();
 const ctx=E.context();if(ctx){working=await store.get('visits',ctx.id);if(!working||!sameVisitIdentity(working,ctx))throw Error('目前暫存的歸檔識別碼無法確認，請保留畫面');selectedFamily=ctx.familyId;selectedPeriod=ctx.periodId;protectVisitIdentity(working);E.resolveArchivedNamePolicy(working.reports);dirty=!sameSnapshot(E.capture(),await E.photos(),working);if(!dirty)E.restoreReports(working.reports);}
 E.onEdit(schedule);window.liliArchive={next:()=>run(next),store,
  async prepareUpdate(){
   if(busy||E.busy()||cloudActive||authActive||document.hidden)throw Error('照護操作尚未結束，請稍後再更新');
   busy=true;clearTimeout(saveTimer);clearTimeout(cloudTimer);updateButtons();panel.inert=true;
   try{if(idleTask)await idleTask;E.freeze(true);await E.settle();if(E.context())await saveCurrent(false,true);await E.flushWorkingDraft();}
   catch(e){this.cancelUpdate();throw e;}
  },
  cancelUpdate(){E.freeze(false);panel.inert=false;busy=false;nameLocks();updateButtons();if(dirty&&E.context())schedule();scheduleCloud();}
 };
 completeBtn.onclick=()=>run(finish);nextBtn.onclick=()=>run(next);nameLocks();await render();await renderConflicts();updateButtons();setStatus(ctx?'已恢復目前照護工作區':'本機資料庫已就緒');
 if(dirty)schedule();
}
init().catch(e=>{panel.append(el('p','歷史功能尚未就緒：'+e.message,'archive-status'));completeBtn.disabled=true;nextBtn.disabled=true;});
