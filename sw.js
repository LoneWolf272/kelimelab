const CACHE='kelimelab-pwa-v157-live-duel-11';
const ASSETS=['./','./index.html','./local-transfer.js','./stability-v150.js','./cloud-v151.js?v=157.10','./duel-game.js?v=157.10','./duel.js?v=157.10','./duel.css?v=157.10','./cards-data.js','./grammar-data.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);try{await cache.addAll(ASSETS.map(path=>new Request(path,{cache:'reload'})));}catch(e){await caches.delete(CACHE);throw e;}})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('kelimelab-pwa-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{
 const req=event.request;
 const url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==self.location.origin)return;
 const asset=ASSETS.find(path=>new URL(path,self.registration.scope).href===url.href);
 if(req.mode==='navigate'){
  event.respondWith((async()=>{
   try {
    const response=await fetch(req,{cache:'no-cache'});
    if(response.status<500)return response;
   }catch{}
   const cache=await caches.open(CACHE);
   return await cache.match('./index.html')||Response.error();
  })());
 }else if(asset){
  event.respondWith((async()=>{
   const cache=await caches.open(CACHE);
   return await cache.match(asset)||fetch(req);
  })());
 }
});
