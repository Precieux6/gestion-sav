import {q,tx} from '../lib/db.js';
import {need} from '../lib/auth.js';
import {sendReply} from '../lib/mail.js';

// Tickets : liste, fiche, brouillon, réponse, note interne, macros, relance, prise en charge,
// transfert, étiquettes, vérifications, urgence, résolution, demandes à l’administrateur, fusion, démarchage.
const TABS=['ordinaire','sensible','acces','webinaire','spam'];
const NEW='Nouveau',DRAFT='Brouillon prêt',SENT='Envoyé',DONE='Résolu',ADMIN='Transmis à l’administrateur';
const STATUSES=[NEW,DRAFT,SENT,DONE,ADMIN];
const RELANCE='Relance sans réponse';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const label=r=>[r?.name,r?.surname].filter(Boolean).join(' ');
const fail=(res,c,error,extra)=>res.status(c).json({error,...(extra||{})});
const fill=(body,who)=>String(body).split('{p}').join(who);
const greet=t=>t.greeting||t.customer_name||'';
const ev=(sid,tid,actor,text,run=q)=>run('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',[sid,tid,actor,text]);

async function getMe(u){
 return (await q('select id,name,surname,role,service_id from users where id=$1 and removed_at is null and verified=true',[u.id])).rows[0];
}
async function getTicket(sid,id){
 return (await q('select * from tickets where id=$1 and service_id=$2',[id,sid])).rows[0];
}
async function ownerName(uid){
 const r=(await q('select name,surname from users where id=$1',[uid])).rows[0];
 return r?label(r):'un autre membre';
}
async function quota(sv){
 const a=(await q("select count(*)::int n from messages m join tickets t on t.id=m.ticket_id where t.service_id=$1 and m.direction='out' and m.created_at>now()-interval '24 hours'",[sv.id])).rows[0].n;
 if(a>=sv.daily_limit)return `Limite de ${sv.daily_limit} réponses par 24 h atteinte pour votre équipe.`;
 const g=(await q("select count(*)::int n from messages where direction='out' and created_at>now()-interval '24 hours'")).rows[0].n;
 if(g>=(+process.env.GLOBAL_DAILY_LIMIT||280))return 'Limite d’envoi de la plateforme atteinte pour le moment. Réessayez plus tard.';
 return null;
}
// Applique une macro au brouillon. Renvoie 'conflict' si le brouillon a été modifié et que force n’est pas demandé.
async function applyMacro(sv,t,m,force,who,text){
 if(!force&&t.draft!=null&&t.draft!==t.draft_base)return 'conflict';
 const d=fill(m.body,greet(t));
 await q('update tickets set macro_id=$2,draft=$3,draft_base=$3,status=case when status=$4 then $5 else status end where id=$1',[t.id,m.id,d,NEW,DRAFT]);
 await ev(sv.id,t.id,who,text||`Macro changée : ${m.name}`);
 return 'ok';
}

export default async function h(req,res){
 const j=need(req,res);if(!j)return;
 try{
  const actor=await getMe(j);
  if(!actor)return fail(res,401,'Compte retiré ou introuvable.');
  const sv=(await q('select * from services where id=$1',[actor.service_id])).rows[0];
  if(!sv||sv.status!=='active')return fail(res,403,'Espace suspendu.');
  const who=label(actor),b=req.body||{},act=String(req.query.action||'');
  const id=req.query.id?Number(req.query.id):null;

  if(req.method==='GET'&&!id)return res.json(await listTickets(sv,actor,req.query));
  if(!Number.isInteger(id)||id<=0)return fail(res,400,'Identifiant de ticket invalide.');
  const t=await getTicket(sv.id,id);
  if(!t)return fail(res,404,'Ticket introuvable.');

  if(req.method==='GET')return res.json(await detail(sv,t,req.query.reveal==='1',who));
  if(req.method==='PATCH'){
   const sets=[],vals=[t.id];
   if(typeof b.draft==='string'){vals.push(b.draft.slice(0,50000));sets.push(`draft=$${vals.length}`)}
   if(typeof b.greeting==='string'){vals.push(b.greeting.trim().slice(0,80));sets.push(`greeting=$${vals.length}`)}
   if(sets.length)await q(`update tickets set ${sets.join(',')} where id=$1`,vals);
   return res.json({ok:true});
  }
  if(req.method!=='POST')return res.status(405).end();
  return await action(act,req,res,sv,actor,who,t,b);
 }catch(e){console.error(e);res.status(500).json({error:'Erreur serveur'})}
}

