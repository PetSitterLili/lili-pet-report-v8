import {assertId,assertRevision,verifyParents,reportReady,validatePeriod,periodAllowsDate,validateAreas,sameVisitIdentity,sameOuting,verifyOutingPeers,careComplete} from './archive-model.mjs';
// Separate from V7 draft DB; never clears or deletes other databases or families.
export const ARCHIVE_DB='LiliReportV8Live_History';
const STORES=['families','periods','visits','queue','cloud','conflicts'];
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
function scanPeers(store,record,{newOuting=false}={}){
 return new Promise((resolve,reject)=>{
  const cursor=store.openCursor();cursor.onerror=()=>reject(cursor.error);
  cursor.onsuccess=()=>{const c=cursor.result;if(!c){resolve();return;}try{if(newOuting&&c.value.outingId===record.outingId)throw Error('此趟區域紀錄已存在，不重複建立');verifyOutingPeers(record,[c.value]);c.continue();}catch(e){reject(e);}};
 });
}
async function putVisitSnapshot(s,snapshot){
   const [family,period,old,queued]=await Promise.all([req(s.families.get(snapshot.familyId)),req(s.periods.get(snapshot.periodId)),req(s.visits.get(snapshot.id)),req(s.queue.get(snapshot.id))]);
   if(old?.removedAt||snapshot.removedAt)throw Error('誤建紀錄已移除，請先恢復');
   if(!family||!period)throw Error('找不到對應家庭或週期');verifyParents(snapshot,family,period);assertRevision(old,snapshot);if(snapshot.outingId&&!old)throw Error('請完整建立多區域到府，不單獨新增區域日誌');if(snapshot.outingId&&(!snapshot.draft?.archiveContext||!sameVisitIdentity(snapshot,snapshot.draft.archiveContext)))throw Error('區域草稿與歸檔識別不一致');
   if(old?.status==='completed'&&snapshot.status!=='completed')throw Error('不能將已歸檔紀錄降回草稿');
   const state=snapshot.status==='completed'&&!reportReady(snapshot.reports)?'pending-render':'waiting';
   const saved={...snapshot,syncState:state};
   await req(s.visits.put(saved));
   await req(s.queue.put({id:saved.id,familyId:saved.familyId,periodId:saved.periodId,revision:saved.revision,state,remote:queued?.remote||null,attempts:0,updatedAt:saved.updatedAt}));
   return saved;
}
export function openArchive(name=ARCHIVE_DB){
 return new Promise((ok,no)=>{const r=indexedDB.open(name,3);r.onupgradeneeded=()=>{for(const key of STORES)if(!r.result.objectStoreNames.contains(key))r.result.createObjectStore(key,{keyPath:'id'});};r.onsuccess=()=>{const db=r.result;db.onversionchange=()=>db.close();ok(new ArchiveStore(db));};r.onerror=()=>no(r.error);r.onblocked=()=>no(Error('歷史資料庫暫時被其他頁面使用'));});
}
export class ArchiveStore{
 constructor(db){this.db=db;}
 async tx(names,mode,work){
  const tx=this.db.transaction(names,mode),done=new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=tx.onerror=()=>no(tx.error||Error('資料庫交易未完成'));});
  // Attach a handler immediately; work errors may abort before the final await.
  done.catch(()=>{});
  const stores=Object.fromEntries(names.map(k=>[k,tx.objectStore(k)]));
  try{const result=await work(stores);await done;return result;}catch(e){try{tx.abort();}catch{}try{await done;}catch{}throw e;}
 }
 get(store,id){return this.tx([store],'readonly',s=>req(s[store].get(id)));}
 list(store){return this.tx([store],'readonly',s=>req(s[store].getAll()));}
 saveFamily(family){assertId(family.id,'f');if(family.areas!==undefined)validateAreas(family.areas);return this.tx(['families'],'readwrite',async s=>{const old=await req(s.families.get(family.id));if(family.revision!==(old?.revision||0)+1)throw Error('家庭版本衝突');await req(s.families.put(family));return family;});}
 savePeriod(period){assertId(period.id,'c');validatePeriod(period);return this.tx(['families','periods','visits'],'readwrite',async s=>{if(!await req(s.families.get(period.familyId)))throw Error('找不到對應家庭');const old=await req(s.periods.get(period.id));if(old?.removedAt||period.removedAt)throw Error('照護週期已移除，請先恢復週期');if(period.revision!==(old?.revision||0)+1||old&&old.familyId!==period.familyId)throw Error('週期版本或家庭衝突');const visits=await req(s.visits.getAll());if(visits.some(v=>v.periodId===period.id&&!periodAllowsDate(period,v.date)))throw Error('不能將既有照護排除在週期外');await req(s.periods.put(period));return period;});}
 saveVisit(snapshot){return this.tx(['families','periods','visits','queue'],'readwrite',s=>putVisitSnapshot(s,snapshot));}
 // A leave confirmation may mark several existing areas complete, atomically.
 saveOutingConfirmations(snapshots,peers){
  const first=peers?.[0];if(!first?.outingId||!snapshots?.length||new Set(peers.map(p=>p.id)).size!==peers.length||new Set(snapshots.map(v=>v.id)).size!==snapshots.length||peers.some(p=>!sameOuting(first,p))||snapshots.some(v=>!sameOuting(first,v)||v.status!=='completed'||!peers.some(p=>p.id===v.id&&!careComplete(p))))throw Error('待確認區域不一致');
  return this.tx(['families','periods','visits','queue'],'readwrite',async s=>{
   for(const peer of peers){const current=await req(s.visits.get(peer.id));if(!current||current.removedAt||!sameVisitIdentity(current,peer)||current.revision!==peer.revision)throw Error('區域紀錄已變更，請重新確認；原資料保留');}
   const result=[];for(const snapshot of snapshots)result.push(await putVisitSnapshot(s,snapshot));
   return result;
  });
 }
 // Create every empty regional journal in one transaction, or none at all.
 async saveOuting(snapshots){
  if(!Array.isArray(snapshots)||snapshots.length<2)throw Error('多區域資料不完整');
  const first=snapshots[0];
  if(!first.outingId||snapshots.length!==first.outingAreas?.length||new Set(snapshots.map(v=>v.id)).size!==snapshots.length||snapshots.some(v=>!sameOuting(first,v)||v.revision!==1||v.status!=='draft'||Object.keys(v.photos||{}).length||Object.keys(v.reports||{}).length))throw Error('多區域初始紀錄不一致');
  return this.tx(['families','periods','visits','queue'],'readwrite',async s=>{
   const [family,period]=await Promise.all([req(s.families.get(first.familyId)),req(s.periods.get(first.periodId))]);
   if(!family||!period)throw Error('找不到對應家庭或週期');
   await scanPeers(s.visits,first,{newOuting:true});
   for(const v of snapshots){verifyParents(v,family,period);verifyOutingPeers(v,snapshots);if(!v.draft?.archiveContext||!sameVisitIdentity(v,v.draft.archiveContext))throw Error('區域草稿與歸檔識別不一致');}
   const saved=[];
   for(const v of snapshots){const row={...v,syncState:'waiting'};await req(s.visits.add(row));await req(s.queue.add({id:row.id,familyId:row.familyId,periodId:row.periodId,revision:row.revision,state:'waiting',remote:null,attempts:0,updatedAt:row.updatedAt}));saved.push(row);}
   return saved;
  });
 }
 // Keep large image payloads out of history lists; fetch a complete visit only when opened or changed.
 async visitIndex(familyId=null,periodId=null,{includeRemoved=false}={}){
  return this.tx(['visits'],'readonly',s=>new Promise((resolve,reject)=>{
   const rows=[],r=s.visits.openCursor();r.onerror=()=>reject(r.error);
   r.onsuccess=()=>{const cursor=r.result;if(!cursor){resolve(rows);return;}
    const v=cursor.value;if((includeRemoved||!v.removedAt)&&(!familyId||v.familyId===familyId)&&(!periodId||v.periodId===periodId)){const {photos,reports,...index}=v;rows.push(index);}cursor.continue();
   };
  }));
 }
 async visitsFor(familyId,periodId){return this.visitIndex(familyId,periodId);}
 async queued(){return (await this.list('queue')).filter(q=>q.state!=='synced'&&!q.removedAt);}
 // A period can be hidden only after all unfinished visits have been explicitly removed.
 // Even previously removed completed journals remain protected. No cascading writes.
 async setPeriodRemoved(target,remove){
  assertId(target.id,'c');
  return this.tx(['periods','visits'],'readwrite',async s=>{
   const p=await req(s.periods.get(target.id));
   if(!p||p.familyId!==target.familyId||p.revision!==target.revision||p.start!==target.start||p.end!==target.end||!!p.removedAt!==!remove)throw Error('週期版本或移除狀態已變更，請重新確認');
   if(remove){
    await new Promise((resolve,reject)=>{
     const r=s.visits.openCursor();r.onerror=()=>reject(r.error);
     r.onsuccess=()=>{const c=r.result;if(!c){resolve();return;}
      const v=c.value;if(v.periodId===p.id){if(careComplete(v)){reject(Error('週期含已完成照護紀錄，不可移除'));return;}if(!v.removedAt){reject(Error('請先移除誤建趟次，再移除週期'));return;}}
      c.continue();
     };
    });
    const next={...p,removedAt:new Date().toISOString()};await req(s.periods.put(next));return next;
   }
   const {removedAt,...next}=p;await req(s.periods.put(next));return next;
  });
 }
 // Local reversible removal. No revision bump, no deletion of original data or cloud files.
 async setRemoved(targets,remove){
  if(!Array.isArray(targets)||!targets.length||new Set(targets.map(v=>v.id)).size!==targets.length)throw Error('未指定明確紀錄');
  return this.tx(['periods','visits','queue'],'readwrite',async s=>{
   const first=targets[0],ids=new Set(targets.map(v=>v.id)),rows=[];
   const period=await req(s.periods.get(first.periodId));if(!period||period.removedAt)throw Error('請先恢復照護週期');
   await new Promise((resolve,reject)=>{
    const r=s.visits.openCursor();r.onerror=()=>reject(r.error);r.onsuccess=()=>{const c=r.result;if(!c){resolve();return;}
     const v=c.value;if(ids.has(v.id)||(first.outingId&&v.outingId===first.outingId))rows.push(v);c.continue();};
   });
   if(rows.length!==targets.length||rows.some(v=>!ids.has(v.id)))throw Error('趟次內容已變更，請重新選擇');
   if(first.outingId){if(rows.length!==first.outingAreas?.length||rows.some(v=>!sameOuting(first,v)))throw Error('多區域紀錄尚未完整，請先確認所有區域');}
   else if(rows.length!==1||rows[0].outingId)throw Error('只能移除單一趟次');
   for(const v of rows){
    const expected=targets.find(t=>t.id===v.id);
    if(!sameVisitIdentity(v,expected)||v.revision!==expected.revision||!!v.removedAt!==!remove)throw Error('紀錄版本或移除狀態已變更，請重新確認');
    const q=await req(s.queue.get(v.id));if(!q||q.revision!==v.revision||q.state==='syncing')throw Error('同步狀態尚未確認，請稍後再試');
    if(remove){const removedAt=new Date().toISOString();await req(s.visits.put({...v,removedAt}));await req(s.queue.put({...q,removedAt}));}
    else{const {removedAt,...restored}=v,{removedAt:flag,...restoredQueue}=q;await req(s.visits.put(restored));await req(s.queue.put(restoredQueue));}
   }
   return rows.length;
  });
 }
 markSync(id,revision,state,remote=null){
  if(!['waiting','syncing','synced','failed','conflict','pending-render'].includes(state))throw Error('無效同步狀態');
  return this.tx(['visits','queue'],'readwrite',async s=>{
   const [v,q]=await Promise.all([req(s.visits.get(id)),req(s.queue.get(id))]);if(!v||!q||v.removedAt||q.removedAt||v.revision!==revision||q.revision!==revision)return false;
   if(state==='synced'&&v.status==='completed'&&!reportReady(v.reports))throw Error('高清報告尚未完整，不能標記同步完成');
   if(remote&&(remote.familyId!==v.familyId||remote.periodId!==v.periodId||remote.visitId!==v.id||remote.revision!==revision))throw Error('雲端回傳歸檔識別碼不一致');
   if(state==='synced'&&!remote)throw Error('尚無經驗證的雲端回傳識別碼');
   await req(s.visits.put({...v,syncState:state}));await req(s.queue.put({...q,state,remote:remote||q.remote,attempts:q.attempts+(state==='syncing'?1:0)}));return true;
  });
 }
 cloudGet(id){return this.get('cloud',id);}
 cloudPut(id,value){return this.tx(['cloud'],'readwrite',s=>req(s.cloud.put({id,...value})));}
 async acceptCloud(kind,record,expectedRevision,head){
  const table={family:'families',period:'periods',visit:'visits'}[kind];if(!table)throw Error('無效雲端資料類型');
  const prefix={family:'f',period:'c',visit:'v'}[kind];assertId(record.id,prefix);
  return this.tx(['families','periods','visits','queue','cloud'],'readwrite',async s=>{
   const old=await req(s[table].get(record.id));if((kind==='visit'||kind==='period')&&(old?.removedAt||record.removedAt))throw Error('誤建紀錄或週期已移除，請先恢復');if((old?.revision??null)!==expectedRevision)throw Error('本機已有新版本，保留原紀錄');
   if(kind==='family'){if(!record.name||!Array.isArray(record.pets))throw Error('家庭資料格式錯誤');if(record.areas!==undefined)validateAreas(record.areas);}
   if(kind==='period'){const f=await req(s.families.get(record.familyId));if(!f||old&&old.familyId!==record.familyId)throw Error('週期家庭不符');validatePeriod(record);const visits=await req(s.visits.getAll());if(visits.some(v=>v.periodId===record.id&&!periodAllowsDate(record,v.date)))throw Error('本機趟次超出雲端週期');}
   if(kind==='visit'){
    const [f,p]=await Promise.all([req(s.families.get(record.familyId)),req(s.periods.get(record.periodId))]);if(!f||!p)throw Error('雲端趟次父層未同步');
    verifyParents(record,f,p);if(record.outingId&&!old)await scanPeers(s.visits,record);if(record.outingId&&(!record.draft?.archiveContext||!sameVisitIdentity(record,record.draft.archiveContext)))throw Error('雲端區域草稿與歸檔識別不一致');if(old&&(!sameVisitIdentity(old,record)||old.status==='completed'&&record.status!=='completed'))throw Error('雲端趟次歸檔位置或狀態不符');
    const state=record.status==='completed'&&!reportReady(record.reports)?'pending-render':'synced';
    record={...record,syncState:state};await req(s.queue.put({id:record.id,familyId:record.familyId,periodId:record.periodId,revision:record.revision,state,attempts:0,remote:{familyId:record.familyId,periodId:record.periodId,visitId:record.id,revision:record.revision},updatedAt:record.updatedAt}));
   }
   await req(s[table].put(record));await req(s.cloud.put({id:'head:'+kind+':'+record.id,...head,localRevision:record.revision}));return record;
  });
 }
 // A conflict choice is a single transaction; both complete snapshots are retained locally.
 async resolveVisit({local,remote,head,choice}){
  if(!['local','remote'].includes(choice)||!sameVisitIdentity(local,remote))throw Error('趟次識別不一致，不能選擇版本');
  if(!/^[a-f0-9]{64}$/.test(head.hash)||!Number.isSafeInteger(local.revision)||!Number.isSafeInteger(remote.revision)||head.remoteRevision!==remote.revision)throw Error('版本識別不符');
  const picked=choice==='local'?local:remote,other=choice==='local'?remote:local;
  if(other.status==='completed'&&picked.status!=='completed')throw Error('不能將已完成照護降回草稿，請保留已完成版本');
  return this.tx(['families','periods','visits','queue','cloud','conflicts'],'readwrite',async s=>{
   const [current,f,p]=await Promise.all([req(s.visits.get(local.id)),req(s.families.get(local.familyId)),req(s.periods.get(local.periodId))]);
   if(!current||current.removedAt||current.revision!==local.revision||current.updatedAt!==local.updatedAt||!sameVisitIdentity(current,local))throw Error('本機版本已變更，請重新比較');
   if(!f||!p)throw Error('家庭或週期不存在');verifyParents(current,f,p);verifyParents(remote,f,p);
   const backup={id:'backup-'+crypto.randomUUID(),visitId:local.id,familyId:local.familyId,periodId:local.periodId,date:local.date,visitLabel:local.visitLabel,createdAt:new Date().toISOString(),choice,local:current,remote,head};
   await req(s.conflicts.put(backup));
   const next=choice==='local'?{...current,revision:Math.max(current.revision,remote.revision)+1,updatedAt:backup.createdAt}:remote;
   const state=next.status==='completed'&&!reportReady(next.reports)?'pending-render':choice==='local'?'waiting':'synced';
   const record={...next,syncState:state};
   await req(s.visits.put(record));await req(s.cloud.put({id:'head:visit:'+local.id,...head,localRevision:remote.revision}));
   await req(s.queue.put({id:local.id,familyId:local.familyId,periodId:local.periodId,revision:record.revision,state,attempts:0,updatedAt:record.updatedAt,remote:choice==='remote'?{familyId:local.familyId,periodId:local.periodId,visitId:local.id,revision:record.revision}:null}));
   return {record,backupId:backup.id};
  });
 }
 async conflictBackups(){return this.tx(['conflicts'],'readonly',s=>new Promise((ok,no)=>{const out=[],r=s.conflicts.openCursor();r.onerror=()=>no(r.error);r.onsuccess=()=>{const c=r.result;if(!c){ok(out);return;}const {local,remote,...meta}=c.value;out.push(meta);c.continue();};}));}
 close(){this.db.close();}
}
