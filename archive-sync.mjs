import {assertId,reportReady,sameVisitIdentity,validateVisitArea} from './archive-model.mjs';
import {sha256,jsonBlob,CloudConflict,AuthRequired} from './drive-vault.mjs';
const tables={family:'families',period:'periods',visit:'visits'},prefix={family:'f',period:'c',visit:'v'};
const hashValid=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
const conflict=m=>{throw new CloudConflict(m);};
class Paused extends Error{}
function check(continueFn){if(!continueFn())throw new Paused('暫停同步');}
function assertManifestProps(p){if(!tables[p.kind]||!hashValid(p.hash)||p.key!==p.hash||!hashValid(p.payloadHash)||!(p.parent==='-'||hashValid(p.parent))||!/^[1-9]\d*$/.test(p.rev)||!Number.isSafeInteger(Number(p.rev)))conflict('雲端版本索引格式不符');assertId(p.entity,prefix[p.kind]);}
export function resolveHeads(files){
 const groups=new Map();
 for(const f of files){const p=f.appProperties;if(p?.role!=='manifest')continue;assertManifestProps(p);const key=p.kind+':'+p.entity;if(!groups.has(key))groups.set(key,new Map());const graph=groups.get(key);
  const old=graph.get(p.hash);if(old&&['kind','entity','parent','rev','payloadHash'].some(k=>old.appProperties[k]!==p[k]))conflict('同一版本索引不一致');if(!old)graph.set(p.hash,f);
 }
 const results=new Map();
 for(const [key,graph] of groups){
  const children=new Set();let bad=false;
  for(const f of graph.values()){const p=f.appProperties;if(p.parent!=='-'){const parent=graph.get(p.parent);if(!parent||Number(parent.appProperties.rev)>=Number(p.rev))bad=true;else children.add(p.parent);}}
  const heads=[...graph.values()].filter(f=>!children.has(f.appProperties.hash));
  results.set(key,bad||heads.length!==1?{conflict:true,files:heads,graph}:{head:heads[0],graph});
 }
 return results;
}
function stripLocal(record){const {syncState,photos,reports,removedAt,...data}=record;return data;}
 // Display names only: never use these to resolve or validate cloud objects.
 function safeReportNamePart(value,max=60){
  const clean=String(value??'').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/g,' ').replace(/\s+/g,' ').trim().replace(/^[. ]+|[. ]+$/g,'');
  return Array.from(clean).slice(0,max).join('').trim();
 }
 function reportBackupName(record,page,hash){
  const family=safeReportNamePart(record.draft?.fields?.['i-h'])||'家庭未命名';
  const date=record.date,slot=safeReportNamePart(record.visitLabel,24);
  const pages={'1':'01飲食與補水','2':'02生理與醫囑','3':'03互動與驗收'};
  return [family,date,slot,safeReportNamePart(record.areaName,36),pages[page],record.id,hash.slice(0,12)].filter(Boolean).join('_')+'.jpg';
 }
