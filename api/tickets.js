import {q,tx} from '../lib/db.js';
import {session,fullName} from '../lib/actor.js';
import {findDuplicate,whenLabel} from '../lib/duplicates.js';
import {fillVariables} from '../lib/variables.js';
import {splitIncoming,quoteHtml,restructureQuoteHtml,structureBody} from '../lib/quote-text.js';
import {readLabel,noteLabel} from '../lib/receipts.js';

// Modules chargés à la demande : une panne de l’un d’eux ne doit pas faire tomber la liste, les archives ou la fiche.
const rich=()=>import('../lib/rich.js');
const outbox=()=>import('../lib/outbox.js');
const storage=()=>import('../lib/storage.js');
const library=()=>import('../lib/library.js');
const notifications=()=>import('../lib/notify.js');
const regenerate=()=>import('../lib/regenerate.js');

const TABS=['ordinaire','sensible','acces','webinaire','spam'];
const NEW='Nouveau',DRAFT='Brouillon prêt',SENT='Envoyé',DONE='Résolu',ADMIN='Transmis à l’administrateur';
const STATUSES=[NEW,DRAFT,SENT,DONE,ADMIN];
const RELANCE='Relance sans réponse';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YM=/^\d{4}-(0[1-9]|1[0-2])$/;
const SEND_DELAY=30; // doit rester identique à public/js/core.js

// Pagination : 15 tickets par page. Doit rester identique à public/js/tickets.js.
const PAGE_SIZE=15;

// Pièces jointes envoyées par l’agent : 2,5 Mo par fichier, 8 par message, 8 Mo au total.
const MAX_OUT=2.5*1024*1024;
const MAX_TOTAL=8*1024*1024;
const MAX_PENDING=8;
const BLOCKED=/\.(exe|bat|cmd|scr|js|vbs|msi|com|ps1|sh|jar|dll|reg|lnk)$/i;
const B64=/^[A-Za-z0-9+/=\s]+$/;

