// Envoi des notifications push (Web Push, clés VAPID). Un appareil qui ne répond plus (404 ou 410) est retiré automatiquement.
// Le contenu envoyé est celui de l’e-mail correspondant : jamais le texte d’un client.
import webpush from 'web-push';
import {q} from './db.js';

let ready=false;

// Actif seulement si les trois variables VAPID sont renseignées.
export function pushEnabled(){
 return !!(process.env.VAPID_PUBLIC_KEY&&process.env.VAPID_PRIVATE_KEY&&process.env.VAPID_SUBJECT);
}

function init(){
 if(ready)return;
 webpush.setVapidDetails(process.env.VAPID_SUBJECT,process.env.VAPID_PUBLIC_KEY,process.env.VAPID_PRIVATE_KEY);
 ready=true;
}

// Envoie une notification à tous les appareils abonnés d’un compte. Renvoie le nombre d’envois réussis.
export async function sendPushToUser(userId,payload){
 if(!pushEnabled())return 0;
 init();
 const subs=(await q('select id,endpoint,p256dh,auth from push_subscriptions where user_id=$1',[userId])).rows;
 let sent=0;
 for(const s of subs){
  try{
   await webpush.sendNotification(
    {endpoint:s.endpoint,keys:{p256dh:s.p256dh,auth:s.auth}},
    JSON.stringify(payload),
    {TTL:3600,urgency:'normal'}
   );
   sent++;
   await q('update push_subscriptions set last_sent_at=now() where id=$1',[s.id]);
  }catch(e){
   // 410 (Gone) : l’abonnement n’existe plus. 404 : même effet selon le service du navigateur.
   if(e.statusCode===410||e.statusCode===404){
    await q('delete from push_subscriptions where id=$1',[s.id]);
   }else{
    console.error('push',e.statusCode||'',e.message);
   }
  }
 }
 return sent;
}
