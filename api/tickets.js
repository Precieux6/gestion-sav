import {q,tx} from '../lib/db.js';
import {session,fullName} from '../lib/actor.js';
import {sendReply} from '../lib/mail.js';
import {notify} from '../lib/notify.js';
import {cleanHtml,htmlToText,textToHtml,emailHtml,norm} from '../lib/rich.js';
import {storageEnabled,newKey,putBytes,getBytes,deleteBytes} from '../lib/storage.js';
import {fillMarkers} from '../lib/library.js';

const TABS=['ordinaire','sensible','acces','webinaire','spam'];
const NEW='Nouveau',DRAFT='Brouillon prêt',SENT='Envoyé',DONE='Résolu',ADMIN='Transmis à l’administrateur';
const STATUSES=[NEW,DRAFT,SENT,DONE,ADMIN];
const RELANCE='Relance sans réponse';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YM=/^\d{4}-(0[1-9]|1[0-2])$/;

// Pièces jointes envoyées par l’agent : 2,5 Mo par fichier, 8 par message, 8 Mo au total.
const MAX_OUT=2.5*1024*1024;
const MAX_TOTAL=8*1024*1024;
const MAX_PENDING=8;
const BLOCKED=/\.(exe|bat|cmd|scr|js|vbs|msi|com|ps1|sh|jar|dll|reg|lnk)$/i;
const B64=/^[A-Za-z0-9+/=\s]+$/;

const clip=(s,n)=>String(s??'').trim().slice(0,n);
const greet=t=>t.greeting||t.customer_name||'';
const fail=(res,c,error,extra)=>res.status(c).json({error,...(extra||{})});
const fill=(body,who)=>String(body).split('{p}').join(who);
const ev=(sid,tid,actor,text,run=q)=>run('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',[sid,tid,actor,text]);
// Échéance de réponse : délai d’alerte de l’équipe après le dernier message client, tant que le ticket attend une réponse.
const dueOf=(lastIn,status,sv)=>(lastIn&&![SENT,DONE].includes(status))
 ?new Date(new Date(lastIn).getTime()+sv.alert_hours*3600e3).toISOString():null;
async function getTicket(sid,id){return (await q('select * from tickets where id=$1 and service_id=$2',[id,sid])).rows[0]}
async function ownerName(uid){
 const r=(await q('select name,surname from users where id=$1',[uid])).rows[0];
 return r?fullName(r):'un autre membre';
}

// Erreur de stockage : message clair pour l’agent, rien n’est envoyé au client.
const STORAGE_MSG='Le stockage des pièces jointes est indisponible pour le moment. Le fichier n’a pas été enregistré et rien n’a été envoyé : réessayez dans quelques minutes, ou prévenez l’éditeur si le problème persiste.';
const storageError=(res,e)=>{
 console.error('stockage',e&&e.message);
 return res.status(503).json({code:'storage',error:STORAGE_MSG});
};

async function quota(sv){
 const a=(await q("select count(*)::int n from messages m join tickets t on t.id=m.ticket_id where t.service_id=$1 and m.direction='out' and m.created_at>now()-interval '24 hours'",[sv.id])).rows[0].n;
 if(a>=sv.daily_limit)return `Limite de ${sv.daily_limit} réponses par 24 h atteinte pour votre équipe.`;
 const g=(await q("select count(*)::int n from messages where direction='out' and created_at>now()-interval '24 hours'")).rows[0].n;
 if(g>=(+process.env.GLOBAL_DAILY_LIMIT||280))return 'Limite d’envoi de la plateforme atteinte pour le moment. Réessayez plus tard.';
 return null;
}

// Octets d’une pièce jointe : dans R2 si stored_in = 'r2', sinon dans la base.
async function loadAtt(a){return a.stored_in==='r2'?getBytes(a.storage_key):a.data}