// Types affichables dans le navigateur. Tout autre type reste un téléchargement forcé.
const SAFE_EXT={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.pdf':'application/pdf'};
const SAFE_MIME=new Set(Object.values(SAFE_EXT));
// Politique appliquée à toute réponse affichée en ligne : aucun script, aucune ressource externe.
const INLINE_CSP="sandbox; default-src 'none'";
function safeType(a){
 const m=String(a.mime||'').toLowerCase();
 if(SAFE_MIME.has(m))return m;
 const ext=(String(a.filename||'').toLowerCase().match(/\.[a-z0-9]+$/)||[''])[0];
 return SAFE_EXT[ext]||null;
}

const clip=(s,n)=>String(s??'').trim().slice(0,n);
const greet=t=>t.greeting||t.customer_name||'';
const fail=(res,c,error,extra)=>res.status(c).json({error,...(extra||{})});
const fill=(body,who)=>String(body).split('{p}').join(who);
const dueOf=(lastIn,status,sv)=>(lastIn&&![SENT,DONE].includes(status))
 ?new Date(new Date(lastIn).getTime()+sv.alert_hours*3600e3).toISOString():null;
async function getTicket(sid,id){return (await q('select * from tickets where id=$1 and service_id=$2',[id,sid])).rows[0]}

// Fonctions locales, pour que la lecture ne dépende pas de lib/outbox.js.
async function ownerName(uid){
 const r=(await q('select name,surname from users where id=$1',[uid])).rows[0];
 return r?fullName(r):'un autre membre';
}
async function ev(sid,tid,actor,text,run=q){
 await run('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',[sid,tid,actor,text]);
}
async function loadAtt(a){
 if(a.stored_in==='r2')return (await storage()).getBytes(a.storage_key);
 return a.data;
}

const STORAGE_MSG='Le stockage des pièces jointes est indisponible pour le moment. Le fichier n’a pas été enregistré et rien n’a été envoyé : réessayez dans quelques minutes, ou prévenez l’éditeur si le problème persiste.';
const storageError=(res,e)=>{
 console.error('stockage',e&&e.message);
 return res.status(503).json({code:'storage',error:STORAGE_MSG});
};

async function storeAtt(sid,tid,filename,mime,buf){
 const {storageEnabled,newKey,putBytes}=await storage();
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

async function pendingAtts(tid){
 return (await q(
  "select id,filename,mime,size,data,stored_in,storage_key from attachments where ticket_id=$1 and kind='out' and message_id is null order by id limit $2",
  [tid,MAX_PENDING])).rows;
}

async function applyMacro(sv,t,m,force,who,text){
 const {norm}=await rich();
 const {fillMarkers}=await library();
 if(!force&&t.draft!=null&&norm(t.draft)!==norm(t.draft_base))return 'conflict';
 const d=await fillMarkers(sv.id,fillVariables(m.body,t,{who:greet(t)}));
 await q('update tickets set macro_id=$2,draft=$3,draft_base=$3,draft_html=null,status=case when status=$4 then $5 else status end where id=$1',[t.id,m.id,d,NEW,DRAFT]);
 await ev(sv.id,t.id,who,text||`Macro changée : ${m.name}`);
 return 'ok';
}

export default async function h(req,res){
 try{
  const s=await session(req,res);if(!s)return;
  const {me:actor,sv}=s;
  const who=fullName(actor),b=req.body||{};
  const act=String(req.query.action||'');
  const id=req.query.id?Number(req.query.id):null;

  if(req.method==='GET'&&!id){
   if(req.query.months)return res.json(await archiveMonths(sv));
   return res.json(await listTickets(sv,actor,req.query));
  }
  if(!Number.isInteger(id)||id<=0)return fail(res,400,'Identifiant de ticket invalide.');
  const t=await getTicket(sv.id,id);
  if(!t)return fail(res,404,'Ticket introuvable.');

  if(req.method==='GET'&&req.query.attachment)return downloadAttachment(sv,t,req.query.attachment,req.query.reveal==='1',req.query.inline==='1',res);
  if(req.method==='GET')return res.json(await detail(sv,t,req.query.reveal==='1',who));

  if(req.method==='PATCH'){
   const {cleanHtml,htmlToText}=await rich();
   const sets=[],vals=[t.id];
   if(typeof b.draft_html==='string'){
    const clean=cleanHtml(b.draft_html.slice(0,100000));
    vals.push(clean);sets.push(`draft_html=$${vals.length}`);
    vals.push(htmlToText(clean).slice(0,50000));sets.push(`draft=$${vals.length}`);
   }else if(typeof b.draft==='string'){
    vals.push(b.draft.slice(0,50000));sets.push(`draft=$${vals.length}`);
    sets.push('draft_html=null');
   }
   if(typeof b.greeting==='string'){vals.push(b.greeting.trim().slice(0,80));sets.push(`greeting=$${vals.length}`)}
   if(sets.length){
    if(Number.isInteger(b.base_rev)){
     // Contrôle de version : l’écriture n’a lieu que si le brouillon est encore à la version connue de l’appareil.
     vals.push(b.base_rev);
     const r=await q(`update tickets set ${sets.join(',')} where id=$1 and draft_rev=$${vals.length} returning draft_rev`,vals);
     if(!r.rowCount)return fail(res,409,'Ce brouillon a été modifié ailleurs.',{code:'rev_conflict'});
     return res.json({ok:true,draft_rev:r.rows[0].draft_rev});
    }
    await q(`update tickets set ${sets.join(',')} where id=$1`,vals);
   }
   const cur=(await q('select draft_rev from tickets where id=$1',[t.id])).rows[0];
   return res.json({ok:true,draft_rev:cur?.draft_rev??null});
  }
  if(req.method!=='POST')return res.status(405).end();
  return await action(act,req,res,sv,actor,who,t,b);
 }catch(e){
  console.error('tickets',req.method,req.query,e);
  if(!res.headersSent)res.status(500).json({error:'Erreur serveur'});
 }
}

// Pièce jointe : affichage en ligne uniquement pour les types de SAFE_EXT, avec une politique sandbox.
// Tout le reste est téléchargé. Le type renvoyé est toujours celui de la liste blanche, jamais celui annoncé par le client.
async function downloadAttachment(sv,t,attId,reveal,inline,res){
 const a=(await q(
  'select filename,mime,data,kind,stored_in,storage_key from attachments where id=$1 and ticket_id=$2 and service_id=$3',
  [Number(attId),t.id,sv.id])).rows[0];
 if(!a)return fail(res,404,'Pièce jointe introuvable.');
 if(t.sensitive&&a.kind==='in'&&!reveal)return fail(res,403,'Pièce jointe masquée : affichez le message complet pour la consulter.');
 let buf;
 try{buf=await loadAtt(a)}
 catch(e){return storageError(res,e)}
 const st=inline?safeType(a):null;
 res.setHeader('Content-Type',st||'application/octet-stream');
 res.setHeader('Content-Disposition',`${st?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Cache-Control','private, no-store');
 if(st)res.setHeader('Content-Security-Policy',INLINE_CSP);
 return res.send(buf);
}

async function archiveMonths(sv){
 const rows=(await q(`select to_char(resolved_at at time zone 'UTC','YYYY-MM') ym,count(*)::int n from tickets
  where service_id=$1 and status='Résolu' and resolved_at is not null group by 1 order by 1 desc`,[sv.id])).rows;
 return {months:rows};
}

// Liste paginée : 15 tickets par page. Renvoie les compteurs par onglet et la pagination.
async function listTickets(sv,actor,qs){
 const p=[sv.id],w=['t.service_id=$1'];
 const add=(sql,v)=>{p.push(v);w.push(sql.replace('?','$'+p.length))};
 const archive=YM.test(qs.archive||'')?qs.archive:null;
 if(archive)add("t.status='Résolu' and to_char(t.resolved_at at time zone 'UTC','YYYY-MM')=?",archive);
 else if(qs.status&&qs.status!=='Tous'&&STATUSES.includes(qs.status))add('t.status=?',qs.status);
 // Sans filtre particulier, les tickets résolus sont exclus. Un filtre famille les inclut : la famille couvre tous les statuts.
 else if(!qs.q&&!qs.category)w.push("t.status<>'Résolu'");
 if(qs.category)add('t.category=?',String(qs.category).trim().slice(0,60));
 if(qs.owner==='me')add('t.owner_id=?',actor.id);
 else if(qs.owner==='none')w.push('t.owner_id is null');
 else if(UUID.test(qs.owner||''))add('t.owner_id=?',qs.owner);
 if(TABS.includes(qs.tab))add('?=any(t.tabs)',qs.tab);
 if(qs.q){
  p.push('%'+String(qs.q).trim().slice(0,100)+'%');const i=p.length;
  w.push(`(t.number::text ilike $${i} or t.customer_name ilike $${i} or t.subject ilike $${i} or t.category ilike $${i} or (not t.sensitive and exists(select 1 from messages m where m.ticket_id=t.id and m.body_text ilike $${i})))`);
 }
 const where=w.join(' and ');
 const ord=archive?'t.resolved_at desc nulls last':'t.updated_at desc';

 // Total et page demandée. La page est bornée au nombre réel de pages.
 const total=(await q(`select count(*)::int n from tickets t where ${where}`,p)).rows[0].n;
 const pages=Math.max(1,Math.ceil(total/PAGE_SIZE));
 const page=Math.min(Math.max(1,Number(qs.page)||1),pages);
 const offset=(page-1)*PAGE_SIZE;

 const rows=(await q(`select t.id,t.number,t.subject,t.customer_name,t.customer_email,t.category,t.status,t.sensitive,t.urgent,t.spam,
   t.tabs,t.labels,t.lang,t.owner_id,t.updated_at,t.resolved_at,o.name oname,o.surname osurname,
   (select m.body_text from messages m where m.ticket_id=t.id and m.direction in ('in','out') order by m.created_at desc limit 1) last_text,
   (select max(m.created_at) from messages m where m.ticket_id=t.id and m.direction='in') last_in
  from tickets t left join users o on o.id=t.owner_id
  where ${where} order by ${ord} limit ${PAGE_SIZE} offset ${offset}`,p)).rows;
 const items=rows.map(r=>({
  id:r.id,number:r.number,customer_name:r.customer_name,customer_email:r.customer_email,subject:r.subject,category:r.category,status:r.status,
  sensitive:r.sensitive,urgent:r.urgent,spam:r.spam,tabs:r.tabs,labels:r.labels,lang:r.lang,
  owner:r.owner_id?fullName({name:r.oname,surname:r.osurname}):null,owner_id:r.owner_id,
  preview:r.sensitive?null:(r.last_text||'').replace(/\s+/g,' ').slice(0,140),
  late:[SENT,DONE].includes(r.status)?false:!!r.last_in&&Date.now()-new Date(r.last_in).getTime()>sv.alert_hours*3600e3,
  due_at:dueOf(r.last_in,r.status,sv),
  updated_at:r.updated_at,resolved_at:r.resolved_at
 }));
 const cr=(await q("select x tab,count(*)::int n from tickets t, unnest(t.tabs) x where t.service_id=$1 and t.status<>'Résolu' group by x",[sv.id])).rows;
 const counts=Object.fromEntries(TABS.map(k=>[k,0]));cr.forEach(r=>{counts[r.tab]=r.n});
 return {items,counts,total,page,pages,page_size:PAGE_SIZE};
}

// Accusés de lecture des messages d’un ticket, chargés en une seule requête.
// Renvoie une Map message_id -> ligne read_receipts. Une note sans accusé n’a pas de ligne.
async function receiptsOf(messageIds){
 if(!messageIds.length)return new Map();
 const rows=(await q(
  'select message_id,sent_at,delivered_at,opened_at,bounced_at from read_receipts where message_id=any($1::bigint[])',
  [messageIds])).rows;
 return new Map(rows.map(r=>[String(r.message_id),r]));
}

async function detail(sv,t,reveal,who){
 const {fillMarkers}=await library();
 const masked=!!t.sensitive&&!reveal;
 if(t.sensitive&&reveal)await ev(sv.id,t.id,who,'Message complet affiché');
 const att=(await q('select id,message_id,kind,filename,size,mime from attachments where ticket_id=$1 order by id',[t.id])).rows;
 const rawMsgs=(await q('select id,direction,body_text,body_html,author_name,created_at,meta,note_viewed_by,note_viewed_at from messages where ticket_id=$1 order by created_at',[t.id])).rows;
 const rcpts=await receiptsOf(rawMsgs.filter(m=>m.direction!=='in').map(m=>m.id));
 const messages=rawMsgs.map(m=>{
   const mine=att.filter(a=>a.message_id!=null&&String(a.message_id)===String(m.id));
   const hide=masked&&m.direction==='in';
   const md=m.meta||{};
   // Message reçu : la citation du message précédent est séparée du texte du client,
   // y compris pour les messages déjà enregistrés. La base n’est pas modifiée.
   const split=m.direction==='in'&&!hide&&!m.body_html&&m.body_text?splitIncoming(m.body_text,md.quote_html):null;
   const quote=md.quote_html?restructureQuoteHtml(md.quote_html):(split&&split.quote?quoteHtml(split.quote.slice(0,20000)):null);
   const raw=split?split.main:m.body_text;
   const text=hide?null:(m.direction==='in'&&!m.body_html?structureBody(raw):raw);
   // Accusé : réponse envoyée (pixel, Brevo) ou note interne (première consultation). Rien pour un message reçu.
   let receipt=null;
   if(m.direction==='out')receipt=readLabel(rcpts.get(String(m.id))||null);
   if(m.direction==='note')receipt=noteLabel(m.note_viewed_by,m.note_viewed_at);
   return {id:m.id,direction:m.direction,author:m.author_name,at:m.created_at,
    text,
    html:m.direction==='in'?null:(m.body_html||null),
    meta:m.direction==='in'&&!hide&&(Object.keys(md).length||quote)
     ?{from:md.from||null,to:md.to||null,cc:md.cc||null,forwarded_to:md.forwarded_to||null,device:md.device||null}
     :null,
    quote_html:m.direction==='in'&&!hide?(quote||null):null,
    attachments:hide?[]:mine.map(a=>({id:a.id,filename:a.filename,size:a.size,mime:a.mime})),
    hidden_att:hide?mine.length:0,
    receipt};
  });
 const pending=att.filter(a=>a.kind==='out'&&a.message_id==null).map(a=>({id:a.id,filename:a.filename,size:a.size}));
 const events=(await q('select actor,label,created_at from events where ticket_id=$1 order by created_at desc',[t.id])).rows;
 const requests=(await q(`select r.id,r.situation,r.answer,r.created_at,r.answered_at,r.reminded_at,u.name,u.surname
  from admin_requests r left join users u on u.id=r.requested_by where r.ticket_id=$1 order by r.created_at`,[t.id])).rows
  .map(r=>({id:r.id,situation:r.situation,answer:r.answer,created_at:r.created_at,answered_at:r.answered_at,
   reminded_at:r.reminded_at,requested_by:fullName(r)}));

 const queuedRow=(await q('select id,send_at,actor_name,body from pending_sends where ticket_id=$1 order by id desc limit 1',[t.id])).rows[0];
 const queued=queuedRow?{id:queuedRow.id,send_at:queuedRow.send_at,by:queuedRow.actor_name,text:queuedRow.body}:null;

 const past=(await q('select id,number,subject,category,status,sensitive,created_at from tickets where service_id=$1 and customer_email=$2 and id<>$3 order by created_at desc limit 20',[sv.id,t.customer_email,t.id])).rows;
 const ids=past.filter(h=>!h.sensitive).slice(0,10).map(h=>h.id);
 const hm=ids.length?(await q("select ticket_id,direction,left(body_text,800) as txt,author_name,created_at from messages where ticket_id=any($1::bigint[]) and direction in ('in','out') order by created_at",[ids])).rows:[];
 const history=past.map(h=>({id:h.id,number:h.number,subject:h.subject,category:h.category,status:h.status,sensitive:!!h.sensitive,created_at:h.created_at,
  messages:h.sensitive?null:hm.filter(m=>String(m.ticket_id)===String(h.id)).map(m=>({direction:m.direction,author:m.author_name,at:m.created_at,text:m.txt}))}));

 // Tickets ouverts du même client (hors démarchage) : date d’ouverture, pour le signalement « ticket ouvert depuis… ».
 const duplicates=t.status===DONE?[]:(await q(
  'select id,number,category,created_at from tickets where service_id=$1 and customer_email=$2 and id<>$3 and status<>$4 and spam=false order by created_at',
  [sv.id,t.customer_email,t.id,DONE])).rows;

 const lastIn=messages.filter(m=>m.direction==='in').pop();
 return {
  ticket:{id:t.id,number:t.number,subject:t.subject,customer_name:t.customer_name,customer_email:t.customer_email,
   greeting:t.greeting,category:t.category,procedure:t.procedure,confidence:t.confidence,status:t.status,
   sensitive:t.sensitive,urgent:t.urgent,spam:t.spam,lang:t.lang,tabs:t.tabs,labels:t.labels,checks:t.checks,
   owner_id:t.owner_id,owner:t.owner_id?await ownerName(t.owner_id):null,macro_id:t.macro_id,
   // Version du brouillon : sert au contrôle de conflit entre appareils (base_rev).
   draft_rev:t.draft_rev,
   draft:await fillMarkers(sv.id,t.draft),draft_html:await fillMarkers(sv.id,t.draft_html),draft_base:await fillMarkers(sv.id,t.draft_base),
   lb:t.lb,created_at:t.created_at,resolved_at:t.resolved_at,closed:t.status===DONE,
   due_at:dueOf(lastIn?lastIn.at:null,t.status,sv)},
  masked,messages,pending,queued,events,requests,history,duplicates
 };
}

async function action(act,req,res,sv,actor,who,t,b){
 const sid=sv.id;
 switch(act){

 case 'upload':{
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
  return res.json({ok:true,id,filename,size:buf.length,mime});
 }

 case 'attach-remove':{
  const a=(await q("select id,stored_in,storage_key from attachments where id=$1 and ticket_id=$2 and kind='out' and message_id is null",[Number(b.id),t.id])).rows[0];
  if(!a)return res.json({ok:true});
  await q('delete from attachments where id=$1',[a.id]);
  if(a.stored_in==='r2'){
   const {deleteBytes}=await storage();
   await deleteBytes(a.storage_key).catch(e=>console.error('r2',e.message));
  }
  return res.json({ok:true});
 }

 case 'queue':{
  const {cleanHtml,htmlToText,textToHtml}=await rich();
  const {quota}=await outbox();
  const clean=typeof b.html==='string'?cleanHtml(b.html.slice(0,100000)):cleanHtml(textToHtml(String(b.text||'')));
  const text=htmlToText(clean);
  if(!text)return fail(res,400,'Écrivez un message.');
  if(t.status===DONE)return fail(res,409,'Ticket résolu : rouvrez-le pour répondre.');
  const atts=await pendingAtts(t.id);

  if(b.note){
   const n=(await q("insert into messages(ticket_id,direction,body_text,body_html,author_name) values($1,'note',$2,$3,$4) returning id",[t.id,text,clean,who])).rows[0];
   if(atts.length)await q('update attachments set message_id=$1 where id=any($2::bigint[])',[n.id,atts.map(a=>a.id)]);
   // Une note est vue par son auteur au moment de l’enregistrement : l’accusé s’affiche « Vue par … » dès l’envoi.
   await q('update messages set note_viewed_by=$2,note_viewed_at=now() where id=$1',[n.id,who]);
   await ev(sid,t.id,who,'Note interne ajoutée');
   return res.json({ok:true,note:true});
  }
  if(t.owner_id&&t.owner_id!==actor.id&&!b.takeover)
   return fail(res,409,'Ticket pris en charge par un autre membre.',{code:'owner',owner:await ownerName(t.owner_id)});
  const ph=text.match(/\[[^\]]+\]/);
  if(ph)return fail(res,400,'Le message contient encore un marqueur à compléter : '+ph[0]+'.');

  // Ticket sensible : la relecture du message complet ET la consultation des pièces jointes doivent être confirmées.
  // Le contrôle est fait ici, côté serveur : une requête qui contourne l’interface reste refusée.
  if(t.sensitive){
   if(!b.read_confirmed)
    return fail(res,400,'Pour un ticket sensible, confirmez que vous avez relu le message complet.');
   if(atts.length&&!b.attachments_checked)
    return fail(res,400,'Pour un ticket sensible, confirmez que vous avez consulté les pièces jointes avant l’envoi.');
  }

  // Doublon d’envoi : même texte déjà envoyé ou en attente. Contrôlé avant la file et avant « envoi déjà en attente ».
  // Le message ne contient ni le texte du client ni le texte envoyé : seulement la date d’un envoi passé.
  const dup=await findDuplicate(sid,t,text);
  if(dup){
   await ev(sid,t.id,who,'Doublon d’envoi refusé : texte identique déjà envoyé ou en attente');
   const msg=dup.kind==='pending'
    ?'Un envoi identique est déjà en attente pour ce client. Envoi annulé, votre texte est conservé.'
    :`Ce texte a déjà été envoyé à ce client le ${whenLabel(dup.at)}. Envoi annulé, votre texte est conservé.`;
   return fail(res,409,msg,{code:'duplicate'});
  }

  const limit=await quota(sv);
  if(limit)return fail(res,429,limit);
  const busy=(await q('select 1 from pending_sends where ticket_id=$1',[t.id])).rowCount;
  if(busy)return fail(res,409,'Un envoi est déjà en attente pour ce ticket.');

  if(t.owner_id&&t.owner_id!==actor.id)await ev(sid,t.id,who,`Prise en charge reprise (précédemment : ${await ownerName(t.owner_id)})`);

  // La signature du membre est figée au moment de la réponse : une modification ultérieure ne change pas ce message.
  const sigRow=(await q('select signature from users where id=$1',[actor.id])).rows[0];
  const p=(await q(
   `insert into pending_sends(service_id,ticket_id,actor_id,actor_name,html,body,read_confirmed,attachment_ids,send_at,signature)
    values($1,$2,$3,$4,$5,$6,$7,$8,now()+($9||' seconds')::interval,$10) returning id,send_at`,
   [sid,t.id,actor.id,who,clean,text,!!b.read_confirmed,atts.map(a=>a.id),String(SEND_DELAY),sigRow?.signature||null])).rows[0];
  await q('update tickets set draft=null,draft_html=null,updated_at=now() where id=$1',[t.id]);
  await ev(sid,t.id,who,'Envoi programmé (annulable)');
  // Noms des pièces jointes renvoyés à l’interface, pour le rappel avant envoi (aucun contenu).
  const names=atts.map(a=>({id:a.id,filename:a.filename,size:a.size}));
  return res.json({ok:true,id:p.id,send_at:p.send_at,attachments:names});
 }

 case 'flush':{
  const pid=Number(b.id);
  if(!Number.isInteger(pid))return fail(res,400,'Envoi invalide.');
  const {flushOne}=await outbox();
  const r=await flushOne(sv,pid,t.id);
  return res.json({ok:true,...r});
 }

 case 'cancel':{
  const pid=Number(b.id);
  if(!Number.isInteger(pid))return fail(res,400,'Envoi invalide.');
  const p=(await q('delete from pending_sends where id=$1 and ticket_id=$2 and service_id=$3 returning html,body',[pid,t.id,sid])).rows[0];
  if(!p)return res.json({ok:true,gone:true});
  await q('update tickets set draft=$2,draft_html=$3,updated_at=now() where id=$1',[t.id,p.body,p.html]);
  await ev(sid,t.id,who,'Envoi annulé : message revenu dans l’éditeur');
  return res.json({ok:true});
 }

 // Première consultation d’une note interne par un membre : enregistrée une seule fois, sans écraser la première date.
 case 'view-note':{
  const mid=Number(b.id);
  if(!Number.isInteger(mid)||mid<=0)return fail(res,400,'Note invalide.');
  await q(`update messages set note_viewed_by=coalesce(note_viewed_by,$3),note_viewed_at=coalesce(note_viewed_at,now())
   where id=$1 and ticket_id=$2 and direction='note'`,[mid,t.id,who]);
  return res.json({ok:true});
 }

 case 'regenerate':{
  const {regenerateDraft}=await regenerate();
  const r=await regenerateDraft(sv,actor,who,t,!!b.force);
  if(r.error)return fail(res,r.status,r.error,r.extra);
  return res.json({ok:true,source:r.source});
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
  if(u){
   const {notify}=await notifications();
   await notify(sv,'urgent',{subject:`Ticket urgent #${t.number}`,
    lines:[`Le ticket #${t.number} (${t.category}) a été marqué urgent.`]});
  }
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
   await c.query('update pending_sends set ticket_id=$1 where ticket_id=$2',[t.id,o.id]);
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