export async function packageRecord(kind,record,{legacy=false}={}){
 assertId(record.id,prefix[kind]);if(kind==='visit')validateVisitArea(record);const assets=[],refs={photos:{},reports:{}};
 const reportOnly=kind==='visit'&&!legacy&&record.status==='completed'&&reportReady(record.reports);
 if(kind==='visit'){
  if(!reportOnly)for(const [slot,data] of Object.entries(record.photos||{})){
   if(!/^p\d+$/.test(slot)||typeof data!=='string'||!/^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(data))throw Error('原始照片格式不符');
   const blob=new Blob([data],{type:'text/plain'}),hash=await sha256(blob),role='original-photo',key=await sha256(record.id+'|'+slot+'|'+hash);
   refs.photos[slot]={key,hash};assets.push({key,hash,role,blob,name:record.id+'_'+slot+'_'+hash.slice(0,12)+'.dataurl',properties:{entity:record.id}});
  }
  for(const [page,blob] of Object.entries(record.reports||{})){
   if(!/^[123]$/.test(page)||!(blob instanceof Blob)||blob.type!=='image/jpeg'||!blob.size)throw Error('高清報告格式不符');
   const hash=await sha256(blob),role='report-jpeg',key=await sha256(record.id+'|report-'+page+'|'+hash);
   refs.reports[page]={key,hash};assets.push({key,hash,role,blob,name:reportBackupName(record,page,hash),properties:{entity:record.id}});
  }
 }
 const payload={record:{...stripLocal(record),...(reportOnly?{archiveMode:'report-only'}:{})},...(kind==='visit'?{refs}:{} )},payloadHash=await sha256(jsonBlob(payload));
 return {payload,payloadHash,assets};
}
async function readHead(vault,file){
 const p=file.appProperties;assertManifestProps(p);
 const blob=await vault.read(file,p.key,p.hash,'manifest'),body=JSON.parse(await blob.text());
 if(body.schema!==80||body.kind!==p.kind||body.entity!==p.entity||body.revision!==Number(p.rev)||body.parent!==p.parent||body.payloadHash!==p.payloadHash||await sha256(jsonBlob(body.payload))!==p.payloadHash)conflict('雲端清單內容與版本索引不符');
 const record=body.payload?.record;if(!record||record.id!==p.entity||record.revision!==body.revision||record.schema!==80)conflict('雲端資料識別不符');
 assertId(record.id,prefix[p.kind]);return body;
}
async function readAsset(vault,ref,role,entity,slot){
 if(!hashValid(ref?.key)||!hashValid(ref?.hash)||ref.key!==await sha256(entity+'|'+slot+'|'+ref.hash))conflict('雲端照片識別不符');
 const files=await vault.find(ref.key);if(!files.length)conflict('雲端報告或照片不完整');
 let blob;for(const f of files){if(f.appProperties?.entity!==entity)conflict('雲端照片家庭／趟次識別不符');blob=await vault.read(f,ref.key,ref.hash,role);}
 return blob;
}
async function unpack(vault,body,continueFn){
 const record=body.payload.record;if(body.kind!=='visit')return record;
 const photos={},reports={};for(const [slot,ref] of Object.entries(body.payload.refs?.photos||{})){check(continueFn);if(!/^p\d+$/.test(slot))conflict('未知照片位置');const blob=await readAsset(vault,ref,'original-photo',record.id,slot);const data=await blob.text();if(!/^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(data))conflict('雲端照片格式不符');photos[slot]=data;}
 for(const [n,ref] of Object.entries(body.payload.refs?.reports||{})){check(continueFn);if(!/^[123]$/.test(n))conflict('未知報告頁次');const blob=await readAsset(vault,ref,'report-jpeg',record.id,'report-'+n);reports[n]=new Blob([blob],{type:'image/jpeg'});}
 if(record.renderState==='ready'&&!reportReady(reports))conflict('完整報告缺頁，拒絕載入');
 return {...record,photos,reports};
}
export class SyncEngine{
 constructor(store,vault){this.store=store;this.vault=vault;this.running=false;}
 async inspectConflict(kind,id){
  if(this.running)throw Error('同步進行中，請稍後再查看');
  if(!tables[kind])throw Error('無效紀錄類型');assertId(id,prefix[kind]);
  const graph=resolveHeads(await this.vault.inventory()),entry=graph.get(kind+':'+id),local=await this.store.get(tables[kind],id);
  const files=entry?.conflict?entry.files:entry?.head?[entry.head]:[];
  const versions=[];
  for(const file of files){const body=await readHead(this.vault,file);versions.push({hash:file.appProperties.hash,payloadHash:body.payloadHash,remoteRevision:body.revision,record:await unpack(this.vault,body,()=>true)});}
  let eligible=kind==='visit'&&!!local&&!local.removedAt&&versions.length===1&&!entry?.conflict;
  if(eligible){const remote=versions[0].record;
   eligible=sameVisitIdentity(local,remote);
   for(const [k,parentId] of [['family',local.familyId],['period',local.periodId]]){
    const parent=graph.get(k+':'+parentId),cp=await this.store.cloudGet('head:'+k+':'+parentId),row=await this.store.get(tables[k],parentId);
    if(!parent?.head||parent.conflict||!cp||cp.hash!==parent.head.appProperties.hash||cp.localRevision!==row?.revision)eligible=false;
   }
  }
  return {kind,id,local,localHash:local?(await packageRecord(kind,local)).payloadHash:null,versions,eligible};
 }
 async chooseVisit({id,expectedLocalHash,expectedHead,choice,canChoose=()=>true}){
  if(this.running||!canChoose(id))throw Error('請先離開正在編輯的趟次');
  const view=await this.inspectConflict('visit',id),remote=view.versions[0];
  if(!view.eligible||view.localHash!==expectedLocalHash||remote?.hash!==expectedHead||!canChoose(id))throw Error('版本已變更或父層尚未一致，請重新比較');
  return this.store.resolveVisit({local:view.local,remote:remote.record,head:{hash:remote.hash,payloadHash:remote.payloadHash,remoteRevision:remote.remoteRevision},choice});
 }
 async sync({shouldContinue=()=>true,canImport=()=>true,onProgress=()=>{}}={}){
  if(this.running)return {busy:true,errors:[]};this.running=true;const errors=[],result={pushed:0,pulled:0,errors,paused:false};
  const blocked=new Set(),vault=this.vault,store=this.store;
  async function checkpoint(kind,record,file){
   const p=file.appProperties;await store.cloudPut('head:'+kind+':'+record.id,{hash:p.hash,payloadHash:p.payloadHash,localRevision:record.revision,remoteRevision:Number(p.rev)});
   if(kind==='visit'){const state=record.status==='completed'&&!reportReady(record.reports)?'pending-render':'synced';await store.markSync(record.id,record.revision,state,{familyId:record.familyId,periodId:record.periodId,visitId:record.id,revision:record.revision});}
  }
  try{
   check(shouldContinue);onProgress({phase:'inventory'});let inventory=await vault.inventory(),graph=resolveHeads(inventory);
   const indexedAssets=new Map();for(const file of inventory){const key=file.appProperties?.key;if(key){if(!indexedAssets.has(key))indexedAssets.set(key,[]);indexedAssets.get(key).push(file);}}
   for(const kind of ['family','period','visit']){
    const local=kind==='visit'?await store.visitIndex(null,null,{includeRemoved:true}):await store.list(tables[kind]),byId=new Map(local.map(v=>[v.id,v]));
    const ids=new Set([...byId.keys(),...[...graph.keys()].filter(k=>k.startsWith(kind+':')).map(k=>k.slice(kind.length+1))]);
    for(const id of ids){
     check(shouldContinue);const key=kind+':'+id;let row=byId.get(id);const remote=graph.get(key);let head=remote?.head;const cp=await store.cloudGet('head:'+key);
     try{
      if((kind==='visit'||kind==='period')&&row?.removedAt)continue;
      if(remote?.conflict)conflict('發現不同雲端版本，已保留兩份，需人工確認');
      if(!row&&!head)continue;
      if(cp&&(!head||!remote.graph.has(cp.hash)))conflict('已同步的雲端版本不存在，不會自行重建或刪除本機');
      let body=null;
      if(head){const p=head.appProperties;if(!cp||cp.hash!==p.hash||!row)body=await readHead(vault,head);}
      const parentRecord=row||body?.payload.record;
      if(kind==='visit'&&parentRecord&&(await store.get('periods',parentRecord.periodId))?.removedAt)throw Error('雲端仍有此週期的照護紀錄；請先恢復本機週期後再同步');
      if(kind==='period'&&blocked.has('family:'+parentRecord.familyId)||kind==='visit'&&(blocked.has('family:'+parentRecord.familyId)||blocked.has('period:'+parentRecord.periodId)))conflict('家庭或週期版本待確認，暫停這筆同步');
      if(row&&cp&&head?.appProperties.hash===cp.hash&&row.revision===cp.localRevision){
       // Retry interrupted acknowledgements without writing another cloud file.
       if(kind==='visit'&&!['synced','pending-render'].includes(row.syncState)){const full=await store.get('visits',id);if(full?.revision===row.revision)await checkpoint(kind,full,head);}
       continue;
      }
      if(!row){
       const restored=await unpack(vault,body,shouldContinue);check(shouldContinue);if(!canImport(kind,id))conflict('目前正在編輯此趟，保留本機工作區');
       await store.acceptCloud(kind,restored,null,{hash:head.appProperties.hash,payloadHash:head.appProperties.payloadHash,remoteRevision:Number(head.appProperties.rev)});result.pulled++;continue;
      }
      if(kind==='visit'){const full=await store.get('visits',id);if(!full||full.removedAt||full.revision!==row.revision)throw new Paused('本機趟次已變更');row=full;}
      // Unfinished work stays safely on the device; only complete, three-page journals are uploaded.
      if(kind==='visit'&&(row.status!=='completed'||!reportReady(row.reports)))continue;
      onProgress({phase:'prepare',kind,id});const pack=await packageRecord(kind,row);
      // An older full-source upload may have finished immediately before upgrading. Recognize its exact payload without creating a competing revision.
      if(kind==='visit'&&head&&Number(head.appProperties.rev)===row.revision&&head.appProperties.payloadHash!==pack.payloadHash ){const oldPack=await packageRecord(kind,row,{legacy:true});if(head.appProperties.payloadHash===oldPack.payloadHash){if(!body)await readHead(vault,head);await checkpoint(kind,row,head);continue;}}
      if(head&&head.appProperties.payloadHash===pack.payloadHash){if(!body)await readHead(vault,head);await checkpoint(kind,row,head);continue;}
      if(head&&(!cp||cp.hash!==head.appProperties.hash)){
       if(!cp||row.revision!==cp.localRevision)conflict('本機與雲端都有不同版本，不覆蓋任一份');
       const restored=await unpack(vault,body,shouldContinue);check(shouldContinue);if(!canImport(kind,id))conflict('目前正在編輯此趟，切換工作區後再同步');
       await store.acceptCloud(kind,restored,row.revision,{hash:head.appProperties.hash,payloadHash:head.appProperties.payloadHash,remoteRevision:Number(head.appProperties.rev)});result.pulled++;continue;
      }
      if(head&&row.revision<=Number(head.appProperties.rev))conflict('版本號不一致，停止上傳');
      const parent=head?.appProperties.hash||'-';
      if(kind==='visit')await store.markSync(id,row.revision,'syncing');
      const totalBytes=pack.assets.reduce((n,a)=>n+a.blob.size,0);let doneBytes=0,done=0;const remaining=[];
      for(const asset of pack.assets){check(shouldContinue);const files=indexedAssets.get(asset.key)||[];if(files.length===1&&vault.verifiedReceipt&&await vault.verifiedReceipt(asset,files[0])){done++;doneBytes+=asset.blob.size;}else remaining.push(asset);}
      onProgress({phase:'asset',kind,id,index:done,total:pack.assets.length,doneBytes,totalBytes,role:'verified'});
      for(const asset of remaining){check(shouldContinue);await vault.put(asset);done++;doneBytes+=asset.blob.size;onProgress({phase:'asset',kind,id,index:done,total:pack.assets.length,doneBytes,totalBytes,role:asset.role});}onProgress({phase:'commit',kind,id,doneBytes,totalBytes});
      check(shouldContinue);
      const current=await store.get(tables[kind],id);if(!current||current.removedAt||current.revision!==row.revision)throw new Paused('本機資料已更新');
      graph=resolveHeads(await vault.inventory());const fresh=graph.get(key);
      if(fresh?.conflict||(fresh?.head?.appProperties.hash||'-')!==parent)conflict('上傳期間雲端版本已變更，未覆蓋');
      const manifest={schema:80,kind,entity:id,revision:row.revision,parent,payloadHash:pack.payloadHash,payload:pack.payload},blob=jsonBlob(manifest),hash=await sha256(blob);
      const file=await vault.put({key:hash,hash,role:'manifest',blob,name:kind+'_'+id+'_v'+row.revision+'_'+hash.slice(0,12)+'.json',properties:{kind,entity:id,rev:String(row.revision),parent,payloadHash:pack.payloadHash}});
      // A race can create two immutable siblings; surface rather than choosing a winner.
      graph=resolveHeads(await vault.inventory());const after=graph.get(key);if(after?.conflict||after?.head&&after.head.appProperties.hash!==hash)conflict('雲端出現分支版本，兩份都保留');if(!after?.head)throw Error('等待 Drive 索引確認，稍後重試');
      await checkpoint(kind,row,file);result.pushed++;onProgress({kind,id,pushed:result.pushed,pulled:result.pulled});
     }catch(e){
      if(e instanceof Paused){if(kind==='visit'&&row)await store.markSync(id,row.revision,'waiting');throw e;}
      if(e instanceof AuthRequired){if(kind==='visit'&&row)await store.markSync(id,row.revision,'waiting');throw e;}
      blocked.add(key);errors.push({kind,id,conflict:e instanceof CloudConflict,message:e.message||'同步未完成'});
      if(kind==='visit'&&row)await store.markSync(id,row.revision,e instanceof CloudConflict?'conflict':'failed');
     }
    }
   }
  }catch(e){if(e instanceof Paused)result.paused=true;else throw e;}finally{this.running=false;}
  return result;
 }
}
