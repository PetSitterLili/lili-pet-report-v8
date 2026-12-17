// Only static, public application assets. Never cache Drive/OAuth requests, drafts or photos.
// Bump this cache version whenever a deployed shell asset changes.
const VERSION='lili-report-v8-independent-shell-31';
const paths=['index.html','manifest.json','archive-model.mjs','archive-store.mjs','archive-ui.mjs','archive-sync.mjs','drive-vault.mjs','drive-config.mjs','cat_black.png','cat_orange.png','cat_striped.png','cat_tortie.png','denicon.png','ig.png'];
const base=self.registration.scope,local=new Set(paths.map(p=>new URL(p,base).href));
const renderer='https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const cache=await caches.open(VERSION);
 await cache.addAll([...local].map(u=>new Request(u,{cache:'reload'})));
 try{const res=await fetch(renderer,{mode:'cors',cache:'reload'});if(res.ok)await cache.put(renderer,res);}catch{}
 // One-time bridge for RC1.2/1.3, whose pages have no update message handler.
 const old=await caches.keys();
 if(old.some(k=>['lili-report-v8-independent-shell-1','lili-report-v8-independent-shell-2','lili-report-v8-independent-shell-3'].includes(k)))await self.skipWaiting();
})()));
self.addEventListener('message',e=>{
 if(e.data?.type==='LILI_ACTIVATE_UPDATE')e.waitUntil(self.skipWaiting());
 if(e.data?.type==='LILI_SHELL_VERSION')e.ports[0]?.postMessage({version:VERSION});
});
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('lili-report-v8-independent-shell-')&&k!==VERSION)await caches.delete(k);await self.clients.claim();})()));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET')return;
 const url=new URL(e.request.url);
 if(e.request.mode==='navigate'&&url.origin===self.location.origin&&(url.href===base||url.pathname===new URL('index.html',base).pathname)){
  e.respondWith(caches.open(VERSION).then(async c=>(await c.match(new URL('index.html',base).href))||fetch(e.request)));return;
 }
 if(local.has(url.href)||url.href===renderer){
  e.respondWith(caches.open(VERSION).then(async c=>{const hit=await c.match(url.href);if(hit)return hit;const res=await fetch(e.request);if(res.ok||res.type==='opaque')await c.put(url.href,res.clone());return res;}));
 }
 // All other requests (Google Identity/Drive APIs, network data) pass through without caching.
});
