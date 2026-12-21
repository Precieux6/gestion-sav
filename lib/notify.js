import {q} from './db.js';
import {sendSystem} from './mail.js';
import {sendPushToUser,pushEnabled} from './push.js';

// Destinataires d’une notification : membres vérifiés et non retirés, ou propriétaire seul.
export async function recipients(sid,scope){
 const only=scope==='owner'?"and role='owner'":'';
 return (await q(`select id,email,name from users where service_id=$1 and verified=true and removed_at is null ${only}`,[sid])).rows;
}

// Chaque notification part par e-mail, et par push vers les appareils activés du destinataire.
// Le contenu est le même dans les deux canaux. Il ne comporte jamais le texte d’un client.
export async function notify(sv,kind,{subject,lines,scope='team'}){
 if(!(sv.notify||{})[kind])return 0;
 const link=process.env.APP_URL||'';
 const title=`[${sv.name}] ${subject}`;
 const body=lines.join(' ').slice(0,300);
 let sent=0;
 for(const r of await recipients(sv.id,scope)){
  try{
   await sendSystem(r.email,title,
    `Bonjour ${r.name},\n\n${lines.join('\n')}\n\nOuvrez la plateforme pour traiter ce point : ${link}\n\n— ${sv.name}\nMessage automatique.`);
   sent++;
  }catch(e){console.error('notify',kind,e.message)}
  if(pushEnabled()){
   try{await sendPushToUser(r.id,{title,body,url:'/',tag:kind})}
   catch(e){console.error('notify push',kind,e.message)}
  }
 }
 return sent;
}