async function listTickets(sv,actor,qs){
 const p=[sv.id],w=['t.service_id=$1'];
 const add=(sql,v)=>{p.push(v);w.push(sql.replace('?','$'+p.length))};
 if(qs.status&&qs.status!=='Tous'&&STATUSES.includes(qs.status))add('t.status=?',qs.status);
 if(qs.owner==='me')add('t.owner_id=?',actor.id);
 else if(qs.owner==='none')w.push('t.owner_id is null');
 else if(UUID.test(qs.owner||''))add('t.owner_id=?',qs.owner);
 if(TABS.includes(qs.tab))add('?=any(t.tabs)',qs.tab);
 if(qs.q){
  p.push('%'+String(qs.q).trim().slice(0,100)+'%');const i=p.length;
  w.push(`(t.number::text ilike $${i} or t.customer_name ilike $${i} or t.subject ilike $${i} or t.category ilike $${i} or (not t.sensitive and exists(select 1 from messages m where m.ticket_id=t.id and m.body_text ilike $${i})))`);
 }
 const rows=(await q(`select t.id,t.number,t.subject,t.customer_name,t.customer_email,t.category,t.status,t.sensitive,t.urgent,t.spam,
   t.tabs,t.labels,t.lang,t.owner_id,t.updated_at,o.name oname,o.surname osurname,
   (select m.body_text from messages m where m.ticket_id=t.id and m.direction in ('in','out') order by m.created_at desc limit 1) last_text,
   (select max(m.created_at) from messages m where m.ticket_id=t.id and m.direction='in') last_in
  from tickets t left join users o on o.id=t.owner_id
  where ${w.join(' and ')} order by t.updated_at desc limit 300`,p)).rows;
 const items=rows.map(r=>({
  id:r.id,number:r.number,customer_name:r.customer_name,subject:r.subject,category:r.category,status:r.status,
  sensitive:r.sensitive,urgent:r.urgent,spam:r.spam,tabs:r.tabs,labels:r.labels,lang:r.lang,
  owner:r.owner_id?label({name:r.oname,surname:r.osurname}):null,owner_id:r.owner_id,
  preview:r.sensitive?null:(r.last_text||'').slice(0,160),
  late:!r.status||[SENT,DONE].includes(r.status)?false:!!r.last_in&&Date.now()-new Date(r.last_in).getTime()>sv.alert_hours*3600e3,
  updated_at:r.updated_at
 }));
 const cr=(await q('select x tab,count(*)::int n from tickets t, unnest(t.tabs) x where t.service_id=$1 group by x',[sv.id])).rows;
 const counts=Object.fromEntries(TABS.map(k=>[k,0]));cr.forEach(r=>{counts[r.tab]=r.n});
 return {items,counts};
}

async function detail(sv,t,reveal,who){
 const masked=!!t.sensitive&&!reveal;
 if(t.sensitive&&reveal)await ev(sv.id,t.id,who,'Message complet affiché');
 const messages=(await q('select id,direction,body_text,author_name,created_at from messages where ticket_id=$1 order by created_at',[t.id])).rows
  .map(m=>({id:m.id,direction:m.direction,author:m.author_name,at:m.created_at,
   text:masked&&m.direction==='in'?null:m.body_text}));
 const events=(await q('select actor,label,created_at from events where ticket_id=$1 order by created_at desc',[t.id])).rows;
 const requests=(await q(`select r.id,r.situation,r.answer,r.created_at,r.answered_at,r.reminded_at,u.name,u.surname
  from admin_requests r left join users u on u.id=r.requested_by where r.ticket_id=$1 order by r.created_at`,[t.id])).rows;
 const history=(await q('select id,number,subject,category,status from tickets where service_id=$1 and customer_email=$2 and id<>$3 order by created_at desc',[sv.id,t.customer_email,t.id])).rows;
 const duplicates=t.status===DONE?[]:(await q('select id,number,category from tickets where service_id=$1 and customer_email=$2 and id<>$3 and status<>$4',[sv.id,t.customer_email,t.id,DONE])).rows;
 return {
  ticket:{id:t.id,number:t.number,subject:t.subject,customer_name:t.customer_name,customer_email:t.customer_email,
   greeting:t.greeting,category:t.category,procedure:t.procedure,confidence:t.confidence,status:t.status,
   sensitive:t.sensitive,urgent:t.urgent,spam:t.spam,lang:t.lang,tabs:t.tabs,labels:t.labels,checks:t.checks,
   owner_id:t.owner_id,owner:t.owner_id?await ownerName(t.owner_id):null,macro_id:t.macro_id,
   draft:t.draft,draft_base:t.draft_base,lb:t.lb,created_at:t.created_at,closed:t.status===DONE},
  masked,messages,events,requests,history,duplicates
 };
}

