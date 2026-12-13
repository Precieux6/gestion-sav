import {q} from './db.js';
import {sendSystem} from './mail.js';

// Notifications par e-mail uniquement. Le contenu des messages clients n’est jamais inclus.
// Les réglages (urgent, sensible, retard, absence) viennent de services.notify.
export async function recipients(sid,scope){
 const only=scope==='owner'?"and role='owner'":'';
 return (await q(`select email,name from users where service_id=$1 and verified=true and removed_at is null ${only}`,[sid])).rows;
}

export async function notify(sv,kind,{subject,lines,scope='team'}){
 if(!(sv.notify||{})[kind])return 0;
 const link=process.env.APP_URL||'';
 let sent=0;
 for(const r of await recipients(sv.id,scope)){
  try{
   await sendSystem(r.email,`[${sv.name}] ${subject}`,
    `Bonjour ${r.name},\n\n${lines.join('\n')}\n\nOuvrez la plateforme pour traiter ce point : ${link}\n\n— ${sv.name}\nMessage automatique.`);
   sent++;
  }catch(e){console.error('notify',kind,e.message)}
 }
 return sent;
}