// Enregistre une pièce jointe sortante : dans R2 si configuré, sinon dans la base.
async function storeAtt(sid,tid,filename,mime,buf){
 if(storageEnabled()){
  const key=newKey(sid);
  await putBytes(key,buf,mime);
  const r=await q(
   "insert into attachments(service_id,ticket_id,kind,filename,mime,size,data,stored_in,storage_key) values($1,$2,'out',$3,$4,$5,null,'r2',$6) returning id",
   [sid,tid,filename,mime,buf.length,key]);
  return r.rows[0].id;
 }
 const r=await q(
  "insert into attachments(service_id,ticket_id,kind,filename,mime,size,data,stored_in) values($1,$2,'out',$3,$4,$5,$6,'db') returning id",
  [sid,tid,filename,mime,buf.length,buf]);
 return r.rows[0].id;
}

// Pièces jointes préparées par l’agent, pas encore envoyées.
async function pendingAtts(tid){
 return (await q(
  "select id,filename,mime,data,stored_in,storage_key from attachments where ticket_id=$1 and kind='out' and message_id is null order by id limit $2",
  [tid,MAX_PENDING])).rows;
}

// Application d’une macro : {p} remplacé par le nom, puis les marqueurs [nom] par la bibliothèque.
async function applyMacro(sv,t,m,force,who,text){
 if(!force&&t.draft!=null&&norm(t.draft)!==norm(t.draft_base))return 'conflict';
 const d=await fillMarkers(sv.id,fill(m.body,greet(t)));
 await q('update tickets set macro_id=$2,draft=$3,draft_base=$3,draft_html=null,status=case when status=$4 then $5 else status end where id=$1',[t.id,m.id,d,NEW,DRAFT]);
 await ev(sv.id,t.id,who,text||`Macro changée : ${m.name}`);
 return 'ok';
}

export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me:actor,sv}=s;
 try{
  const who=fullName(actor),b=req.body||{},act=String(req.query.action||'');
  const id=req.query.id?Number(req.query.id):null;

  if(req.method==='GET'&&!id){
   if(req.query.months)return res.json(await archiveMonths(sv));
   return res.json(await listTickets(sv,actor,req.query));
  }
  if(!Number.isInteger(id)||id<=0)return fail(res,400,'Identifiant de ticket invalide.');
  const t=await getTicket(sv.id,id);
  if(!t)return fail(res,404,'Ticket introuvable.');

  if(req.method==='GET'&&req.query.attachment)return downloadAttachment(sv,t,req.query.attachment,req.query.reveal==='1',res);
  if(req.method==='GET')return res.json(await detail(sv,t,req.query.reveal==='1',who));

  if(req.method==='PATCH'){
   const sets=[],vals=[t.id];
   if(typeof b.draft_html==='string'){
    // Brouillon mis en forme : HTML nettoyé côté serveur, version texte dérivée.
    const clean=cleanHtml(b.draft_html.slice(0,100000));
    vals.push(clean);sets.push(`draft_html=$${vals.length}`);
    vals.push(htmlToText(clean).slice(0,50000));sets.push(`draft=$${vals.length}`);
   }else if(typeof b.draft==='string'){
    vals.push(b.draft.slice(0,50000));sets.push(`draft=$${vals.length}`);
    sets.push('draft_html=null');
   }
   if(typeof b.greeting==='string'){vals.push(b.greeting.trim().slice(0,80));sets.push(`greeting=$${vals.length}`)}
   if(sets.length)await q(`update tickets set ${sets.join(',')} where id=$1`,vals);
   return res.json({ok:true});
  }
  if(req.method!=='POST')return res.status(405).end();
  return await action(act,req,res,sv,actor,who,t,b);
 }catch(e){console.error(e);res.status(500).json({error:'Erreur serveur'})}
}

