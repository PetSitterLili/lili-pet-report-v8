// V8 history core. No network access, no production data, no automatic guessing.
export const SCHEMA=80;
const uuid=()=>crypto.randomUUID();
export const newId=(prefix)=>prefix+'-'+uuid();
export function assertId(id,prefix){if(typeof id!=='string'||!new RegExp('^'+prefix+'-[a-zA-Z0-9_-]{8,100}$').test(id))throw Error('無效的 '+prefix+' 識別碼');return id;}
const clean=s=>String(s??'').trim();
export function validDate(date){if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('請填寫有效照護日期');const d=new Date(date+'T00:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==date)throw Error('請填寫有效照護日期');return date;}
export function localDate(now=new Date()){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);const p=k=>parts.find(x=>x.type===k).value;return p('year')+'-'+p('month')+'-'+p('day');}
export function namesFromText(text){return [...new Set(String(text??'').split('、').map(clean).filter(Boolean))];}
export function newFamily(name,petNames=[]){name=clean(name);if(!name)throw Error('請輸入家庭名稱');return {schema:SCHEMA,id:newId('f'),name,pets:[...new Set(petNames.map(clean).filter(Boolean))].map(name=>({id:newId('p'),name,active:true})),createdAt:new Date().toISOString(),revision:1};}
export function editFamily(family,{name=family.name,petNames,renames={}}={}){
  assertId(family.id,'f');name=clean(name);if(!name)throw Error('請輸入家庭名稱');
  const pets=family.pets.map(p=>({...p,name:Object.hasOwn(renames,p.id)?clean(renames[p.id]):p.name}));
  if(pets.some(p=>!p.name))throw Error('毛寶名稱不得留白');
  if(petNames!==undefined){const desired=[...new Set(petNames.map(clean).filter(Boolean))];pets.forEach(p=>p.active=desired.includes(p.name));desired.forEach(name=>{if(!pets.some(p=>p.name===name))pets.push({id:newId('p'),name,active:true});});}
  const active=pets.filter(p=>p.active);if(new Set(active.map(p=>p.name)).size!==active.length)throw Error('毛寶名稱重複，請先區分');
  return {...family,name,pets,revision:family.revision+1};
}
// Optional explicit dates are additive: legacy range-only periods remain byte-compatible.
export function validatePeriod(period){
 const {start,end,expectedVisits,serviceDates}=period;validDate(start);validDate(end);
 if(end<start)throw Error('結束日期早於開始日期');
 if(expectedVisits!=null&&(!Number.isSafeInteger(expectedVisits)||expectedVisits<1))throw Error('預計趟次需為正整數');
 if(serviceDates!==undefined){
  if(!Array.isArray(serviceDates)||!serviceDates.length)throw Error('請至少選擇一個照護日期');
  for(const date of serviceDates)validDate(date);
  if(serviceDates.some((date,i)=>i>0&&date<=serviceDates[i-1])||serviceDates[0]!==start||serviceDates.at(-1)!==end)throw Error('指定日期與週期範圍不一致');
 }
 return period;
}
export function periodAllowsDate(period,date){return date>=period.start&&date<=period.end&&(!Array.isArray(period.serviceDates)||period.serviceDates.includes(date));}
export function newPeriod(familyId,start,end,expectedVisits=null,serviceDates=undefined){
 assertId(familyId,'f');
 if(serviceDates!==undefined){
  if(!Array.isArray(serviceDates)||!serviceDates.length)throw Error('請至少選擇一個照護日期');
  serviceDates=[...new Set(serviceDates.map(validDate))].sort();start=serviceDates[0];end=serviceDates.at(-1);
 }
 return validatePeriod({schema:SCHEMA,id:newId('c'),familyId,start,end,expectedVisits,revision:1,...(serviceDates!==undefined?{serviceDates}:{})});
}
export function newVisit(familyId,periodId,date,visitLabel=''){assertId(familyId,'f');assertId(periodId,'c');validDate(date);return {schema:SCHEMA,id:newId('v'),familyId,periodId,date,visitLabel:clean(visitLabel),revision:0,status:'draft',createdAt:new Date().toISOString()};}
export function verifyParents(visit,family,period){assertId(visit.id,'v');assertId(family.id,'f');assertId(period.id,'c');if(visit.familyId!==family.id||period.familyId!==family.id||visit.periodId!==period.id)throw Error('家庭、週期或趟次不相符，拒絕儲存');validDate(visit.date);if(!periodAllowsDate(period,visit.date))throw Error('照護日期不在指定週期或服務日期內');}
export function attachPetIds(draft,family,previousDraft=null){
 const result=structuredClone(draft),roster=family.pets,prior=previousDraft?.health||{};
 const map=(names,refs=[])=>Array.isArray(names)?names.map(name=>{const retained=refs.filter(r=>r.name===name&&r.petId&&roster.some(p=>p.id===r.petId));if(retained.length===1)return {name,petId:retained[0].petId};const active=roster.filter(p=>p.active&&p.name===name);const matches=active.length?active:roster.filter(p=>p.name===name);return {name,petId:matches.length===1?matches[0].id:null};}):[];
 const h=result.health;if(h){for(const k of ['observations','medical','body'])for(const item of h[k]||[]){const previous=(prior[k]||[]).filter(o=>o.key===item.key&&o.label===item.label);const refs=previous.flatMap(o=>o.petRefs||[]);item.petRefs=map(item.pets,[...new Map(refs.map(r=>[r.name+'|'+r.petId,r])).values()]);}h.otherPetRefs=map(h.otherPets,prior.otherPetRefs);h.vomitPetRefs=map(h.vomitPets,prior.vomitPetRefs);h.notePetRefs=map(h.notePets,prior.notePetRefs);}
 return result;
}
export function stoolStats(groups=[]){
 const meaningful=groups.filter(g=>String(g.count??'')!==''||clean(g.location)||clean(g.note)||Object.values(g.tags||{}).some(Boolean));
 const valid=meaningful.filter(g=>g.valid!==false&&/^\d+$/.test(String(g.count??''))&&Number.isSafeInteger(Number(g.count)));
 const count=valid.length?valid.reduce((n,g)=>n+Number(g.count),0):null;
 return {count,complete:meaningful.length>0&&meaningful.length===valid.length,observed:count!==null&&count>0,zero:count===0&&meaningful.length===valid.length};
}
export function summarize(period,visits){
 const rows=visits.filter(v=>v.familyId===period.familyId&&v.periodId===period.id&&v.status==='completed').sort((a,b)=>a.date.localeCompare(b.date)||a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id)).map(v=>{
   const draft=v.draft||{},stool=stoolStats(draft.stoolGroups||[]),health=draft.health||{},flags=[...new Set((draft.followReasons||[]).filter(Boolean))];
   const medical=(health.medical||[]).map(m=>({label:m.label,pets:m.petRefs||m.pets||[]}));
   if(clean(health.other))medical.push({label:health.other,pets:health.otherPetRefs||health.otherPets||[]});
   return {id:v.id,date:v.date,visitLabel:v.visitLabel,stool,medical,observations:health.observations||[],body:health.body||[],flags,vomit:health.vomit||'',note:draft.fields?.['i-m']||'',syncState:v.syncState||'waiting'};
 });
 let zeroStreak=0;for(let i=rows.length-1;i>=0&&rows[i].stool.zero;i--)zeroStreak++;
 const countRows=rows.filter(r=>r.stool.count!==null);
 return {periodId:period.id,completed:rows.length,expectedVisits:period.expectedVisits,stoolObservedVisits:rows.filter(r=>r.stool.observed).length,stoolCount:countRows.length?countRows.reduce((n,r)=>n+r.stool.count,0):null,stoolIncompleteVisits:rows.filter(r=>!r.stool.complete).length,medicalVisits:rows.filter(r=>r.medical.length).length,zeroStreak,followUp:rows.flatMap(r=>r.flags.map(reason=>({id:r.id,date:r.date,visitLabel:r.visitLabel,reason}))),rows};
}
export function reportReady(reports){return [1,2,3].every(n=>reports?.[n] instanceof Blob&&reports[n].size>0&&reports[n].type==='image/jpeg');}
export function buildSnapshot({visit,family,period,draft,photos={},reports={},complete=false,now=new Date()}){
 verifyParents(visit,family,period);if(!draft||typeof draft!=='object')throw Error('沒有可保存的照護資料');
 if(complete&&Object.keys(draft.legacyHealth||{}).some(k=>['energy','appetite','mood'].includes(k)))throw Error('請先確認舊版星等觀察');
 const status=complete||visit.status==='completed'?'completed':'draft';
 return {...visit,schema:SCHEMA,revision:visit.revision+1,status,updatedAt:now.toISOString(),draft:attachPetIds(draft,family,visit.draft),photos:structuredClone(photos),reports:structuredClone(reports),renderState:status==='completed'&&!reportReady(reports)?'pending-render':reportReady(reports)?'ready':'not-requested',syncState:'waiting'};
}
export function assertRevision(existing,next){if(!existing){if(next.revision!==1)throw Error('找不到前一版資料，拒絕寫入');return;}if(existing.id!==next.id||existing.familyId!==next.familyId||existing.periodId!==next.periodId||next.revision!==existing.revision+1)throw Error('資料版本或歸檔位置衝突，本機原紀錄保留');}
