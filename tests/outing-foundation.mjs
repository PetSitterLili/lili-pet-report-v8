import {newFamily,newPeriod,newVisit,makeAreas,newOuting,visitContext,buildSnapshot,outingProgress,sameVisitIdentity,verifyParents} from '../archive-model.mjs';
import {openArchive} from '../archive-store.mjs';
import {packageRecord,SyncEngine} from '../archive-sync.mjs';
import {sha256} from '../drive-vault.mjs';
// Isolated browser test; random test DB names; memory vault, no Google OAuth/network.
export async function testOuting(log=console.log){
 let checks=0;
 const ok=(label,value)=>{if(!value)throw Error('FAIL '+label);checks++;log('PASS '+label)};
 const rejected=async(label,fn)=>{let fail=false;try{await fn()}catch{fail=true}ok(label,fail)};
 const store=await openArchive('LiliOutingTest-'+crypto.randomUUID()),restore=await openArchive('LiliOutingRestore-'+crypto.randomUUID());
 try{
 const family=newFamily('虛構家庭',['測試貓']),period=newPeriod(family.id,'2026-12-16','2026-12-20',2,['2026-12-16','2026-12-20']);
 const areas=makeAreas(['一樓','二樓','三樓','四樓']);
 await store.saveFamily({...family,areas});await store.savePeriod(period);
 ok('template retains stable identifiers',makeAreas(['三樓','一樓'],areas)[0].id===areas[2].id);
 await rejected('duplicate area labels rejected',()=>makeAreas(['一樓','一樓']));
 const initial=newOuting(family.id,period.id,'2026-12-16','晚',areas);
 const draft=v=>({fields:{'i-h':family.name,'i-report-name':v.areaName||''},health:{},stoolGroups:[],archiveContext:visitContext(v)});
 const snap=v=>buildSnapshot({visit:v,family,period,draft:draft(v)});
 const snapshots=initial.map(snap);
 ok('four regional IDs, one outing ID',new Set(initial.map(v=>v.id)).size===4&&new Set(initial.map(v=>v.outingId)).size===1);
 await rejected('single regional journal cannot bypass atomic creation',()=>store.saveVisit(snapshots[0]));
 await rejected('missing zone rejects whole creation',()=>store.saveOuting(snapshots.slice(0,3)));
 ok('failed create leaves no visit or queue',(await store.list('visits')).length===0&&(await store.list('queue')).length===0);
 await rejected('duplicate area rejects whole creation',()=>store.saveOuting([...snapshots.slice(0,3),{...snapshots[0],id:snapshots[3].id,draft:{...snapshots[0].draft,archiveContext:{...snapshots[0].draft.archiveContext,id:snapshots[3].id}}}]));
 ok('duplicate failure leaves no records',(await store.list('visits')).length===0);
 const rows=await store.saveOuting(snapshots);
 ok('atomic creation stores four independent journals and queues',rows.length===4&&(await store.list('queue')).length===4);
 await rejected('same outing cannot be created again',()=>store.saveOuting(snapshots));
 const photo='data:image/png;base64,YQ==',reports=Object.fromEntries([1,2,3].map(n=>[n,new Blob(['test-jpeg-'+n],{type:'image/jpeg'})]));
 const done=await store.saveVisit(buildSnapshot({visit:rows[0],family,period,draft:{...draft(rows[0]),fields:{...draft(rows[0]).fields,'i-f':'A ONLY'}},photos:{p1:photo},reports,complete:true}));
 ok('one area ready is not one completed outing',outingProgress(await store.visitIndex()).completed===0&&outingProgress(await store.visitIndex()).completedJournals===1);
 ok('neighbor still empty',(await store.get('visits',rows[1].id)).draft.fields['i-f']===undefined&&Object.keys((await store.get('visits',rows[1].id)).photos).length===0);
 await rejected('unknown zone with missing label refused',()=>verifyParents({...rows[0],areaId:'a-unknown123',areaName:undefined},family,period));
 await rejected('wrong zone draft context refused',()=>buildSnapshot({visit:rows[1],family,period,draft:draft(rows[0])}));
 await rejected('zone metadata cannot be changed in place',()=>store.saveVisit({...done,areaId:areas[1].id,areaName:areas[1].name,revision:done.revision+1}));
 await rejected('completed journal cannot be demoted',()=>store.saveVisit({...done,status:'draft',revision:done.revision+1}));
 const payload=await packageRecord('visit',done);
 ok('cloud package keeps regional identity and only three final images',payload.payload.record.outingId===done.outingId&&payload.payload.record.areaId===done.areaId&&payload.assets.length===3&&payload.assets.every(a=>a.name.includes('一樓')));
 for(const row of rows.slice(1))await store.saveVisit(buildSnapshot({visit:row,family,period,draft:draft(row),reports,complete:true}));
 ok('four complete journals count as one completed outing',outingProgress(await store.visitIndex()).completed===1&&outingProgress(await store.visitIndex()).completedJournals===4);
 const legacy=newVisit(family.id,period.id,'2026-12-20','早');await store.saveVisit(buildSnapshot({visit:legacy,family,period,draft:draft(legacy),reports,complete:true}));
 ok('legacy journal stays independent',outingProgress(await store.visitIndex()).completed===2&&!Object.hasOwn(await store.get('visits',legacy.id),'outingId'));
 // In-memory implementation of immutable vault API, with actual package/hash checks.
 const files=[],blobs=new Map();
 const vault={async inventory(){return files.map(f=>structuredClone(f))},async find(key){return files.filter(f=>f.appProperties.key===key)},async put(asset){const old=files.find(f=>f.appProperties.key===asset.key);if(old)return old;const file={id:crypto.randomUUID(),name:asset.name,appProperties:{...asset.properties,key:asset.key,hash:asset.hash,role:asset.role}};if(await sha256(asset.blob)!==asset.hash)throw Error('hash');files.push(file);blobs.set(file.id,asset.blob);return file},async read(file,key,hash,role){const blob=blobs.get(file.id);if(file.appProperties.key!==key||file.appProperties.role!==role||await sha256(blob)!==hash)throw Error('bad asset');return blob}};
 const sync=await new SyncEngine(store,vault).sync();
 ok('simulated sync completed without errors',sync.errors.length===0&&sync.pushed===7);
 const recovered=await new SyncEngine(restore,vault).sync();
 ok('simulated restore completed',recovered.errors.length===0&&recovered.pulled===7);
 const restored=await restore.get('visits',done.id);
 ok('restore preserves region identity and original JPEG',sameVisitIdentity(restored,done)&&await sha256(restored.reports[1])===await sha256(done.reports[1]));
 ok('restored outing progress correct',outingProgress(await restore.visitIndex()).completed===2);
 await rejected('cloud cannot reassign existing region',()=>restore.acceptCloud('visit',{...restored,areaId:areas[1].id,areaName:areas[1].name,revision:restored.revision+1},restored.revision,{}));
 ok('rejected import preserves original identity',sameVisitIdentity(await restore.get('visits',done.id),restored));
 ok('partial cloud restore cannot count completed outing',outingProgress([restored]).completed===0);
 const partial=await openArchive('LiliOutingPartial-'+crypto.randomUUID());try{
 await partial.saveFamily({...family,areas});await partial.savePeriod(period);
 const zone=await restore.get('visits',rows[1].id);await partial.acceptCloud('visit',zone,null,{});
 await rejected('partial cloud outing cannot be duplicated by batch creation',()=>partial.saveOuting(snapshots));
 ok('partial cloud zone remains intact',(await partial.list('visits')).length===1&&sameVisitIdentity(await partial.get('visits',zone.id),zone));
 }finally{partial.close()}
 // Manual completion of sparse care is independent of report generation.
 const sparse=await openArchive('LiliOutingSparse-'+crypto.randomUUID());try{
 await sparse.saveFamily({...family,areas});await sparse.savePeriod(period);
 const slots=await sparse.saveOuting(newOuting(family.id,period.id,'2026-12-16','早',areas).map(snap));
 const outputOnly=await sparse.saveVisit(buildSnapshot({visit:slots[0],family,period,draft:draft(slots[0]),reports,complete:false}));
 let progress=outingProgress(await sparse.visitIndex());
 ok('all three rendered pages automatically count as care complete',progress.completedJournals===1&&progress.outputReadyJournals===1&&progress.completed===0);
 const partialOutput=buildSnapshot({visit:slots[0],family,period,draft:draft(slots[0]),reports:{1:reports[1]},complete:false});
 ok('partial or invalidated output without manual confirmation is not complete',outingProgress([partialOutput]).completedJournals===0);
 const photoOnly=await sparse.saveVisit(buildSnapshot({visit:slots[1],family,period,draft:draft(slots[1]),photos:{p1:photo},complete:true}));
 progress=outingProgress(await sparse.visitIndex());
 ok('photo-only area can be confirmed without all fields or rendered reports',photoOnly.status==='completed'&&photoOnly.renderState==='pending-render'&&progress.completedJournals===2&&progress.pendingOutputJournals===1);
 ok('manual confirmation does not mark neighboring zones complete',progress.groups[0].completed===2&&progress.completed===0);
 for(const v of slots.slice(2))await sparse.saveVisit(buildSnapshot({visit:v,family,period,draft:draft(v),complete:true}));
 progress=outingProgress(await sparse.visitIndex());
 ok('mixed automatic and manual completion counts as one outing',progress.completed===1&&progress.completedJournals===4&&progress.outputReadyJournals===1&&progress.pendingOutputJournals===3);
 ok('unfilled fields are not fabricated by confirmation',Object.keys((await sparse.get('visits',photoOnly.id)).draft.fields).length===2);
 const queued=(await sparse.list('queue')).find(q=>q.id===photoOnly.id);
 ok('confirmed care with no reports is queued as pending render, not synced',photoOnly.syncState==='pending-render'&&queued?.state==='pending-render');
 }finally{sparse.close()}
 // Removal test: previously synced records remain untouched in the vault.
 const source=await store.visitIndex(),group=source.filter(v=>v.outingId===done.outingId),other=source.find(v=>v.id===legacy.id);
 const inventoryBefore=JSON.stringify(await vault.inventory());
 await rejected('partial group removal refused',()=>store.setRemoved(group.slice(0,1),true));
 await store.setRemoved(group,true);
 ok('only selected outing removed', (await store.visitIndex()).length===1&&(await store.visitIndex())[0].id===other.id);
 const hidden=await store.visitIndex(null,null,{includeRemoved:true});
 ok('four original archived records remain',hidden.filter(v=>v.removedAt).length===4);
 await rejected('hidden row cannot be edited',()=>store.saveVisit({...done,revision:done.revision+1}));
 await rejected('hidden row cannot be imported',()=>store.acceptCloud('visit',done,done.revision,{}));
 const round=await new SyncEngine(store,vault).sync();
 ok('sync neither restores removed rows nor uploads removal flags',round.errors.length===0&&round.pushed===0&&round.pulled===0&&JSON.stringify(await vault.inventory())===inventoryBefore&&(await store.visitIndex()).length===1);
 await store.setRemoved(hidden.filter(v=>v.removedAt),false);
 const again=await new SyncEngine(store,vault).sync();
 ok('restore retains original cloud checkpoint, no extra files',again.errors.length===0&&again.pushed===0&&again.pulled===0&&JSON.stringify(await vault.inventory())===inventoryBefore&&(await store.visitIndex()).length===5);
 // Unsynced, completed visit must not be sent after removal.
 const unsyncedVisit=newVisit(family.id,period.id,'2026-12-20','晚');
 const unsynced=await store.saveVisit(buildSnapshot({visit:unsyncedVisit,family,period,draft:draft(unsyncedVisit),reports,complete:true}));
 await store.setRemoved([unsynced],true);
 const withheld=await new SyncEngine(store,vault).sync();
 ok('new removed visit never uploaded',withheld.errors.length===0&&withheld.pushed===0&&JSON.stringify(await vault.inventory())===inventoryBefore);
 // Period removal is local-only, reversible, and never cascades to original journals.
 await rejected('period containing completed records cannot be removed',()=>store.setPeriodRemoved(period,true));
 const empty=newPeriod(family.id,'2026-12-21','2026-12-21',1);
 await store.savePeriod(empty);await store.setPeriodRemoved(empty,true);
 const offlineRemoved=await new SyncEngine(store,vault).sync();
 ok('unsynced removed period never uploads',offlineRemoved.errors.length===0&&offlineRemoved.pushed===0&&JSON.stringify(await vault.inventory())===inventoryBefore);
 const hiddenPeriod=await store.get('periods',empty.id);
 const newDraft=newVisit(family.id,empty.id,empty.start,'早');
 await rejected('removed parent refuses new draft',()=>store.saveVisit(buildSnapshot({visit:newDraft,family,period:empty,draft:draft(newDraft)})));
 await store.setPeriodRemoved(hiddenPeriod,false);
 const firstUpload=await new SyncEngine(store,vault).sync();
 ok('restored empty period uploads exactly once',firstUpload.errors.length===0&&firstUpload.pushed===1);
 await new SyncEngine(restore,vault).sync();
 const storedEmpty=await store.get('periods',empty.id),beforePeriodRemoval=JSON.stringify(await vault.inventory());
 await store.setPeriodRemoved(storedEmpty,true);
 const localOnly=await new SyncEngine(store,vault).sync();
 ok('synced removed period stays hidden locally without new cloud files',localOnly.errors.length===0&&localOnly.pushed===0&&localOnly.pulled===0&&JSON.stringify(await vault.inventory())===beforePeriodRemoval&&!!(await store.get('periods',empty.id)).removedAt);
 const remoteVisit=await restore.saveVisit(buildSnapshot({visit:newDraft,family,period:empty,draft:draft(newDraft),reports,complete:true}));
 const remoteUpload=await new SyncEngine(restore,vault).sync();ok('other device can safely archive original period',remoteUpload.errors.length===0&&remoteUpload.pushed===1);
 const blocked=await new SyncEngine(store,vault).sync();
 ok('new cloud visit in removed period requires explicit recovery; no cloud overwrite',blocked.errors.some(e=>e.id===remoteVisit.id&&e.message.includes('恢復本機週期'))&&!await store.get('visits',remoteVisit.id));
 await store.setPeriodRemoved(await store.get('periods',empty.id),false);
 const safePull=await new SyncEngine(store,vault).sync();
 ok('restore period then sync retrieves exact remote report',safePull.errors.length===0&&safePull.pulled===1&&await sha256((await store.get('visits',remoteVisit.id)).reports[1])===await sha256(remoteVisit.reports[1]));
 return checks;
 }finally{store.close();restore.close()}
}