// Téléchargement d’une pièce jointe. Un ticket sensible n’est accessible qu’après affichage du message complet.
async function downloadAttachment(sv,t,attId,reveal,res){
 const a=(await q(
  'select filename,mime,data,kind,stored_in,storage_key from attachments where id=$1 and ticket_id=$2 and service_id=$3',
  [Number(attId),t.id,sv.id])).rows[0];
 if(!a)return fail(res,404,'Pièce jointe introuvable.');
 if(t.sensitive&&a.kind==='in'&&!reveal)return fail(res,403,'Pièce jointe masquée : affichez le message complet pour la consulter.');
 let buf;
 try{buf=await loadAtt(a)}
 catch(e){return storageError(res,e)}
 res.setHeader('Content-Type',a.mime||'application/octet-stream');
 res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
 res.setHeader('X-Content-Type-Options','nosniff');
 return res.send(buf);
}

async function archiveMonths(sv){
 const rows=(await q(`select to_char(resolved_at at time zone 'UTC','YYYY-MM') ym,count(*)::int n from tickets
  where service_id=$1 and status='Résolu' and resolved_at is not null group by 1 order by 1 desc`,[sv.id])).rows;
 return {months:rows};
}

async function listTickets(sv,actor,qs){
 const p=[sv.id],w=['t.service_id=$1'];
 const add=(sql,v)=>{p.push(v);w.push(sql.replace('?','$'+p.length))};
 const archive=YM.test(qs.archive||'')?qs.archive:null;
 if(archive)add("t.status='Résolu' and to_char(t.resolved_at at time zone 'UTC','YYYY-MM')=?",archive);
 else if(qs.status&&qs.status!=='Tous'&&STATUSES.includes(qs.status))add('t.status=?',qs.status);
 else if(!qs.q)w.push("t.status<>'Résolu'"); // les tickets résolus sont dans les archives ; la recherche les retrouve
 if(qs.owner==='me')add('t.owner_id=?',actor.id);
 else if(qs.owner==='none')w.push('t.owner_id is null');
 else if(UUID.test(qs.owner||''))add('t.owner_id=?',qs.owner);
 if(TABS.includes(qs.tab))add('?=any(t.tabs)',qs.tab);
 if(qs.q){
  p.push('%'+String(qs.q).trim().slice(0,100)+'%');const i=p.length;
  w.push(`(t.number::text ilike $${i} or t.customer_name ilike $${i} or t.subject ilike $${i} or t.category ilike $${i} or (not t.sensitive and exists(select 1 from messages m where m.ticket_id=t.id and m.body_text ilike $${i})))`);
 }
 const ord=archive?'t.resolved_at desc nulls last':'t.updated_at desc';
 const rows=(await q(`select t.id,t.number,t.subject,t.customer_name,t.customer_email,t.category,t.status,t.sensitive,t.urgent,t.spam,
   t.tabs,t.labels,t.lang,t.owner_id,t.updated_at,t.resolved_at,o.name oname,o.surname osurname,
   (select m.body_text from messages m where m.ticket_id=t.id and m.direction in ('in','out') order by m.created_at desc limit 1) last_text,
   (select max(m.created_at) from messages m where m.ticket_id=t.id and m.direction='in') last_in
  from tickets t left join users o on o.id=t.owner_id
  where ${w.join(' and ')} order by ${ord} limit 300`,p)).rows;
 const items=rows.map(r=>({
  id:r.id,number:r.number,customer_name:r.customer_name,subject:r.subject,category:r.category,status:r.status,
  sensitive:r.sensitive,urgent:r.urgent,spam:r.spam,tabs:r.tabs,labels:r.labels,lang:r.lang,
  owner:r.owner_id?fullName({name:r.oname,surname:r.osurname}):null,owner_id:r.owner_id,
  // Aperçu court : le client ne voit pas son propre texte complet dans la liste.
  preview:r.sensitive?null:(r.last_text||'').replace(/\s+/g,' ').slice(0,140),
  late:[SENT,DONE].includes(r.status)?false:!!r.last_in&&Date.now()-new Date(r.last_in).getTime()>sv.alert_hours*3600e3,
  due_at:dueOf(r.last_in,r.status,sv),
  updated_at:r.updated_at,resolved_at:r.resolved_at
 }));
 const cr=(await q("select x tab,count(*)::int n from tickets t, unnest(t.tabs) x where t.service_id=$1 and t.status<>'Résolu' group by x",[sv.id])).rows;
 const counts=Object.fromEntries(TABS.map(k=>[k,0]));cr.forEach(r=>{counts[r.tab]=r.n});
 return {items,counts};
}

