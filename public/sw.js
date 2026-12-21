// Service worker : reçoit les notifications push et ouvre la plateforme au clic.
// Ce fichier doit rester à la racine du site (/sw.js) pour couvrir toute la plateforme.

self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));

self.addEventListener('push',event=>{
 let data={};
 try{data=event.data?event.data.json():{}}
 catch{data={body:event.data?event.data.text():''}}
 const title=String(data.title||'SAV · Votre espace').slice(0,120);
 const options={
  body:String(data.body||'').slice(0,300),
  tag:String(data.tag||'sav'),
  icon:'/img/icon-192.png',
  badge:'/img/icon-192.png',
  data:{url:String(data.url||'/')}
 };
 event.waitUntil(self.registration.showNotification(title,options));
});

self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const url=new URL(event.notification.data?.url||'/',self.location.origin).href;
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const client of windows){
   if(client.url.startsWith(self.location.origin)&&'focus' in client)return client.focus();
  }
  return self.clients.openWindow(url);
 })());
});
