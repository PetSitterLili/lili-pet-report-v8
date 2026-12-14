// Drive adapter: immutable, app-owned files only. No delete/update API and no persistent token.
export const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.file';
export const ACCOUNT='petsitterlili2025@gmail.com';
const BASE='https://www.googleapis.com/drive/v3',UPLOAD='https://www.googleapis.com/upload/drive/v3/files';
const ROOT_NAME='ㄌㄌ保姆_數位照護日誌', APP='lili-report-v8', FIELDS='id,name,mimeType,parents,trashed,appProperties,size,md5Checksum';
const FOLDER='application/vnd.google-apps.folder';
const safe=s=>{if(typeof s!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(s))throw Error('無效雲端識別碼');return s;};
const prop=(key,value)=>"appProperties has { key='"+safe(key)+"' and value='"+safe(value)+"' }";
export async function sha256(value){const bytes=value instanceof Blob?await value.arrayBuffer():new TextEncoder().encode(String(value));return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');}
export function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v;}
export const jsonBlob=v=>new Blob([JSON.stringify(canonical(v))],{type:'application/json'});
export class CloudConflict extends Error{constructor(message){super(message);this.name='CloudConflict';}}
export class AuthRequired extends Error{constructor(message='Google 授權已到期，請重新連接；本機資料保留'){super(message);this.name='AuthRequired';}}
export class DriveVault{
 constructor(store,{fetcher=(...args)=>globalThis.fetch(...args),account=ACCOUNT,mode='production'}={}){if(!['production','test'].includes(mode))throw Error('無效日誌環境');this.store=store;this.fetcher=fetcher;this.account=account;this.mode=mode;this.app=mode==='test'?APP+'-test':APP;this.rootName=mode==='test'?ROOT_NAME+'_隔離測試':ROOT_NAME;this.bindingKey=mode==='test'?'drive-root-test':'drive-root';this.token=null;this.expires=0;this.root=null;this.sessions=new Map();}
 connected(){return !!this.token&&Date.now()<this.expires-10000&&!!this.root;}
 disconnect(){this.token=null;this.expires=0;this.root=null;this.sessions.clear();}
 async request(url,options={},raw=false,allowIncomplete=false){
  if(!this.token||Date.now()>=this.expires-10000)throw new AuthRequired();
  const u=new URL(url);if(u.protocol!=='https:'||u.hostname!=='www.googleapis.com'||!/^\/(drive\/v3\/|upload\/drive\/v3\/)/.test(u.pathname))throw Error('拒絕非指定 Drive API');
  let res;try{res=await this.fetcher(u.toString(),{...options,cache:'no-store',signal:options.signal||AbortSignal.timeout(options.method==='POST'||options.method==='PUT'?120000:45000),headers:{Authorization:'Bearer '+this.token,...options.headers}});}catch(e){if(e.name==='TimeoutError'||e.name==='AbortError')throw Error('Drive 網路回應逾時，已保留本機，稍後續傳');throw e;}
  if(res.status===401){this.disconnect();throw new AuthRequired();}
  if(allowIncomplete&&res.status===308)return res;
  if(!res.ok){const err=Error('Drive 操作未完成（'+res.status+'）');err.status=res.status;throw err;}
  return raw?res:res.json();
 }
 async list(q){const out=[];let pageToken;do{const params=new URLSearchParams({q,fields:'nextPageToken,files('+FIELDS+')',pageSize:'1000',spaces:'drive',...(pageToken?{pageToken}:{})});const x=await this.request(BASE+'/files?'+params);out.push(...(x.files||[]));pageToken=x.nextPageToken;}while(pageToken);return out;}
 async metadata(id){return this.request(BASE+'/files/'+safe(id)+'?fields='+encodeURIComponent(FIELDS));}
 async reserve(key){const localKey='drive-reservation:'+key;const cached=await this.store.cloudGet(localKey);if(cached?.fileId)return safe(cached.fileId);const x=await this.request(BASE+'/files/generateIds?count=1&space=drive');const fileId=safe(x.ids[0]);await this.store.cloudPut(localKey,{fileId});return fileId;}
 async connect(token,expiresIn){
  this.disconnect();this.token=token;this.expires=Date.now()+Number(expiresIn)*1000;
  try{
   const info=await this.request(BASE+'/about?fields=user(emailAddress)');
   if(info.user?.emailAddress?.toLowerCase()!==this.account.toLowerCase())throw Error('請使用ㄌㄌ保姆指定 Google 帳號');
   const roots=await this.list("trashed = false and mimeType = '"+FOLDER+"' and "+prop('liliApp',this.app)+' and '+prop('role','root'));
   if(roots.length>1)throw new CloudConflict('找到多個日誌根資料夾，停止同步，請先確認');
   const bound=await this.store.cloudGet(this.bindingKey);
   if(bound?.rootId&&(!roots.length||roots[0].id!==bound.rootId))throw new CloudConflict('原日誌資料夾不存在或已變更，請先確認，不會建立另一個根資料夾');
   if(roots.length===1){this.root=safe(roots[0].id);await this.verifyRoot();await this.store.cloudPut(this.bindingKey,{rootId:this.root,account:this.account});return;}
   const id=await this.reserve('root-'+this.app);const metadata={id,name:this.rootName,mimeType:FOLDER,appProperties:{liliApp:this.app,role:'root'}};
   try{await this.request(BASE+'/files?fields='+encodeURIComponent(FIELDS),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(metadata)});}catch(e){if(e.status!==409)throw e;}
   const root=await this.metadata(id);if(root.trashed||root.mimeType!==FOLDER||root.appProperties?.liliApp!==this.app||root.appProperties?.role!=='root')throw new CloudConflict('日誌根資料夾驗證失敗');
   const check=await this.list("trashed = false and mimeType = '"+FOLDER+"' and "+prop('liliApp',this.app)+' and '+prop('role','root'));
   if(check.length>1||check.length===1&&check[0].id!==id)throw new CloudConflict('發現不同日誌根資料夾，停止同步');
   this.root=id;await this.store.cloudPut(this.bindingKey,{rootId:id,account:this.account});
  }catch(e){this.disconnect();throw e;}
 }
 async verifyRoot(){if(!this.connected())throw new AuthRequired();const m=await this.metadata(this.root);if(m.trashed||m.mimeType!==FOLDER||m.appProperties?.liliApp!==this.app||m.appProperties?.role!=='root')throw new CloudConflict('專屬日誌資料夾已變更，停止同步');}
 validateFile(file,key,hash,role){const p=file.appProperties||{};if(file.trashed||!file.parents?.includes(this.root)||p.liliApp!==this.app||p.key!==key||p.hash!==hash||p.role!==role)throw new CloudConflict('雲端檔案識別或歸檔位置不符');return file;}
 async inventory(){await this.verifyRoot();return this.list("'"+safe(this.root)+"' in parents and trashed = false and "+prop('liliApp',this.app));}
 async find(key){if(!this.connected())throw new AuthRequired();return this.list("'"+safe(this.root)+"' in parents and trashed = false and "+prop('liliApp',this.app)+' and '+prop('key',key));}
 async read(file,key,hash,role){this.validateFile(file,key,hash,role);const meta=await this.metadata(file.id);this.validateFile(meta,key,hash,role);const response=await this.request(BASE+'/files/'+safe(meta.id)+'?alt=media',{},true);const blob=await response.blob();if(await sha256(blob)!==hash)throw new CloudConflict('雲端檔案內容校驗失敗，拒絕載入');return blob;}
 async upload(metadata,blob){
  const mime=blob.type||'application/octet-stream';
  if(blob.size>5*1024*1024){
   // Session URLs are capabilities: keep only in memory, never log or persist them.
   const key=metadata.id;let session=this.sessions.get(key);
   const size=blob.size,chunkSize=2*1024*1024;
   let offset=0;
   const received=res=>{
    const range=res.headers.get('Range');if(!range)return 0;
    const m=/^bytes=0-(\d+)$/.exec(range);if(!m||!Number.isSafeInteger(Number(m[1]))||Number(m[1])>=size)throw Error('Drive 續傳進度格式不符');
    return Number(m[1])+1;
   };
   if(session){
    try{
     const status=await this.request(session,{method:'PUT',headers:{'Content-Range':'bytes */'+size}},true,true);
     if(status.ok){this.sessions.delete(key);return status.json();}
     offset=received(status);
    }catch(e){if(e.status===404||e.status===410){this.sessions.delete(key);session=null;}else throw e;}
   }
   if(!session){
    const init=await this.request(UPLOAD+'?uploadType=resumable&fields='+encodeURIComponent(FIELDS),{method:'POST',headers:{'Content-Type':'application/json','X-Upload-Content-Type':mime,'X-Upload-Content-Length':String(size)},body:JSON.stringify(metadata)},true);
    session=init.headers.get('Location');if(!session)throw Error('Drive 未提供續傳網址');this.sessions.set(key,session);
   }
   try{
    while(offset<size){
     const end=Math.min(size,offset+chunkSize),part=blob.slice(offset,end,mime);
     const res=await this.request(session,{method:'PUT',headers:{'Content-Type':mime,'Content-Range':'bytes '+offset+'-'+(end-1)+'/'+size},body:part},true,true);
     if(res.ok){this.sessions.delete(key);return res.json();}
     const next=received(res);
     // Never guess offset when Range is unavailable; fail safely instead of looping.
     if(next<=offset||next>end)throw Error('Drive 尚未確認分段上傳進度，請重試');
     offset=next;
    }
    throw Error('Drive 尚未確認檔案完成');
   }catch(e){if(e.status===404||e.status===410)this.sessions.delete(key);throw e;}
  }
  const boundary='lili_'+crypto.randomUUID().replaceAll('-','');
  const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',JSON.stringify(metadata),'\r\n--'+boundary+'\r\nContent-Type: '+mime+'\r\n\r\n',blob,'\r\n--'+boundary+'--\r\n']);
  return this.request(UPLOAD+'?uploadType=multipart&fields='+encodeURIComponent(FIELDS),{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body});
 }
 async verifiedReceipt(asset,file){
  if(!file||!this.root||!file.md5Checksum)return false;
  this.validateFile(file,asset.key,asset.hash,asset.role);
  const receipt=await this.store.cloudGet('verified-asset:'+this.root+':'+asset.key);
  return !!(receipt?.fileId===file.id&&receipt.hash===asset.hash&&receipt.md5===file.md5Checksum&&receipt.size===asset.blob.size&&Number(file.size)===asset.blob.size);
 }
 async put({key,hash,role,name,blob,properties={}}){
  safe(key);safe(hash);safe(role);if(await sha256(blob)!==hash)throw Error('本機檔案校驗不一致');
  await this.verifyRoot();
  const files=await this.find(key);
  const receiptKey='verified-asset:'+this.root+':'+key;
  const verify=async(file)=>{
   this.validateFile(file,key,hash,role);
   const meta=await this.metadata(file.id);this.validateFile(meta,key,hash,role);
   const receipt=await this.store.cloudGet(receiptKey);
   // Only reuse a previously SHA-256-verified file whose server checksum, ID and size still agree.
   if(meta.md5Checksum&&receipt?.fileId===meta.id&&receipt.hash===hash&&receipt.md5===meta.md5Checksum&&Number(meta.size)===blob.size&&receipt.size===blob.size)return meta;
   await this.read(meta,key,hash,role);
   if(meta.md5Checksum&&Number(meta.size)===blob.size)await this.store.cloudPut(receiptKey,{fileId:meta.id,hash,md5:meta.md5Checksum,size:blob.size});
   return meta;
  };
  if(files.length){for(const file of files)await verify(file);return files[0];}
  const id=await this.reserve(this.root+'-'+key),metadata={id,name,mimeType:blob.type||'application/octet-stream',parents:[this.root],appProperties:{...properties,liliApp:this.app,key,hash,role}};
  try{await this.upload(metadata,blob);}catch(e){if(e.status!==409)throw e;}
  const meta=await this.metadata(id);await verify(meta);return meta;
 }
}
export function requestGoogleToken(clientId,account=ACCOUNT){
 if(!/^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId))return Promise.reject(Error('尚未設定日誌專用 OAuth Client ID'));
 if(!globalThis.google?.accounts?.oauth2)return Promise.reject(Error('Google 授權元件尚未載入，請確認網路'));
 return new Promise((resolve,reject)=>{
  const client=google.accounts.oauth2.initTokenClient({client_id:clientId,scope:DRIVE_SCOPE,include_granted_scopes:false,hint:account,callback:r=>{if(r.error)return reject(Error('Google 授權未完成'));if(!google.accounts.oauth2.hasGrantedAllScopes(r,DRIVE_SCOPE))return reject(Error('未取得必要的個別檔案權限'));const scopes=String(r.scope||'').split(/\s+/).filter(Boolean);if(scopes.some(s=>s!==DRIVE_SCOPE))return reject(Error('授權範圍超出日誌所需權限'));resolve({token:r.access_token,expiresIn:r.expires_in});},error_callback:()=>reject(Error('Google 授權視窗未完成'))});
  client.requestAccessToken({prompt:''});
 });
}