async function detail(sv,t,reveal,who){
 const masked=!!t.sensitive&&!reveal;
 if(t.sensitive&&reveal)await ev(sv.id,t.id,who,'Message complet affiché');
 const att=(await q('select id,message_id,kind,filename,size from attachments where ticket_id=$1 order by id',[t.id])).rows;
 const messages=(await q('select id,direction,body_text,body_html,author_name,created_at from messages where ticket_id=$1 order by created_at',[t.id])).rows
  .map(m=>{
   const mine=att.filter(a=>a.message_id!=null&&String(a.message_id)===String(m.id));
   const hide=masked&&m.direction==='in';
   return {id:m.id,direction:m.direction,author:m.author_name,at:m.created_at,
    text:hide?null:m.body_text,html:m.direction==='in'?null:(m.body_html||null),
    attachments:hide?[]:mine.map(a=>({id:a.id,filename:a.filename,size:a.size})),
    hidden_att:hide?mine.length:0};
  });
 const pending=att.filter(a=>a.kind==='out'&&a.message_id==null).map(a=>({id:a.id,filename:a.filename,size:a.size}));
 const events=(await q('select actor,label,created_at from events where ticket_id=$1 order by created_at desc',[t.id])).rows;
 const requests=(await q(`select r.id,r.situation,r.answer,r.created_at,r.answered_at,r.reminded_at,u.name,u.surname
  from admin_requests r left join users u on u.id=r.requested_by where r.ticket_id=$1 order by r.created_at`,[t.id])).rows
  .map(r=>({id:r.id,situation:r.situation,answer:r.answer,created_at:r.created_at,answered_at:r.answered_at,
   reminded_at:r.reminded_at,requested_by:fullName(r)}));

 // Historique du client : ses autres tickets, avec leurs derniers messages (tickets sensibles masqués).
 const past=(await q('select id,number,subject,category,status,sensitive,created_at from tickets where service_id=$1 and customer_email=$2 and id<>$3 order by created_at desc limit 20',[sv.id,t.customer_email,t.id])).rows;
 const ids=past.filter(h=>!h.sensitive).slice(0,10).map(h=>h.id);
 const hm=ids.length?(await q("select ticket_id,direction,left(body_text,800) as txt,author_name,created_at from messages where ticket_id=any($1::bigint[]) and direction in ('in','out') order by created_at",[ids])).rows:[];
 const history=past.map(h=>({id:h.id,number:h.number,subject:h.subject,category:h.category,status:h.status,sensitive:!!h.sensitive,created_at:h.created_at,
  messages:h.sensitive?null:hm.filter(m=>String(m.ticket_id)===String(h.id)).map(m=>({direction:m.direction,author:m.author_name,at:m.created_at,text:m.txt}))}));

 const duplicates=t.status===DONE?[]:(await q('select id,number,category from tickets where service_id=$1 and customer_email=$2 and id<>$3 and status<>$4',[sv.id,t.customer_email,t.id,DONE])).rows;

 // Marqueurs [nom] du brouillon remplacés à l’affichage, pour que l’agent voie et envoie le texte complet.
 const lastIn=messages.filter(m=>m.direction==='in').pop();
 return {
  ticket:{id:t.id,number:t.number,subject:t.subject,customer_name:t.customer_name,customer_email:t.customer_email,
   greeting:t.greeting,category:t.category,procedure:t.procedure,confidence:t.confidence,status:t.status,
   sensitive:t.sensitive,urgent:t.urgent,spam:t.spam,lang:t.lang,tabs:t.tabs,labels:t.labels,checks:t.checks,
   owner_id:t.owner_id,owner:t.owner_id?await ownerName(t.owner_id):null,macro_id:t.macro_id,
   draft:await fillMarkers(sv.id,t.draft),draft_html:await fillMarkers(sv.id,t.draft_html),draft_base:await fillMarkers(sv.id,t.draft_base),
   lb:t.lb,created_at:t.created_at,resolved_at:t.resolved_at,closed:t.status===DONE,
   due_at:dueOf(lastIn?lastIn.at:null,t.status,sv)},
  masked,messages,pending,events,requests,history,duplicates
 };
}

