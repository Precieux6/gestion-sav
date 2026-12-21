// Routes des abonnements push, appelées via /api/team?module=push. Chaque appareil est lié au compte de l’espace en cours.
import {q} from './db.js';
import {session} from './actor.js';
import {pushEnabled,sendPushToUser} from './push.js';

const ENDPOINT_MAX=2000;
const clip=(s,n)=>String(s??'').trim().slice(0,n);
const fail=(res,c,error)=>res.status(c).json({error});

export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 const act=String(req.query.action||'');
 try{
  if(req.method==='GET'){
   // Clé publique : nécessaire au navigateur pour créer l’abonnement.
   if(act==='key'){
    if(!pushEnabled())return fail(res,503,'Notifications push non configurées par l’éditeur.');
    return res.json({key:process.env.VAPID_PUBLIC_KEY});
   }
   // Liste des appareils du compte. Aucune donnée sensible n’est renvoyée (ni endpoint, ni clés).
   const rows=(await q('select id,user_agent,created_at from push_subscriptions where user_id=$1 order by created_at desc',[me.id])).rows;
   return res.json({enabled:pushEnabled(),items:rows.map(r=>({id:Number(r.id),user_agent:r.user_agent||'',created_at:r.created_at}))});
  }
  if(req.method!=='POST')return res.status(405).end();

  if(act==='subscribe'){
   const sub=req.body?.subscription||{};
   const endpoint=clip(sub.endpoint,ENDPOINT_MAX);
   const p256dh=clip(sub.keys?.p256dh,200),auth=clip(sub.keys?.auth,200);
   if(!/^https:\/\//.test(endpoint)||!p256dh||!auth)return fail(res,400,'Abonnement invalide.');
   // Un même appareil qui change de compte ou d’espace est rattaché au nouveau compte.
   await q(`insert into push_subscriptions(user_id,endpoint,p256dh,auth,user_agent) values($1,$2,$3,$4,$5)
     on conflict(endpoint) do update set user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,user_agent=excluded.user_agent`,
    [me.id,endpoint,p256dh,auth,clip(req.body?.user_agent,200)]);
   return res.json({ok:true});
  }

  if(act==='unsubscribe'){
   const endpoint=clip(req.body?.endpoint,ENDPOINT_MAX);
   await q('delete from push_subscriptions where user_id=$1 and endpoint=$2',[me.id,endpoint]);
   return res.json({ok:true});
  }

  if(act==='remove'){
   const id=Number(req.body?.id);
   if(!Number.isInteger(id)||id<=0)return fail(res,400,'Appareil invalide.');
   await q('delete from push_subscriptions where id=$1 and user_id=$2',[id,me.id]);
   return res.json({ok:true});
  }

  if(act==='test'){
   const n=await sendPushToUser(me.id,{title:`[${sv.name}] Test`,body:'Les notifications fonctionnent sur cet appareil.',url:'/',tag:'test'});
   return res.json({ok:true,sent:n});
  }

  return fail(res,400,'Action inconnue.');
 }catch(e){
  console.error('push-api',e);
  res.status(500).json({error:'Erreur serveur'});
 }
}
