// Envoi des réponses. Un message programmé est stocké en base, puis expédié soit par le navigateur à l’échéance,
// soit par le cron (au plus tard 15 minutes après). Un message n’est expédié qu’une fois, même si plusieurs appels arrivent en même temps.
// Après l’envoi réussi, aucune nouvelle tentative ne peut renvoyer le même courriel : les erreurs d’enregistrement sont
// réessayées en base seulement, puis signalées dans le journal.
// Accusé de lecture : un jeton aléatoire est créé à l’envoi. Seul son hachage est enregistré (messages.track_hash
// et read_receipts) ; le jeton en clair n’existe que dans le courriel envoyé.
import crypto from 'node:crypto';
import {q} from './db.js';
import {sendReply} from './mail.js';
import {getBytes} from './storage.js';
import {fillMarkers} from './library.js';
import {emailHtml,norm} from './rich.js';
import {fullName} from './actor.js';
import {sha} from './crypto.js';

export const SEND_DELAY=30; // secondes. Non utilisé pour le calcul : l'heure d'envoi est fixée dans api/tickets.js.
const SENT='Envoyé',DONE='Résolu';
const MAX_ATTEMPTS=3;
const MAX_SAVE_TRIES=3;

const wait=ms=>new Promise(r=>setTimeout(r,ms));

// Exécute une étape après l’envoi : une erreur est journalisée, jamais relancée (sinon le courriel repartirait).
async function tryDo(label,fn){
 try{return await fn()}
 catch(e){console.error(label,e.message);return undefined}
}

export async function ownerName(uid){
 const r=(await q('select name,surname from users where id=$1',[uid])).rows[0];
 return r?fullName(r):'un autre membre';
}

export async function loadAtt(a){return a.stored_in==='r2'?getBytes(a.storage_key):a.data}

export async function ev(sid,tid,actor,text){
 await q('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',[sid,tid,actor,text]);
}

export async function quota(sv){
 const a=(await q("select count(*)::int n from messages m join tickets t on t.id=m.ticket_id where t.service_id=$1 and m.direction='out' and m.created_at>now()-interval '24 hours'",[sv.id])).rows[0].n;
 if(a>=sv.daily_limit)return `Limite de ${sv.daily_limit} réponses par 24 h atteinte pour votre équipe.`;
 const g=(await q("select count(*)::int n from messages where direction='out' and created_at>now()-interval '24 hours'")).rows[0].n;
 if(g>=(+process.env.GLOBAL_DAILY_LIMIT||280))return 'Limite d’envoi de la plateforme atteinte pour le moment. Réessayez plus tard.';
 return null;
}

// Jeton de suivi : 24 octets aléatoires, soit 48 caractères hexadécimaux (même format que les enquêtes).
// Renvoie le jeton (pour le courriel) et son hachage (pour la base).
function newTrack(){
 const token=crypto.randomBytes(24).toString('hex');
 return {token,hash:sha(token)};
}

// Enregistrement du message envoyé dans l’historique, avec plusieurs essais. Renvoie la ligne, ou null.
// Le hachage du jeton de suivi est inséré avec le message, pour qu’il n’existe jamais sans son identifiant.
async function saveSent(t,p,r,trackHash){
 for(let i=0;i<MAX_SAVE_TRIES;i++){
  try{
   return (await q("insert into messages(ticket_id,direction,message_id,body_text,body_html,author_name,track_hash) values($1,'out',$2,$3,$4,$5,$6) returning id",
    [t.id,r.messageId,p.body,p.html,p.actor_name,trackHash])).rows[0];
  }catch(e){
   console.error('enregistrement envoi',e.message);
   await wait(400*(i+1));
  }
 }
 return null;
}

// Ligne d’accusé de lecture : créée seulement si le message a bien été enregistré.
// sent_at est fixé par la base (défaut now()), delivered_at et opened_at restent vides jusqu’aux événements.
async function openReceipt(sv,messageId){
 await q('insert into read_receipts(message_id,service_id) values($1,$2) on conflict(message_id) do nothing',[messageId,sv.id]);
}

// Étapes après l’envoi. Aucune ne peut déclencher une nouvelle tentative d’envoi.
// Renvoie true si le texte envoyé est identique au brouillon de départ (aucune correction).
async function afterSend(sv,t,p,atts,r,trackHash){
 const m=await saveSent(t,p,r,trackHash);
 if(!m){
  await tryDo('journal absent',()=>ev(sv.id,t.id,'Système','Message envoyé mais non enregistré dans l’historique : vérifiez votre messagerie'));
 }else{
  await tryDo('accusé',()=>openReceipt(sv,m.id));
  if(atts.length)await tryDo('pièces jointes',()=>q('update attachments set message_id=$1 where id=any($2::bigint[])',[m.id,atts.map(a=>a.id)]));
 }

 // Le brouillon de base est comparé marqueurs remplacés : une réponse envoyée telle quelle n’est pas une correction.
 const baseFilled=t.draft_base!=null?await tryDo('marqueurs',()=>fillMarkers(sv.id,t.draft_base)):null;
 const unchanged=baseFilled!=null&&norm(p.body)===norm(baseFilled);
 if(baseFilled!=null&&!unchanged)
  await tryDo('correction',()=>q('insert into corrections(service_id,ticket_id,macro_id,draft_original,final_text,sensitive) values($1,$2,$3,$4,$5,$6)',
   [sv.id,t.id,t.macro_id,baseFilled,p.body,t.sensitive]));

 await tryDo('statut',()=>q("update tickets set status=$2,updated_at=now(),first_reply_at=coalesce(first_reply_at,now()),draft=null,draft_html=null where id=$1",[t.id,SENT]));
 await tryDo('journal',()=>ev(sv.id,t.id,p.actor_name,`Envoyé · Objet « ${r.subject} »${atts.length?` · ${atts.length} pièce(s) jointe(s)`:''}`));
 return unchanged;
}