async function action(act,req,res,sv,actor,who,t,b){
 const sid=sv.id;
 switch(act){

 case 'upload':{
  // Pièce jointe préparée pour le prochain envoi. Contenu transmis en base64 dans le corps JSON.
  const filename=clip(String(b.filename||'').replace(/[\\/:*?"<>|\r\n]/g,'_'),150)||'fichier';
  if(BLOCKED.test(filename))return fail(res,400,'Type de fichier refusé pour des raisons de sécurité.');
  const data=String(b.data||'');
  if(!data||!B64.test(data))return fail(res,400,'Fichier invalide.');
  const buf=Buffer.from(data.replace(/\s/g,''),'base64');
  if(!buf.length)return fail(res,400,'Fichier vide.');
  if(buf.length>MAX_OUT)return fail(res,413,'Fichier trop volumineux : 2,5 Mo maximum.');
  const cur=(await q("select count(*)::int c,coalesce(sum(size),0)::int s from attachments where ticket_id=$1 and kind='out' and message_id is null",[t.id])).rows[0];
  if(cur.c>=MAX_PENDING)return fail(res,400,`Maximum ${MAX_PENDING} pièces jointes par message.`);
  if(cur.s+buf.length>MAX_TOTAL)return fail(res,413,'Total des pièces jointes : 8 Mo maximum par message. Retirez un fichier ou envoyez-le dans un autre message.');
  const mime=clip(b.mime,100)||'application/octet-stream';
  let id;
  try{id=await storeAtt(sid,t.id,filename,mime,buf)}
  catch(e){return storageError(res,e)}
  return res.json({ok:true,id,filename,size:buf.length});
 }

 case 'attach-remove':{
  const a=(await q("select id,stored_in,storage_key from attachments where id=$1 and ticket_id=$2 and kind='out' and message_id is null",[Number(b.id),t.id])).rows[0];
  if(!a)return res.json({ok:true});
  await q('delete from attachments where id=$1',[a.id]);
  if(a.stored_in==='r2')await deleteBytes(a.storage_key).catch(e=>console.error('r2',e.message));
  return res.json({ok:true});
 }

 case 'reply':{
  const clean=typeof b.html==='string'?cleanHtml(b.html.slice(0,100000)):cleanHtml(textToHtml(String(b.text||'')));
  const text=htmlToText(clean);
  if(!text)return fail(res,400,'Écrivez un message.');
  if(t.status===DONE)return fail(res,409,'Ticket résolu : rouvrez-le pour répondre.');
  const atts=await pendingAtts(t.id);

  if(b.note){
   const n=(await q("insert into messages(ticket_id,direction,body_text,body_html,author_name) values($1,'note',$2,$3,$4) returning id",[t.id,text,clean,who])).rows[0];
   if(atts.length)await q('update attachments set message_id=$1 where id=any($2::bigint[])',[n.id,atts.map(a=>a.id)]);
   await ev(sid,t.id,who,'Note interne ajoutée');
   return res.json({ok:true});
  }
  if(t.owner_id&&t.owner_id!==actor.id&&!b.takeover)
   return fail(res,409,'Ticket pris en charge par un autre membre.',{code:'owner',owner:await ownerName(t.owner_id)});
  const ph=text.match(/\[[^\]]+\]/);
  if(ph)return fail(res,400,'Le message contient encore un marqueur à compléter : '+ph[0]+'.');
  if((t.checks||[]).some(c=>!c.done))return fail(res,400,'Cochez d’abord les vérifications avant d’envoyer.');
  if(t.sensitive&&!b.read_confirmed)return fail(res,400,'Pour un ticket sensible, confirmez que vous avez relu le message complet.');
  const limit=await quota(sv);
  if(limit)return fail(res,429,limit);
  if(t.owner_id&&t.owner_id!==actor.id)await ev(sid,t.id,who,`Prise en charge reprise (précédemment : ${await ownerName(t.owner_id)})`);

  // Octets des pièces jointes lus avant l’envoi : si le stockage est indisponible, rien ne part.
  let files;
  try{files=await Promise.all(atts.map(async a=>({filename:a.filename,content:await loadAtt(a),contentType:a.mime})))}
  catch(e){return storageError(res,e)}

  const last=(await q("select message_id,refs from messages where ticket_id=$1 and direction='in' order by created_at desc limit 1",[t.id])).rows[0];
  const r=await sendReply(sv,t,last,text,who,{html:emailHtml(clean),attachments:files});
  const m=(await q("insert into messages(ticket_id,direction,message_id,body_text,body_html,author_name) values($1,'out',$2,$3,$4,$5) returning id",
   [t.id,r.messageId,text,clean,who])).rows[0];
  if(atts.length)await q('update attachments set message_id=$1 where id=any($2::bigint[])',[m.id,atts.map(a=>a.id)]);
  // Le brouillon de base est comparé marqueurs remplacés : une réponse envoyée telle quelle n’est pas une correction.
  const baseFilled=t.draft_base!=null?await fillMarkers(sid,t.draft_base):null;
  const unchanged=baseFilled!=null&&norm(text)===norm(baseFilled);
  if(baseFilled!=null&&!unchanged)
   await q('insert into corrections(service_id,ticket_id,macro_id,draft_original,final_text,sensitive) values($1,$2,$3,$4,$5,$6)',[sid,t.id,t.macro_id,baseFilled,text,t.sensitive]);
  await q("update tickets set status=$2,updated_at=now(),first_reply_at=coalesce(first_reply_at,now()),draft=null,draft_html=null where id=$1",[t.id,SENT]);
  await ev(sid,t.id,who,`Envoyé · Objet « ${r.subject} »${atts.length?` · ${atts.length} pièce(s) jointe(s)`:''}`);
  return res.json({ok:true,subject:r.subject,unchanged});
 }

 case 'claim':{
  if(t.owner_id)return fail(res,409,'Ticket déjà pris en charge.',{code:'owner',owner:await ownerName(t.owner_id)});
  await q('update tickets set owner_id=$2,updated_at=now() where id=$1',[t.id,actor.id]);
  await ev(sid,t.id,who,`Pris en charge par ${who}`);
  return res.json({ok:true});
 }

 case 'transfer':{
  if(!(actor.role==='owner'||t.owner_id===actor.id))return fail(res,403,'Seul le propriétaire ou le membre en charge peut transférer ce ticket.');
  if(!UUID.test(String(b.to||'')))return fail(res,400,'Membre introuvable.');
  const dst=(await q('select id,name,surname from users where id=$1 and service_id=$2 and removed_at is null and verified=true',[b.to,sid])).rows[0];
  if(!dst)return fail(res,400,'Membre introuvable.');
  await q('update tickets set owner_id=$2,updated_at=now() where id=$1',[t.id,dst.id]);
  await ev(sid,t.id,who,`Transféré à ${fullName(dst)} par ${who}`);
  return res.json({ok:true});
 }

 case 'label':{
  const name=String(b.label||'');
  if(!(sv.labels||[]).includes(name))return fail(res,400,'Étiquette inconnue.');
  if(b.on)await q('update tickets set labels=array_append(labels,$2) where id=$1 and not ($2 = any(labels))',[t.id,name]);
  else await q('update tickets set labels=array_remove(labels,$2) where id=$1',[t.id,name]);
  return res.json({ok:true});
 }

 case 'check':{
  const i=Number(b.index),list=t.checks||[];
  if(!Number.isInteger(i)||i<0||i>=list.length)return fail(res,400,'Vérification inconnue.');
  const checks=list.map((c,k)=>k===i?{...c,done:!!b.done}:c);
  await q('update tickets set checks=$2 where id=$1',[t.id,JSON.stringify(checks)]);
  return res.json({ok:true});
 }

 case 'greeting':{
  await q('update tickets set greeting=$2 where id=$1',[t.id,String(b.greeting||'').trim().slice(0,80)||null]);
  return res.json({ok:true});
 }

 case 'urgent':{
  const u=!!b.urgent;
  await q('update tickets set urgent=$2,updated_at=now() where id=$1',[t.id,u]);
  await ev(sid,t.id,who,u?'Marqué urgent':'Urgence retirée');
  if(u)await notify(sv,'urgent',{subject:`Ticket urgent #${t.number}`,
   lines:[`Le ticket #${t.number} (${t.category}) a été marqué urgent.`]});
  return res.json({ok:true});
 }

 case 'macro':{
  const mid=b.macro_id==null?-1:Number(b.macro_id);
  if(mid<0){
   await q('update tickets set macro_id=null where id=$1',[t.id]);
   await ev(sid,t.id,who,'Macro changée : aucune');
   return res.json({ok:true});
  }
  const m=(await q('select * from macros where id=$1 and service_id=$2 and active=true',[mid,sid])).rows[0];
  if(!m)return fail(res,400,'Macro introuvable ou désactivée.');
  const r=await applyMacro(sv,t,m,!!b.force,who);
  if(r==='conflict')return fail(res,409,'Votre brouillon modifié sera remplacé par la macro. Continuer ?',{code:'draft_modified'});
  return res.json({ok:true});
 }

 case 'relance':{
  // La macro de relance est retrouvée par son identifiant stable (kind), même si elle a été renommée.
  const m=(await q('select * from macros where service_id=$1 and (kind=$2 or name=$2) and active=true order by (kind=$2) desc, id limit 1',[sid,RELANCE])).rows[0];
  if(!m)return fail(res,400,`Macro « ${RELANCE} » introuvable ou désactivée.`);
  const r=await applyMacro(sv,t,m,!!b.force,who,'Relance préparée, à valider');
  if(r==='conflict')return fail(res,409,'Votre brouillon modifié sera remplacé par la relance. Continuer ?',{code:'draft_modified'});
  return res.json({ok:true});
 }

 case 'use-answer':{
  const r=(await q('select answer from admin_requests where id=$1 and ticket_id=$2 and service_id=$3',[Number(b.request_id),t.id,sid])).rows[0];
  if(!r||!r.answer)return fail(res,400,'Aucune réponse de l’administrateur pour cette demande.');
  await q('update tickets set draft=$2,draft_base=$2,draft_html=null,status=$3,updated_at=now() where id=$1',[t.id,r.answer,DRAFT]);
  await ev(sid,t.id,who,'Réponse de l’administrateur utilisée comme base');
  return res.json({ok:true});
 }

 case 'admin-request':{
  if(actor.role==='owner')return fail(res,403,'Le propriétaire répond directement aux demandes.');
  const s=String(b.situation||'').trim();
  if(!s)return fail(res,400,'Précisez la situation avant d’envoyer.');
  await q('insert into admin_requests(service_id,ticket_id,requested_by,situation) values($1,$2,$3,$4)',[sid,t.id,actor.id,s]);
  await q('update tickets set status=$2,updated_at=now() where id=$1',[t.id,ADMIN]);
  await ev(sid,t.id,who,'Transmis à l’administrateur');
  return res.json({ok:true});
 }

 case 'admin-answer':{
  if(actor.role!=='owner')return fail(res,403,'Réservé au propriétaire.');
  const answer=String(b.answer||'').trim();
  if(!answer)return fail(res,400,'Écrivez la réponse avant de l’envoyer.');
  const r=(await q('select id from admin_requests where id=$1 and ticket_id=$2 and service_id=$3',[Number(b.request_id),t.id,sid])).rows[0];
  if(!r)return fail(res,404,'Demande introuvable.');
  await q('update admin_requests set answer=$2,answered_by=$3,answered_at=now() where id=$1',[r.id,answer,actor.id]);
  await q('update tickets set draft=$2,draft_base=$2,draft_html=null,status=$3,updated_at=now() where id=$1',[t.id,answer,DRAFT]);
  await ev(sid,t.id,who,'Réponse de l’administrateur reçue');
  return res.json({ok:true});
 }

 case 'admin-remind':{
  if(actor.role==='owner')return fail(res,403,'Action réservée aux agents.');
  const r=(await q('select id from admin_requests where ticket_id=$1 and service_id=$2 and answer is null order by created_at desc limit 1',[t.id,sid])).rows[0];
  if(!r)return fail(res,400,'Aucune demande sans réponse.');
  await q('update admin_requests set reminded_at=now() where id=$1',[r.id]);
  await ev(sid,t.id,who,'Relance envoyée à l’administrateur');
  return res.json({ok:true});
 }

 case 'resolve':{
  await q('update tickets set status=$2,resolved_at=now(),updated_at=now() where id=$1',[t.id,DONE]);
  await ev(sid,t.id,who,'Résolu et classé dans les archives');
  return res.json({ok:true});
 }

 case 'reopen':{
  await q('update tickets set status=$2,resolved_at=null,updated_at=now() where id=$1',[t.id,SENT]);
  await ev(sid,t.id,who,'Ticket rouvert');
  return res.json({ok:true});
 }

 case 'not-spam':{
  if(!t.spam)return fail(res,400,'Ce ticket n’est pas classé comme démarchage.');
  const d=`Bonjour ${greet(t)},\n\n`;
  await q("update tickets set spam=false,tabs=array['ordinaire'],category='Non classée',draft=$2,draft_base=$2,draft_html=null,status=$3,updated_at=now() where id=$1",[t.id,d,DRAFT]);
  await ev(sid,t.id,who,'Reclassé : pas du spam');
  return res.json({ok:true});
 }

 case 'merge':{
  const oid=Number(b.from);
  if(!Number.isInteger(oid)||oid===t.id)return fail(res,400,'Ticket à fusionner invalide.');
  const o=await getTicket(sid,oid);
  if(!o)return fail(res,404,'Ticket introuvable.');
  if(o.status===DONE)return fail(res,400,'Le ticket à fusionner est déjà fermé.');
  if(String(o.customer_email).toLowerCase()!==String(t.customer_email).toLowerCase())
   return fail(res,400,'Ces deux tickets n’appartiennent pas au même client : fusion impossible.');
  await tx(async c=>{
   for(const tb of ['messages','events','admin_requests','corrections','attachments'])
    await c.query(`update ${tb} set ticket_id=$1 where ticket_id=$2`,[t.id,o.id]);
   // Le ticket conservé garde son brouillon et son propriétaire ; à défaut, il reprend ceux du ticket absorbé.
   await c.query(
    `update tickets set
      labels=(select coalesce(array_agg(distinct x),'{}') from unnest(labels||$2::text[]) x),
      owner_id=coalesce(owner_id,$3),
      draft_html=case when draft is null then $7 else draft_html end,
      draft_base=case when draft is null then $5 else draft_base end,
      draft=case when draft is null then $4 else draft end,
      urgent=(urgent or $6),
      updated_at=now()
     where id=$1`,
    [t.id,o.labels||[],o.owner_id,o.draft,o.draft_base,!!o.urgent,o.draft_html]);
   await c.query('delete from tickets where id=$1',[o.id]);
   await ev(sid,t.id,who,'Fusion du ticket #'+o.number,(s,p)=>c.query(s,p));
  });
  return res.json({ok:true});
 }

 case 'lb-check':
 case 'lb-open':
 case 'lb-reset':
  return fail(res,501,'LearnyBox : connecteur non encore configuré pour ce service.');

 default:
  return fail(res,400,'Action inconnue.');
 }
}
