import {q} from './db.js';
import {sendSystem} from './mail.js';
import {sendPushToUser,pushEnabled} from './push.js';

// Extrait d’un message, pour l’e-mail uniquement : premiers mots, 180 caractères au plus, coupés à un espace.
export function excerptOf(text,max=180){
 const s=String(text??'').replace(/\s+/g,' ').trim();
 if(!s)return '';
 if(s.length<=max)return s;
 const cut=s.slice(0,max);
 const sp=cut.lastIndexOf(' ');
 return (sp>max*0.6?cut.slice(0,sp):cut)+' …';
}

// Destinataires d’une notification : membres vérifiés et non retirés, ou propriétaire seul.
export async function recipients(sid,scope){
 const only=scope==='owner'?"and role='owner'":'';
 return (await q(`select id,email,name from users where service_id=$1 and verified=true and removed_at is null ${only}`,[sid])).rows;
}

// E-mail : contenu habituel, avec, si fourni, le début du message du client.
// Push : aucun contenu de message, seulement une invitation à ouvrir la plateforme.
export async function notify(sv,kind,{subject,lines,scope='team',excerpt=''}){
 if(!(sv.notify||{})[kind])return 0;
 const link=process.env.APP_URL||'';
 const title=`[${sv.name}] ${subject}`;
 const extra=excerpt?`\n\nDébut du message : « ${excerpt} »`:'';
 let sent=0;
 for(const r of await recipients(sv.id,scope)){
  try{
   await sendSystem(r.email,title,
    `Bonjour ${r.name},\n\n${lines.join('\n')}${extra}\n\nOuvrez la plateforme pour traiter ce point : ${link}\n\n— ${sv.name}\nMessage automatique.`);
   sent++;
  }catch(e){console.error('notify',kind,e.message)}
  if(pushEnabled()){
   try{await sendPushToUser(r.id,{title,body:'Ouvrez la plateforme pour voir le détail.',url:'/',tag:kind})}
   catch(e){console.error('notify push',kind,e.message)}
  }
 }
 return sent;
}