// Expédie réellement un message programmé. Ne lève d’erreur que AVANT l’envoi (les tentatives sont alors sans risque).
async function deliver(sv,p){
 const t=(await q('select * from tickets where id=$1 and service_id=$2',[p.ticket_id,sv.id])).rows[0];
 if(!t)throw new Error('Ticket introuvable.');
 if(t.status===DONE)throw new Error('Ticket résolu : rouvrez-le pour répondre.');
 const limit=await quota(sv);
 if(limit)throw new Error(limit);

 const atts=(await q(
  "select id,filename,mime,data,stored_in,storage_key from attachments where ticket_id=$1 and kind='out' and message_id is null and id=any($2::bigint[]) order by id",
  [t.id,p.attachment_ids||[]])).rows;
 const files=await Promise.all(atts.map(async a=>({filename:a.filename,content:await loadAtt(a),contentType:a.mime})));

 const last=(await q("select message_id,refs from messages where ticket_id=$1 and direction='in' order by created_at desc limit 1",[t.id])).rows[0];
 // Le jeton de suivi est créé juste avant l’envoi : sendReply l’intègre au pixel et à l’en-tête de suivi Brevo.
 const track=newTrack();
 // La signature est celle figée au moment de la réponse (colonne signature de pending_sends).
 const r=await sendReply(sv,t,last,p.body,p.actor_name,{html:emailHtml(p.html),attachments:files,signature:p.signature,track});

 // Le courriel est parti : tout ce qui suit ne doit jamais relancer l’envoi.
 const unchanged=await afterSend(sv,t,p,atts,r,track.hash);
 return {subject:r.subject,unchanged};
}

// Après un échec AVANT envoi : nouvelle tentative 5 minutes plus tard, jusqu’à MAX_ATTEMPTS. Ensuite l’envoi est abandonné et signalé dans le journal.
async function retryOrDrop(sv,p,error){
 const attempts=(p.attempts||0)+1;
 if(attempts<MAX_ATTEMPTS){
  await q(`insert into pending_sends(id,service_id,ticket_id,actor_id,actor_name,html,body,read_confirmed,attachment_ids,send_at,attempts,last_error,signature)
   values($1,$2,$3,$4,$5,$6,$7,$8,$9,now()+interval '5 minutes',$10,$11,$12)`,
   [p.id,p.service_id,p.ticket_id,p.actor_id,p.actor_name,p.html,p.body,p.read_confirmed,p.attachment_ids,attempts,String(error).slice(0,300),p.signature]);
 }else{
  await ev(sv.id,p.ticket_id,'Système',`Envoi abandonné après ${attempts} tentatives : ${String(error).slice(0,120)}`);
 }
}

// Envoie un message déjà retiré de la file. Ne lève jamais d’erreur : le résultat est renvoyé.
async function sendPending(sv,p){
 try{
  const r=await deliver(sv,p);
  return {status:'sent',unchanged:r.unchanged};
 }catch(e){
  await retryOrDrop(sv,p,e.message||'Erreur');
  return {status:'failed',error:e.message||'Erreur'};
 }
}

// Appelé par le navigateur à l’échéance. Renvoie « waiting » si l’échéance n’est pas encore atteinte, « gone » si le message n’existe plus (annulé ou déjà parti).
export async function flushOne(sv,id,ticketId){
 const row=(await q('select send_at from pending_sends where id=$1 and service_id=$2 and ticket_id=$3',[id,sv.id,ticketId])).rows[0];
 if(!row)return {status:'gone'};
 if(new Date(row.send_at).getTime()>Date.now())return {status:'waiting',send_at:row.send_at};
 const p=(await q('delete from pending_sends where id=$1 and send_at<=now() returning *',[id])).rows[0];
 if(!p)return {status:'gone'};
 return sendPending(sv,p);
}

// Appelé par le cron : expédie tous les messages dont l’échéance est dépassée.
export async function flushDue(sv,limit=20){
 const due=(await q('select id from pending_sends where service_id=$1 and send_at<=now() order by send_at limit $2',[sv.id,limit])).rows;
 let n=0;
 for(const d of due){
  const p=(await q('delete from pending_sends where id=$1 and send_at<=now() returning *',[d.id])).rows[0];
  if(!p)continue;
  await sendPending(sv,p);
  n++;
 }
 return n;
}
