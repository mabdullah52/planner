const C='planner-v1';
const SHELL=['./','./index.html','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(SHELL)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
 e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp));return r}).catch(()=>caches.match(e.request).then(r=>r||caches.match('./index.html'))))});

self.addEventListener('push',e=>{
 let data={};try{data=e.data.json()}catch(err){try{data={body:e.data.text()}}catch(e2){}}
 const title=data.title||'Niyyah';
 const opts={body:data.body||'',icon:'icons/icon-192.png',badge:'icons/icon-192.png',tag:data.tag||undefined,renotify:!!data.tag,data:{url:data.url||'./'}};
 e.waitUntil(self.registration.showNotification(title,opts));
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 e.waitUntil(self.clients.matchAll({type:'window'}).then(list=>{
  for(const c of list)if('focus' in c)return c.focus();
  if(self.clients.openWindow)return self.clients.openWindow((e.notification.data&&e.notification.data.url)||'./');
 }));
});
