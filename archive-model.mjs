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
// An outing groups independent visit records. Never infer grouping from date or labels.
export function validateAreas(areas){
 if(!Array.isArray(areas)||areas.length<2)throw Error('多區域照護至少需要兩區');
 const ids=new Set(),names=new Set();
 for(const a of areas){assertId(a.id,'a');if(typeof a.name!=='string'||!a.name.trim()||a.name!==a.name.trim()||ids.has(a.id)||names.has(a.name))throw Error('區域名稱或識別碼重複、無效');ids.add(a.id);names.add(a.name);}
 return areas;
}
export function makeAreas(names,previous=[]){
 const list=names.map(clean).filter(Boolean);if(new Set(list).size!==list.length)throw Error('區域名稱不得重複');
 return validateAreas(list.map(name=>({id:previous.find(a=>a.name===name)?.id||newId('a'),name})));
}
export function newOuting(familyId,periodId,date,visitLabel,areas){
 validateAreas(areas);const outingId=newId('o');
 return areas.map(a=>({...newVisit(familyId,periodId,date,visitLabel),outingId,areaId:a.id,areaName:a.name,outingAreas:structuredClone(areas)}));
}
export function validateVisitArea(v){
 const keys=['outingId','areaId','areaName','outingAreas'];
 if(!keys.some(k=>Object.hasOwn(v,k)))return v;
 assertId(v.outingId,'o');assertId(v.areaId,'a');validateAreas(v.outingAreas);
 if(typeof v.areaName!=='string'||!v.areaName||v.outingAreas.find(a=>a.id===v.areaId)?.name!==v.areaName)throw Error('照護區域與本次到府不一致');
 return v;
}
function areaIdentity(v){return JSON.stringify([v.outingId??null,v.areaId??null,v.areaName??null,v.outingAreas?.map(a=>[a.id,a.name])??null]);}
export function visitContext(v){
 return {id:v.id,familyId:v.familyId,periodId:v.periodId,date:v.date,visitLabel:v.visitLabel,...(v.outingId?{outingId:v.outingId,areaId:v.areaId,areaName:v.areaName,outingAreas:structuredClone(v.outingAreas)}:{})};
}
export function sameVisitIdentity(a,b){return a.id===b.id&&a.familyId===b.familyId&&a.periodId===b.periodId&&a.date===b.date&&a.visitLabel===b.visitLabel&&areaIdentity(a)===areaIdentity(b);}
export function sameOuting(a,b){
 return !!a.outingId&&a.outingId===b.outingId&&a.familyId===b.familyId&&a.periodId===b.periodId&&a.date===b.date&&a.visitLabel===b.visitLabel&&JSON.stringify(a.outingAreas?.map(x=>[x.id,x.name]))===JSON.stringify(b.outingAreas?.map(x=>[x.id,x.name]));
}
export function verifyOutingPeers(record,records){
 validateVisitArea(record);if(!record.outingId)return;
 for(const other of records){if(other.id===record.id||other.outingId!==record.outingId)continue;
  if(!sameOuting(record,other)||record.areaId===other.areaId)throw Error('多區域到府識別衝突，原紀錄保留');
 }
}
// Explicit confirmation is an alternative to complete, current three-page output.
// Preserve the original single-area completion rule.
export function careComplete(v){return !v.finalChecklistPending&&(v.status==='completed'||(!!v.outingId&&v.renderState==='ready'));}
export function outingProgress(visits){
 const groups=new Map();
 for(const v of visits){validateVisitArea(v);const key=v.outingId||v.id;let group=groups.get(key);
  if(!group){group={key,expected:v.outingAreas?.length||1,records:[]};groups.set(key,group);}
  if(group.records.some(r=>r.id===v.id))throw Error('重複日誌識別碼');
  verifyOutingPeers(v,group.records);group.records.push(v);
 }
 // Either a manually confirmed area or a fully rendered area counts as done.
 // Manual confirmation does not fabricate content or change output/backup readiness.
 const rows=[...groups.values()].map(g=>({...g,completed:g.records.filter(careComplete).length,outputReady:g.records.filter(v=>v.renderState==='ready').length}));
 return {started:rows.length,completed:rows.filter(g=>g.completed===g.expected).length,journals:visits.length,completedJournals:visits.filter(careComplete).length,outputReadyJournals:visits.filter(v=>v.renderState==='ready').length,pendingOutputJournals:visits.filter(v=>v.status==='completed'&&v.renderState!=='ready').length,groups:rows};
}
// A whole outing is one visit, even if it has several independently completed areas.
export function finalVisitReminder(period,visits,current){
 if(!current||current.removedAt||current.periodId!==period.id||current.familyId!==period.familyId||careComplete(current))return null;
 const scope=visits.filter(v=>!v.removedAt&&v.familyId===period.familyId&&v.periodId===period.id);
 const before=outingProgress(scope),key=current.outingId||current.id,group=before.groups.find(g=>g.key===key);
 // Only the completion of the whole outing can trigger a key-return reminder.
 if(!group||group.completed!==group.expected-1||group.records.length!==group.expected||!group.records.some(v=>v.id===current.id&&!careComplete(v)))return null;
 const completed=before.completed+1,expected=Number.isSafeInteger(period.expectedVisits)&&period.expectedVisits>0?period.expectedVisits:null;
 const lastDate=period.serviceDates?.at(-1)||period.end,onLastDate=current.date===lastDate;
 const otherUnfinished=before.groups.filter(g=>g.key!==key&&g.completed!==g.expected).length;
 // Either the scheduled final service date or reaching the planned count is sufficient
 // for a reminder. A mismatch warrants verification, not silence or a false confirmation.
 if(!onLastDate&&(expected===null||completed<expected))return null;
 return {completed,expected,confirmed:onLastDate&&completed===expected&&!otherUnfinished,lastDate,onLastDate,otherUnfinished};
}
// Read-only history presentation; IDs, not dates or labels, determine outing identity.
export function historyByDate(visits,{familyId,periodId,today=localDate()}={}){
 const scope=visits.filter(v=>!v.removedAt&&(!familyId||v.familyId===familyId)&&(!periodId||v.periodId===periodId));
 const groups=outingProgress(scope).groups.map(g=>{
  const first=g.records[0],order=first.outingAreas?.map(a=>a.id)||[];
  const records=[...g.records].sort((a,b)=>order.indexOf(a.areaId)-order.indexOf(b.areaId)||a.id.localeCompare(b.id));
  const createdAt=records.map(v=>v.createdAt||'').sort()[0]||'';
  const resume=records.find(v=>!careComplete(v))||null;
  return {...g,records,date:first.date,visitLabel:first.visitLabel||'',periodId:first.periodId,familyId:first.familyId,createdAt,resumeId:resume?.id||null};
 }).sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt)||a.key.localeCompare(b.key));
 const dates=[];
 for(const g of groups){
  if(dates.at(-1)?.date!==g.date)dates.push({date:g.date,outings:[]});
  dates.at(-1).outings.push(g);
 }
 const incomplete=groups.filter(g=>g.completed<g.expected);
 return {dates,incomplete,todayIncomplete:incomplete.filter(g=>g.date===today)};
}
// Human-readable duplicate numbers are only presentation, never archive identity.
export function historyOrdinals(visits){
 const {dates}=historyByDate(visits),out=new Map();
 for(const day of dates){
  const labels=new Map();
  for(const g of day.outings){const key=JSON.stringify([g.familyId,g.visitLabel]);if(!labels.has(key))labels.set(key,[]);labels.get(key).push(g);}
  for(const rows of labels.values())if(rows.length>1)[...rows].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.key.localeCompare(b.key)).forEach((g,i)=>out.set(g.key,i+1));
 }
 return out;
}
export function verifyParents(visit,family,period){validateVisitArea(visit);assertId(visit.id,'v');assertId(family.id,'f');assertId(period.id,'c');if(period.removedAt)throw Error('照護週期已移除，請先恢復週期');if(visit.familyId!==family.id||period.familyId!==family.id||visit.periodId!==period.id)throw Error('家庭、週期或趟次不相符，拒絕儲存');validDate(visit.date);if(!periodAllowsDate(period,visit.date))throw Error('照護日期不在指定週期或服務日期內');}
export function attachPetIds(draft,family,previousDraft=null){
 const result=structuredClone(draft),roster=family.pets,prior=previousDraft?.health||{};
 const map=(names,refs=[])=>Array.isArray(names)?names.map(name=>{const retained=refs.filter(r=>r.name===name&&r.petId&&roster.some(p=>p.id===r.petId));if(retained.length===1)return {name,petId:retained[0].petId};const active=roster.filter(p=>p.active&&p.name===name);const matches=active.length?active:roster.filter(p=>p.name===name);return {name,petId:matches.length===1?matches[0].id:null};}):[];
 const h=result.health;if(h){for(const k of ['observations','medical','body'])for(const item of h[k]||[]){const previous=(prior[k]||[]).filter(o=>o.key===item.key&&o.label===item.label);const refs=previous.flatMap(o=>o.petRefs||[]);item.petRefs=map(item.pets,[...new Map(refs.map(r=>[r.name+'|'+r.petId,r])).values()]);}h.otherPetRefs=map(h.otherPets,prior.otherPetRefs);h.vomitPetRefs=map(h.vomitPets,prior.vomitPetRefs);h.notePetRefs=map(h.notePets,prior.notePetRefs);}
 return result;
}
// Preserve saved follow-up reasons; route only when supported by their original source.
const stoolFollowMap={'偏乾':'便便偏乾','成形但稍軟':'軟便','稍軟':'軟便','軟便':'軟便','糊狀':'糊狀便便','稀便':'腹瀉','色澤異常':'便便色澤異常','份量偏少':'便便份量偏少'};
const namedReason=(names,reason)=>(Array.isArray(names)&&names.length?names.join('、')+'：':'')+reason;
export function historyFollowReasons(draft={}){
 const h=draft.health||{},health=new Set(),stool=new Set();
 for(const o of h.observations||[])if(o.follow&&o.choice)health.add(namedReason(o.pets,o.choice));
 for(const o of h.body||[])if(o.label)health.add(namedReason(o.pets,o.label));
 if(h.vomit==='有')health.add(namedReason(h.vomitPets,'嘔吐'));
 if(h.manualFollow)health.add('手動標記持續留意');
 for(const g of draft.stoolGroups||[]){
  if(g.valid!==false&&/^\d+$/.test(String(g.count??''))&&Number(g.count)===0)continue;
  for(const st of (g.states?.length?g.states:[{tags:g.tags||{}}]))for(const tag of Object.values(st.tags||{}))if(stoolFollowMap[tag])stool.add(stoolFollowMap[tag]);
 }
 const raw=[...new Set((draft.followReasons||[]).filter(x=>typeof x==='string'&&x.trim()))],excretion=[],unclassified=[];
 for(const reason of raw){
  if(stool.has(reason)||(!health.has(reason)&&['便便偏乾','糊狀便便','便便色澤異常','便便份量偏少'].includes(reason)))excretion.push(reason);
  else if(!health.has(reason))unclassified.push(reason);
 }
 return {excretion,unclassified};
}
// Family-local, read-only projection: never infer a historical pet ID from a current name.
export function healthHistory(family,visits,{periodId=null}={}){
 const pets=(family.pets||[]).map(p=>({petId:p.id,name:p.name,active:p.active,rows:[]}));
 const byId=new Map(pets.map(p=>[p.petId,p])),shared=[],unknown=[];
 const scope=visits.filter(v=>v.familyId===family.id&&(!periodId||v.periodId===periodId)&&!v.removedAt&&careComplete(v))
  .sort((a,b)=>b.date.localeCompare(a.date)||String(b.createdAt||'').localeCompare(String(a.createdAt||''))||a.id.localeCompare(b.id));
 let recordedJournals=0;
 for(const v of scope){
  const h=v.draft?.health||{},items=[],flags=historyFollowReasons(v.draft);
  const add=(kind,key,label,value,note,refs,names,extra={})=>items.push({kind,key,label,value:String(value??''),note:String(note??''),refs:Array.isArray(refs)?refs:[],names:Array.isArray(names)?names:[],...extra});
  const obs=Array.isArray(h.observations)?h.observations:[];
  for(const o of obs)if(o.choice||o.phrase)add('observation',o.key,o.label||o.key,o.choice,o.phrase,o.petRefs,o.pets,{follow:!!o.follow,groupKey:o.groupKey||o.key,unassignedGroup:obs.filter(x=>x.key===o.key).length>1});
  for(const o of h.medical||[])if(o.label)add('medical',o.key,'醫囑執行',o.label,'',o.petRefs,o.pets);
  for(const o of h.body||[])if(o.label||o.note)add('body',o.key,'身體觀察',o.label,o.note,o.petRefs,o.pets,{follow:true});
  if(clean(h.other))add('medical','other','其他醫囑',h.other,'',h.otherPetRefs,h.otherPets);
  if(clean(h.vomit)||clean(h.vomitNote))add('vomit','vomit','嘔吐觀察',h.vomit,[clean(h.vomitNote),h.vomit==='有'&&h.vomitCleaned?'嘔吐物已清理':''].filter(Boolean).join('；'),h.vomitPetRefs,h.vomitPets,{follow:h.vomit==='有'});
  if(clean(v.draft?.fields?.['i-m']))add('note','note','補充說明',v.draft.fields['i-m'],'',h.notePetRefs,h.notePets);
  if(h.manualFollow)add('follow','manual','持續留意','手動標記','','',[],{follow:true});
  for(const reason of flags.unclassified)add('follow','legacy-flag','原紀錄提醒（未分類）',reason,'',[],[],{follow:true,unassignedGroup:true});
  for(const [key,label] of [['energy','原精神活力'],['appetite','原食慾狀態'],['mood','原心情與互動']]){
   const original=v.draft?.legacyHealth?.[key]??(!obs.some(o=>o.key===key)?(v.draft?.choices||[]).find(c=>Array.isArray(c)&&c[0]===key)?.[1]:undefined);if(original!==undefined&&original!==null&&original!=='')add('legacy',key,label,original,'',[],[],{unassignedGroup:true});
  }
  if(items.length)recordedJournals++;
  const meta={visitId:v.id,outingId:v.outingId||null,periodId:v.periodId,date:v.date,visitLabel:v.visitLabel||'',areaId:v.areaId||null,areaName:v.areaName||'',createdAt:v.createdAt||'',renderState:v.renderState||'',syncState:v.syncState||''};
  const rows=new Map(),common=[],unresolved=[];
  for(const item of items){
   const {refs,names,unassignedGroup,...data}=item;
   const assigned=new Set(),unresolvedNames=new Set(),recordedNames=new Set();
   for(const r of refs){
    if(!r||typeof r!=='object'){if(typeof r==='string')unresolvedNames.add(r);continue;}
    if(r.name)recordedNames.add(r.name);
    if(r.petId&&byId.has(r.petId)){
     if(!assigned.has(r.petId)){if(!rows.has(r.petId))rows.set(r.petId,[]);rows.get(r.petId).push({...data,recordedName:String(r.name||'')});assigned.add(r.petId);}
    }else unresolvedNames.add(String(r.name||'未辨識毛寶'));
   }
   for(const name of names)if(typeof name==='string'&&!recordedNames.has(name))unresolvedNames.add(name);
   if(unresolvedNames.size)unresolved.push({...data,names:[...unresolvedNames],reason:'未有可確認的穩定識別碼'});
   if(!assigned.size&&!unresolvedNames.size){
    if(unassignedGroup||refs.length||names.length)unresolved.push({...data,names:[],reason:'未指定或無法確認個別毛寶'});
    else common.push(data);
   }
  }
  for(const [id,records] of rows)byId.get(id).rows.push({...meta,items:records});
  if(common.length)shared.push({...meta,items:common});
  if(unresolved.length)unknown.push({...meta,items:unresolved});
 }
 return {pets,shared,unknown,completedJournals:scope.length,recordedJournals,unrecordedJournals:scope.length-recordedJournals};
}
// Read-only family-wide excretion history. An area is identified by its stable ID.
// Original fixed urine fields/choices remain valid; new rows extend the same
// key pattern. A blank placeholder is not a recorded observation.
export function urineGroupsFromDraft(draft={}){
 const fields=draft.fields||{},choices=Array.isArray(draft.choices)?draft.choices:[],ids=new Set();
 for(const key of Object.keys(fields)){const m=/^urine-count-([1-9]\d*)$/.exec(key);if(m&&Number.isSafeInteger(Number(m[1])))ids.add(Number(m[1]));}
 for(const c of choices){if(!Array.isArray(c))continue;const m=/^urine-size-([1-9]\d*)$/.exec(c[0]);if(m&&Number.isSafeInteger(Number(m[1])))ids.add(Number(m[1]));}
 return [...ids].sort((a,b)=>a-b).map(id=>({id,raw:String(fields['urine-count-'+id]??'').trim(),sizes:[...new Set(choices.filter(c=>Array.isArray(c)&&c[0]==='urine-size-'+id&&typeof c[1]==='string'&&c[1]).map(c=>c[1]))]})).filter(g=>g.raw||g.sizes.length);
}
export function stoolGroupHasData(g){
 const states=Array.isArray(g.states)&&g.states.length?g.states:[{tags:g.tags||{},note:''}];
 return !!(clean(g.count)||clean(g.location)||clean(g.note)||states.some(s=>Object.values(s.tags||{}).some(Boolean)||clean(s.note)));
}
export function stoolGroupsFromDraft(draft={}){
 const groups=Array.isArray(draft.stoolGroups)&&draft.stoolGroups.length?draft.stoolGroups:draft.fields?.['poop-count']!==undefined?[{count:draft.fields['poop-count']}]:[];
 return groups.filter(stoolGroupHasData);
}
export function excretionHistory(family,visits,{periodId=null}={}){
 const areas=new Map(),roster=new Map((family.areas||[]).map(a=>[a.id,a.name]));
 const scope=visits.filter(v=>v.familyId===family.id&&(!periodId||v.periodId===periodId)&&!v.removedAt&&careComplete(v))
  .sort((a,b)=>b.date.localeCompare(a.date)||String(b.createdAt||'').localeCompare(String(a.createdAt||''))||a.id.localeCompare(b.id));
 const exact=(raw,valid=true)=>valid!==false&&/^\d+$/.test(raw)&&Number.isSafeInteger(Number(raw))?Number(raw):null;
 const measure=(raw,count)=>({raw,count,kind:count!==null?'exact':raw?'text':'unrecorded'});
 const totals=groups=>{
  const known=groups.filter(g=>g.quantity.count!==null),sum=known.reduce((n,g)=>n+g.quantity.count,0);
  const count=known.length&&Number.isSafeInteger(sum)?sum:null;
  return {count,complete:groups.length>0&&known.length===groups.length&&count!==null,recorded:groups.length>0};
 };
 let recordedJournals=0;
 for(const v of scope){
  const draft=v.draft||{},fields=draft.fields||{},choices=Array.isArray(draft.choices)?draft.choices:[];
  const rawGroups=stoolGroupsFromDraft(draft);
  const stool=rawGroups.map((g,i)=>{
   const raw=String(g.count??'').trim(),states=(Array.isArray(g.states)&&g.states.length?g.states:[{tags:g.tags||{},note:''}]).map((st,j)=>({number:j+1,tags:{...(st.tags||{})},note:String(st.note??'')})).filter(st=>Object.values(st.tags).some(Boolean)||clean(st.note));
   return {number:i+1,quantity:measure(raw,exact(raw,g.valid)),legacyLocation:String(g.location??''),note:String(g.note??''),states};
  }).filter(g=>g.quantity.raw||clean(g.legacyLocation)||clean(g.note)||g.states.length);
  const urine=urineGroupsFromDraft(draft).map((g,i)=>({number:i+1,quantity:measure(g.raw,exact(g.raw)),sizes:g.sizes}));
  const note=String(fields['i-p']??''),legacy=String(draft.legacyHealth?.toilet??choices.find(c=>Array.isArray(c)&&c[0]==='toilet')?.[1]??''),followReasons=historyFollowReasons(draft).excretion;
  // Litter-area maintenance is a care action, not evidence of stool or urine.
  const maintenance=[...new Set(choices.filter(c=>Array.isArray(c)&&c[0]==='toilet-actions'&&typeof c[1]==='string'&&clean(c[1])).map(c=>c[1]))];
  const hasData=!!(stool.length||urine.length||clean(note)||clean(legacy)||followReasons.length);
  if(hasData)recordedJournals++;
  const key=v.areaId||'single-area';
  if(!areas.has(key))areas.set(key,{key,areaId:v.areaId||null,name:v.areaId?(roster.get(v.areaId)||v.areaName||'原區域'):'一般單區',rows:[]});
  areas.get(key).rows.push({visitId:v.id,outingId:v.outingId||null,periodId:v.periodId,date:v.date,visitLabel:v.visitLabel||'',createdAt:v.createdAt||'',areaName:v.areaName||'',stool,urine,stoolTotal:totals(stool),urineTotal:totals(urine),note,legacy,followReasons,maintenance,hasData});
 }
 const rank=new Map((family.areas||[]).map((a,i)=>[a.id,i]));
 return {areas:[...areas.values()].sort((a,b)=>(rank.get(a.key)??Number.MAX_SAFE_INTEGER)-(rank.get(b.key)??Number.MAX_SAFE_INTEGER)||a.name.localeCompare(b.name,'zh-Hant')||a.key.localeCompare(b.key)),completedJournals:scope.length,recordedJournals,unrecordedJournals:scope.length-recordedJournals};
}
export function reportReady(reports){return [1,2,3].every(n=>reports?.[n] instanceof Blob&&reports[n].size>0&&reports[n].type==='image/jpeg');}
export function buildSnapshot({visit,family,period,draft,photos={},reports={},complete=false,blockProgress,holdCompletion=false,finalChecklist,now=new Date()}){
 verifyParents(visit,family,period);if(!draft||typeof draft!=='object')throw Error('沒有可保存的照護資料');
 if(visit.outingId&&(!draft.archiveContext||!sameVisitIdentity(visit,draft.archiveContext)))throw Error('區域草稿與歸檔識別不一致');
 if(complete&&Object.keys(draft.legacyHealth||{}).some(k=>['energy','appetite','mood'].includes(k)))throw Error('請先確認舊版星等觀察');
 const held=!!holdCompletion&&visit.status!=='completed';
 const status=held?'draft':complete||visit.status==='completed'||(visit.outingId&&reportReady(reports))?'completed':'draft';
 const base={...visit};delete base.finalChecklistPending;
 if(blockProgress!==undefined&&(!Array.isArray(blockProgress)||blockProgress.length!==6||blockProgress.some(v=>!['pending','editing','rendered'].includes(v))))throw Error('區塊進度格式錯誤');
 return {...base,...(held?{finalChecklistPending:true}:{}),...(finalChecklist?{finalChecklist:structuredClone(finalChecklist)}:{}),...(blockProgress!==undefined?{blockProgress}:{}),schema:SCHEMA,revision:visit.revision+1,status,updatedAt:now.toISOString(),draft:attachPetIds(draft,family,visit.draft),photos:structuredClone(photos),reports:structuredClone(reports),renderState:status==='completed'&&!reportReady(reports)?'pending-render':reportReady(reports)?'ready':'not-requested',syncState:'waiting'};
}
export function assertRevision(existing,next){if(!existing){if(next.revision!==1)throw Error('找不到前一版資料，拒絕寫入');return;}if(!sameVisitIdentity(existing,next)||next.revision!==existing.revision+1)throw Error('資料版本或歸檔位置衝突，本機原紀錄保留');}