async function action(act,req,res,sv,actor,who,t,b){
 const sid=sv.id;
 switch(act){

 case 'reply':{
  const text=String(b.text||'').trim();
  if(!text)return fail(res,400,'Écrivez un message.');
  if(t.status===DONE)return fail(res,409,'Ticket résolu et fermé définitivement.');
  if(b.note){
   await q("insert into messages(ticket_id,direction,body_text,author_name) values($1,'note',$2,$3)",[t.id,text,who]);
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
  const last=(await q("select message_id,refs from messages where ticket_id=$1 and direction='in' order by created_at desc limit 1",[t.id])).rows[0];
  const r=await sendReply(sv,t,last,text,who);
  await q("insert into messages(ticket_id,direction,message_id,body_text,author_name) values($1,'out',$2,$3,$4)",[t.id,r.messageId,text,who]);
  if(t.draft_base!=null&&text!==String(t.draft_base).trim())
   await q('insert into corrections(service_id,ticket_id,macro_id,draft_original,final_text,sensitive) values($1,$2,$3,$4,$5,$6)',[sid,t.id,t.macro_id,t.draft_base,text,t.sensitive]);
  await q("update tickets set status=$2,updated_at=now(),first_reply_at=coalesce(first_reply_at,now()) where id=$1",[t.id,SENT]);
  await ev(sid,t.id,who,`Envoyé · Objet « ${r.subject} »`);
  return res.json({ok:true,subject:r.subject,unchanged:t.draft_base!=null&&text===String(t.draft_base).trim()});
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
  await ev(sid,t.id,who,`Transféré à ${label(dst)} par ${who}`);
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
  const m=(await q('select * from macros where service_id=$1 and name=$2 and active=true limit 1',[sid,RELANCE])).rows[0];
  if(!m)return fail(res,400,`Macro « ${RELANCE} » introuvable ou désactivée.`);
  const r=await applyMacro(sv,t,m,!!b.force,who,'Relance préparée, à valider');
  if(r==='conflict')return fail(res,409,'Votre brouillon modifié sera remplacé par la relance. Continuer ?',{code:'draft_modified'});
  return res.json({ok:true});
 }

 case 'use-answer':{
  const r=(await q('select answer from admin_requests where id=$1 and ticket_id=$2 and service_id=$3',[Number(b.request_id),t.id,sid])).rows[0];
  if(!r||!r.answer)return fail(res,400,'Aucune réponse de l’administrateur pour cette demande.');
  await q('update tickets set draft=$2,draft_base=$2,status=$3,updated_at=now() where id=$1',[t.id,r.answer,DRAFT]);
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
  await q('update tickets set draft=$2,draft_base=$2,status=$3,updated_at=now() where id=$1',[t.id,answer,DRAFT]);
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
  await q('update tickets set status=$2,updated_at=now() where id=$1',[t.id,DONE]);
  await ev(sid,t.id,who,'Résolu et fermé définitivement');
  return res.json({ok:true});
 }

 case 'reopen':{
  await q('update tickets set status=$2,updated_at=now() where id=$1',[t.id,SENT]);
  await ev(sid,t.id,who,'Ticket rouvert');
  return res.json({ok:true});
 }

 case 'not-spam':{
  if(!t.spam)return fail(res,400,'Ce ticket n’est pas classé comme démarchage.');
  const d=`Bonjour ${greet(t)},\n\n`;
  await q("update tickets set spam=false,tabs=array['ordinaire'],category='Non classée',draft=$2,draft_base=$2,status=$3,updated_at=now() where id=$1",[t.id,d,DRAFT]);
  await ev(sid,t.id,who,'Reclassé : pas du spam');
  return res.json({ok:true});
 }

 case 'merge':{
  const oid=Number(b.from);
  if(!Number.isInteger(oid)||oid===t.id)return fail(res,400,'Ticket à fusionner invalide.');
  const o=await getTicket(sid,oid);
  if(!o)return fail(res,404,'Ticket introuvable.');
  if(o.status===DONE)return fail(res,400,'Le ticket à fusionner est déjà fermé.');
  await tx(async c=>{
   for(const tb of ['messages','events','admin_requests','corrections'])
    await c.query(`update ${tb} set ticket_id=$1 where ticket_id=$2`,[t.id,o.id]);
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
