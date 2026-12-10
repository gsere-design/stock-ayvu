// Stock Ayvú: la app se guarda en el celular; los datos se actualizan cuando hay internet.
const V='stock-ayvu-v3';
const SHELL=['./','index.html','manifest.webmanifest','logo.png','icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL.concat('data.json'))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  if(u.pathname.endsWith('data.json')||e.request.mode==='navigate'){
    // primero internet; si no hay, lo guardado
    e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(V).then(ca=>ca.put(u.pathname.endsWith('data.json')?'data.json':'index.html',c))}return r})
      .catch(()=>caches.match(u.pathname.endsWith('data.json')?'data.json':'index.html')));
    return;
  }
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(n=>{const c=n.clone();caches.open(V).then(ca=>ca.put(e.request,c));return n})));
});
