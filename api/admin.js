import {q,tx} from '../lib/db.js';
import {session,fullName} from '../lib/actor.js';
import {deleteBytes} from '../lib/storage.js';
import {compare,weeklyDaily} from '../lib/metrics.js';
import {readLabel,noteLabel} from '../lib/receipts.js';

const NEW='Nouveau',DRAFT='Brouillon prêt',SENT='Envoyé',DONE='Résolu',ADMIN='Transmis à l’administrateur';
const STATUSES=[NEW,DRAFT,SENT,DONE,ADMIN];
const RETENTION=[6,12,24];
const YM=/^\d{4}-(0[1-9]|1[0-2])$/;
const mins=ts=>ts?Math.round((Date.now()-new Date(ts).getTime())/60000):0;
const clip=(s,n)=>String(s??'').trim().slice(0,n);
const fail=(res,c,error)=>res.status(c).json({error});

// Nombre maximal de messages demandés en une fois par l’interface (voir MAX_RCPT dans public/js/refresh.js).
const RCPT_MAX=60;

// Cache court des compteurs : évite de refaire les mêmes requêtes à chaque passage de l’interface.
// Par espace et par utilisateur, 10 secondes. Propre à chaque instance de fonction : une donnée n’est jamais périmée de plus de 10 s.
const COUNTS_TTL=10000;
const countsCache=new Map();

// Éléments qui attendent une décision ou une relance. Les rôles n’en voient pas les mêmes.
// Utilisé par la liste « Relances » : tous les éléments, avec leur détail.
async function relances(sv,me){
 const out=[];
 if(me.role==='owner'){
  (await q(`select r.id,r.created_at,t.id tid,t.number,t.customer_name from admin_requests r join tickets t on t.id=r.ticket_id
    where r.service_id=$1 and r.answer is null order by r.created_at`,[sv.id])).rows
   .forEach(r=>out.push({kind:'request',title:'Demande d’un agent sans réponse',ref:`${r.customer_name||''} · #${r.number}`,ticket_id:r.tid,since_min:mins(r.created_at),action:'Ouvrir le ticket'}));
  (await q(`select id,number,customer_name,sensitive,updated_at from tickets where service_id=$1 and status=$2
    and (sensitive or updated_at<now()-interval '2 hours') order by updated_at`,[sv.id,DRAFT])).rows
   .forEach(t=>out.push({kind:'draft',title:t.sensitive?'Ticket sensible à relire':'Brouillon non validé depuis plus de 2 h',ref:`${t.customer_name||''} · #${t.number}`,ticket_id:t.id,since_min:mins(t.updated_at),action:'Ouvrir'}));
  // La table invites n’a pas de colonne created_at : la création est 7 jours avant l’expiration.
  (await q(`select email,expires_at-interval '7 days' created_at from invites where service_id=$1 and expires_at>now() order by expires_at`,[sv.id])).rows
   .forEach(i=>out.push({kind:'invite',title:'Invitation non acceptée',ref:i.email,ticket_id:null,since_min:mins(i.created_at),action:'Ouvrir l’équipe'}));
 }else{
  (await q(`select r.id,r.created_at,t.id tid,t.number,t.customer_name from admin_requests r join tickets t on t.id=r.ticket_id
    where r.service_id=$1 and r.requested_by=$2 and r.answer is null order by r.created_at`,[sv.id,me.id])).rows
   .forEach(r=>out.push({kind:'remind',title:'Votre demande à l’administrateur est sans réponse',ref:`${r.customer_name||''} · #${r.number}`,ticket_id:r.tid,since_min:mins(r.created_at),action:'Relancer l’administrateur'}));
 }
 (await q(`select id,number,customer_name,updated_at from tickets where service_id=$1 and status=$2 and updated_at<now()-interval '24 hours' order by updated_at`,[sv.id,SENT])).rows
  .forEach(t=>out.push({kind:'client',title:'Client sans réponse depuis plus de 24 h',ref:`${t.customer_name||''} · #${t.number}`,ticket_id:t.id,since_min:mins(t.updated_at),action:'Préparer la relance'}));
 return out;
}

// Nombre d’éléments à relancer, en une seule requête agrégée. Mêmes règles que relances(), sans le détail.
// Le propriétaire compte tous les éléments ; l’agent ne compte que ses propres demandes.
async function countReminders(sv,me){
 const owner=me.role==='owner';
 const params=owner?[sv.id,DRAFT,SENT]:[sv.id,SENT,me.id];
 const sql=owner
  ?`select
     (select count(*) from admin_requests r where r.service_id=$1 and r.answer is null)
    +(select count(*) from tickets where service_id=$1 and status=$2 and (sensitive or updated_at<now()-interval '2 hours'))
    +(select count(*) from invites where service_id=$1 and expires_at>now())
    +(select count(*) from tickets where service_id=$1 and status=$3 and updated_at<now()-interval '24 hours') n`
  :`select
     (select count(*) from admin_requests r where r.service_id=$1 and r.requested_by=$3 and r.answer is null)
    +(select count(*) from tickets where service_id=$1 and status=$2 and updated_at<now()-interval '24 hours') n`;
 return (await q(sql,params)).rows[0].n;
}

// Compteurs légers pour le rafraîchissement : nombres seulement, aucun contenu ni nom.
// Résultat mis en cache 10 secondes par espace et par utilisateur (voir COUNTS_TTL).
async function counts(sv,me){
 const key=`${sv.id}:${me.id}`;
 const hit=countsCache.get(key);
 if(hit&&Date.now()-hit.at<COUNTS_TTL)return hit.value;
 const [open,waiting,reminders]=await Promise.all([
  q('select count(*)::int n from tickets where service_id=$1 and status<>$2',[sv.id,DONE]),
  q('select count(*)::int n from tickets where service_id=$1 and status=$2',[sv.id,DRAFT]),
  countReminders(sv,me)
 ]);
 const value={open:open.rows[0].n,waiting:waiting.rows[0].n,reminders:Number(reminders)};
 countsCache.set(key,{at:Date.now(),value});
 // Nettoyage léger : on retire les entrées expirées quand la carte grossit.
 if(countsCache.size>500)for(const [k,v] of countsCache)if(Date.now()-v.at>COUNTS_TTL)countsCache.delete(k);
 return value;
}

// Libellés d’accusé de lecture pour une liste d’identifiants de messages.
// Seuls les messages de l’espace courant sont lus ; un identifiant étranger ou invalide est ignoré.
// Réponses envoyées : readLabel à partir de read_receipts. Notes : noteLabel à partir de messages.note_viewed_*.
async function receipts(sv,req,res){
 const ids=[...new Set(String(req.query.ids||'').split(',').map(x=>Number(x)).filter(n=>Number.isInteger(n)&&n>0))].slice(0,RCPT_MAX);
 if(!ids.length)return res.json({labels:{}});
 const msgs=(await q(
  `select m.id,m.direction,m.note_viewed_by,m.note_viewed_at,
    r.sent_at,r.delivered_at,r.opened_at,r.bounced_at
   from messages m
   join tickets t on t.id=m.ticket_id
   left join read_receipts r on r.message_id=m.id
   where t.service_id=$1 and m.id=any($2::bigint[]) and m.direction in ('out','note')`,
  [sv.id,ids])).rows;
 const labels={};
 for(const m of msgs){
  labels[String(m.id)]=m.direction==='note'
   ?noteLabel(m.note_viewed_by,m.note_viewed_at)
   :readLabel(m.sent_at?{sent_at:m.sent_at,delivered_at:m.delivered_at,opened_at:m.opened_at,bounced_at:m.bounced_at}:null);
 }
 return res.json({labels});
}

// Tableau de bord : indicateurs d’ensemble pour l’espace, avec les délais et le taux de réponses sans modification.
async function dashboard(sv,me){
 const [tot,st,cat,del,rep]=await Promise.all([
  q('select count(*)::int n from tickets where service_id=$1',[sv.id]),
  q('select status,count(*)::int n from tickets where service_id=$1 group by status',[sv.id]),
  q('select category,count(*)::int n from tickets where service_id=$1 group by category order by n desc',[sv.id]),
  q('select round(avg(extract(epoch from (first_reply_at-created_at))/3600)::numeric,1) h from tickets where service_id=$1 and first_reply_at is not null',[sv.id]),
  q(`select count(*)::int replied,
      (select count(distinct c.ticket_id)::int from corrections c where c.service_id=$1) corrected
     from tickets where service_id=$1 and first_reply_at is not null`,[sv.id])
 ]);
 const replied=rep.rows[0].replied,corrected=rep.rows[0].corrected;
 const statusCount=s=>st.rows.find(r=>r.status===s)?.n||0;
 const reminders=await countReminders(sv,me);
 return {
  total:tot.rows[0].n,
  waiting:statusCount(DRAFT),
  reminders:Number(reminders),
  avg_delay_h:del.rows[0].h==null?null:Number(del.rows[0].h),
  unchanged_pct:replied?Math.max(0,Math.round((replied-corrected)/replied*100)):null,
  families:cat.rows,
  statuses:STATUSES.map(s=>({status:s,count:statusCount(s)})),
  status_note:'Nouveau : reçu, pas encore classé. Brouillon prêt : réponse préliminaire à vérifier. Envoyé : réponse envoyée au client. Résolu : ticket clôturé définitivement. Transmis à l’administrateur : en attente de sa décision.'
 };
}

// Cinq éléments au plus par carte du tableau de bord. « Rappels à traiter » passe par la vue relances.
const LIST=5;
const preview=s=>String(s??'').replace(/\s+/g,' ').trim().slice(0,160);
async function dashList(sv,kind){
 if(kind==='open'){
  const items=(await q(`select id,number,customer_name,customer_email,category,status,sensitive,updated_at from tickets
   where service_id=$1 and status<>$2 order by updated_at desc limit ${LIST}`,[sv.id,DONE])).rows;
  return {items};
 }
 if(kind==='waiting'){
  const items=(await q(`select t.id,t.number,t.customer_name,t.customer_email,t.category,t.sensitive,t.updated_at,
    (select m.body_text from messages m where m.ticket_id=t.id and m.direction='in' order by m.created_at desc limit 1) last_in
   from tickets t where t.service_id=$1 and t.status=$2 order by t.updated_at desc limit ${LIST}`,[sv.id,DRAFT])).rows
   .map(r=>({id:r.id,number:r.number,customer_name:r.customer_name,customer_email:r.customer_email,category:r.category,sensitive:r.sensitive,
    updated_at:r.updated_at,preview:r.sensitive?null:preview(r.last_in)}));
  return {items};
 }
 if(kind==='archived'){
  const items=(await q(`select id,number,customer_name,customer_email,category,resolved_at from tickets
   where service_id=$1 and status=$2 order by resolved_at desc nulls last limit ${LIST}`,[sv.id,DONE])).rows;
  return {items};
 }
 if(kind==='delay'){
  const items=(await q(`select id,number,customer_name,customer_email,created_at,first_reply_at,
    round((extract(epoch from (first_reply_at-created_at))/3600)::numeric,1) h
   from tickets where service_id=$1 and first_reply_at is not null order by first_reply_at desc limit ${LIST}`,[sv.id])).rows
   .map(r=>({id:r.id,number:r.number,customer_name:r.customer_name,customer_email:r.customer_email,created_at:r.created_at,
    first_reply_at:r.first_reply_at,h:r.h==null?null:Number(r.h)}));
  return {items};
 }
 if(kind==='unchanged'){
  const items=(await q(`select t.id,t.number,t.customer_name,t.customer_email,t.first_reply_at,
    exists(select 1 from corrections c where c.ticket_id=t.id) corrected
   from tickets t where t.service_id=$1 and t.first_reply_at is not null order by t.first_reply_at desc limit ${LIST}`,[sv.id])).rows;
  return {items};
 }
 return null;
}

async function demandes(sv,me){
 const own=me.role!=='owner';
 const rows=(await q(`select r.id,r.ticket_id,r.situation,r.answer,r.created_at,r.answered_at,r.reminded_at,
   t.number,t.customer_name,t.category,t.status,u.name uname,u.surname usurname
  from admin_requests r join tickets t on t.id=r.ticket_id left join users u on u.id=r.requested_by
  where r.service_id=$1 ${own?'and r.requested_by=$2':''} order by r.created_at desc limit 200`,own?[sv.id,me.id]:[sv.id])).rows;
 return rows.map(r=>({id:r.id,ticket_id:r.ticket_id,number:r.number,customer_name:r.customer_name,category:r.category,
  status:r.status,situation:r.situation,answer:r.answer,requested_by:fullName({name:r.uname,surname:r.usurname}),
  created_at:r.created_at,answered:!!r.answer,answered_at:r.answered_at,reminded_at:r.reminded_at,minutes_waiting:mins(r.created_at)}));
}

// Satisfaction : nombre d’enquêtes envoyées, réponses, note moyenne et derniers commentaires (visibles de l’équipe seulement).
async function csatStats(sv){
 const s=(await q(`select count(*)::int sent,
   count(*) filter (where answered_at is not null)::int responses,
   round(avg(rating) filter (where answered_at is not null)::numeric,2) avg
  from surveys where service_id=$1`,[sv.id])).rows[0];
 const comments=(await q(`select rating,comment,answered_at from surveys
  where service_id=$1 and answered_at is not null and comment<>'' order by answered_at desc limit 10`,[sv.id])).rows;
 return {
  enabled:!!sv.csat_enabled,
  sent:s.sent,
  responses:s.responses,
  average:s.avg==null?null:Number(s.avg),
  comments:comments.map(c=>({rating:c.rating,comment:c.comment,answered_at:c.answered_at}))
 };
}

// Statistiques. Les jours sont calculés dans le code (UTC) : la base ne fait que des lectures simples.
// Chaque partie est isolée : si l’une échoue, les autres restent affichées, avec un avertissement.
async function stats(sv){
 const days=[];
 for(let i=6;i>=0;i--)days.push(new Date(Date.now()-i*864e5).toISOString().slice(0,10));
 const from=new Date(Date.now()-6*864e5);
 from.setUTCHours(0,0,0,0);
 const byDay=new Map(days.map(d=>[d,0]));
 const warnings=[];

 try{
  const rows=(await q('select created_at from tickets where service_id=$1 and created_at>=$2',[sv.id,from.toISOString()])).rows;
  for(const r of rows){
   const d=new Date(r.created_at).toISOString().slice(0,10);
   if(byDay.has(d))byDay.set(d,byDay.get(d)+1);
  }
 }catch(e){console.error('admin stats days:',e.message);warnings.push('Répartition par jour indisponible.')}

 let motifs=[];
 try{
  motifs=(await q('select category,count(*)::int n from tickets where service_id=$1 group by category having count(*)>1 order by n desc',[sv.id])).rows;
 }catch(e){console.error('admin stats motifs:',e.message);warnings.push('Motifs indisponibles.')}

 let csat={enabled:!!sv.csat_enabled,sent:0,responses:0,average:null,comments:[]};
 try{csat=await csatStats(sv)}
 catch(e){console.error('admin stats satisfaction:',e.message);warnings.push('Satisfaction indisponible.')}

 return {
  days:days.map(d=>({day:d,n:byDay.get(d)})),
  motifs,
  warning:warnings.join(' ')||null,
  csat
 };
}

// Journal : 30 événements par page, les plus récents d’abord. Seuls les événements de moins de 7 jours existent (purge dans api/cron.js).
// L’export CSV contient tout ce qui reste (jusqu’à 2000 lignes).
const JOURNAL_PAGE=30;
async function journal(sv,req,res){
 const csv=req.query.format==='csv';
 if(csv){
  const rows=(await q(`select e.created_at,e.actor,e.label,t.number from events e left join tickets t on t.id=e.ticket_id
   where e.service_id=$1 order by e.created_at desc limit 2000`,[sv.id])).rows;
  const esc=s=>`"${String(s??'').replace(/"/g,'""')}"`;
  const lines=['date;ticket;evenement;auteur',...rows.map(r=>[new Date(r.created_at).toISOString(),r.number?'#'+r.number:'',r.label,r.actor].map(esc).join(';'))];
  res.setHeader('Content-Type','text/csv; charset=utf-8');
  res.setHeader('Content-Disposition','attachment; filename="journal-audit.csv"');
  return res.send('\uFEFF'+lines.join('\n'));
 }
 const total=(await q('select count(*)::int n from events where service_id=$1',[sv.id])).rows[0].n;
 const pages=Math.max(1,Math.ceil(total/JOURNAL_PAGE));
 const page=Math.min(Math.max(1,Number(req.query.page)||1),pages);
 const rows=(await q(`select e.created_at,e.actor,e.label,t.number from events e left join tickets t on t.id=e.ticket_id
  where e.service_id=$1 order by e.created_at desc limit $2 offset $3`,[sv.id,JOURNAL_PAGE,(page-1)*JOURNAL_PAGE])).rows;
 return res.json({events:rows,total,page,pages,page_size:JOURNAL_PAGE});
}

// Export CSV des tickets ouverts ou des archives (tout, ou un mois). Un ticket sensible n’exporte ni nom, ni adresse, ni objet.
async function csvExport(sv,me,qs,res){
 const scope=qs.scope==='archives'?'archives':'open';
 const month=YM.test(qs.month||'')?qs.month:null;
 const p=[sv.id],w=['t.service_id=$1'];
 if(scope==='archives'){
  w.push("t.status='Résolu'");
  if(month){p.push(month);w.push(`to_char(t.resolved_at at time zone 'UTC','YYYY-MM')=$${p.length}`)}
 }else w.push("t.status<>'Résolu'");
 const rows=(await q(`select t.number,t.created_at,t.resolved_at,t.status,t.category,t.sensitive,t.customer_email,t.customer_name,t.subject,
   t.first_reply_at,o.name oname,o.surname osurname
  from tickets t left join users o on o.id=t.owner_id where ${w.join(' and ')} order by t.number`,p)).rows;
 const cell=v=>`"${String(v??'').replace(/"/g,'""')}"`;
 const head=['Numéro','Reçu le','Résolu le','Statut','Catégorie','Client','Adresse','Objet','Première réponse (h)','Propriétaire'];
 const lines=[head.map(cell).join(';')];
 for(const r of rows){
  const hide=r.sensitive;
  const delay=r.first_reply_at?((new Date(r.first_reply_at)-new Date(r.created_at))/3600e3).toFixed(1):'';
  lines.push([
   r.number,
   r.created_at?new Date(r.created_at).toISOString():'',
   r.resolved_at?new Date(r.resolved_at).toISOString():'',
   r.status,r.category,
   hide?'Ticket sensible':(r.customer_name||''),
   hide?'masqué':r.customer_email,
   hide?'masqué':r.subject,
   delay,
   fullName({name:r.oname,surname:r.osurname})
  ].map(cell).join(';'));
 }
 const label=scope==='archives'?'archives'+(month?' '+month:''):'tickets ouverts';
 await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',[sv.id,fullName(me),`Export CSV (${label})`]);
 const name=`export-${scope}${month?'-'+month:''}.csv`;
 res.setHeader('Content-Type','text/csv; charset=utf-8');
 res.setHeader('Content-Disposition',`attachment; filename="${name}"`);
 return res.send('\uFEFF'+lines.join('\r\n'));
}

async function exportClient(sv,me,email,res){
 const tickets=(await q('select * from tickets where service_id=$1 and lower(customer_email)=$2 order by created_at',[sv.id,email])).rows;
 if(!tickets.length)return fail(res,404,'Aucun ticket pour cette adresse.');
 const out=[];
 for(const t of tickets){
  const msgs=(await q('select direction,author_name,body_text,created_at from messages where ticket_id=$1 order by created_at',[t.id])).rows;
  out.push({number:t.number,subject:t.subject,category:t.category,status:t.status,created_at:t.created_at,
   messages:msgs.map(m=>({direction:m.direction,author:m.author_name,at:m.created_at,text:m.body_text}))});
 }
 await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',[sv.id,fullName(me),'Export des données d’un client']);
 res.setHeader('Content-Disposition','attachment; filename="export-client.json"');
 return res.json({customer_email:email,exported_at:new Date(),tickets:out});
}

// Suppression RGPD : l’adresse doit être recopiée. Les fichiers R2 du client sont retirés après la suppression en base.
// Les enquêtes et la liste de suppression de ce client disparaissent avec ses tickets et ses adresses.
async function purge(sv,me,b,res){
 const email=clip(b.email,200).toLowerCase();
 if(!email||clip(b.confirm,200).toLowerCase()!==email)return fail(res,400,'Recopiez l’adresse du client pour confirmer la suppression.');
 // Clés R2 lues avant la suppression des lignes.
 const keys=(await q(
  "select a.storage_key from attachments a join tickets t on t.id=a.ticket_id where t.service_id=$1 and lower(t.customer_email)=$2 and a.stored_in='r2'",
  [sv.id,email])).rows.map(r=>r.storage_key);
 const n=await tx(async c=>{
  const r=await c.query('delete from tickets where service_id=$1 and lower(customer_email)=$2 returning id',[sv.id,email]);
  await c.query('delete from ignored_mail where service_id=$1 and lower(from_email)=$2',[sv.id,email]);
  await c.query('delete from unsubscribes where service_id=$1 and email=$2',[sv.id,email]);
  await c.query('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',[sv.id,fullName(me),'Données d’un client supprimées (demande RGPD)']);
  return r.rowCount;
 });
 await Promise.all(keys.map(k=>deleteBytes(k).catch(e=>console.error('r2',e.message))));
 return res.json({ok:true,tickets:n});
}

// Liste de suppression : lecture et ajout pour tous les membres, retrait réservé au propriétaire.
async function unsubList(sv){
 return (await q('select email,added_by,created_at from unsubscribes where service_id=$1 order by created_at desc limit 500',[sv.id])).rows;
}

export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 const view=String(req.query.view||''),act=String(req.query.action||''),b=req.body||{};
 const owner=me.role==='owner';
 try{
  if(req.method==='GET'){
   // Compteurs du menu et du tableau de bord : nombres seulement, rafraîchis à intervalle régulier.
   if(view==='counts')return res.json(await counts(sv,me));
   // Libellés d’accusé de lecture : accessibles à tous les membres, pour les tickets qu’ils consultent.
   if(view==='receipts')return receipts(sv,req,res);
   if(view==='relances')return res.json({items:await relances(sv,me)});
   if(view==='demandes')return res.json({items:await demandes(sv,me)});
   if(view==='dash')return res.json(await dashboard(sv,me));
   if(view==='dash-list'){
    const d=await dashList(sv,String(req.query.kind||''));
    return d?res.json(d):fail(res,400,'Vue inconnue.');
   }
   // Comparaison de périodes : semaine en cours ou 7 derniers jours. Chiffres d’équipe uniquement.
   if(view==='compare'){
    const mode=req.query.mode==='rolling'?'rolling':'week';
    return res.json(await compare(sv.id,mode));
   }
   // Tendance par jour : semaine précédente et semaine en cours, lundi à dimanche.
   if(view==='daily')return res.json(await weeklyDaily(sv.id));
   if(view==='unsubs')return res.json({items:await unsubList(sv)});
   if(view==='journal')return journal(sv,req,res);
   if(!owner)return fail(res,403,'Réservé au propriétaire.');
   if(view==='csv')return csvExport(sv,me,req.query,res);
   if(view==='stats')return res.json(await stats(sv));
   if(view==='retention')return res.json({months:sv.retention_months,options:RETENTION});
   if(view==='export')return exportClient(sv,me,clip(req.query.email,200).toLowerCase(),res);
   return fail(res,400,'Vue inconnue.');
  }
  if(req.method!=='POST')return res.status(405).end();

  // Ajout à la liste de suppression : ouvert à tous les membres (un agent peut noter une désinscription confirmée).
  if(act==='unsub-add'){
   const email=clip(b.email,200).toLowerCase();
   if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return fail(res,400,'Adresse e-mail invalide.');
   await q('insert into unsubscribes(service_id,email,added_by) values($1,$2,$3) on conflict do nothing',[sv.id,email,fullName(me)]);
   await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',[sv.id,fullName(me),'Adresse ajoutée à la liste de suppression']);
   return res.json({ok:true});
  }

  if(!owner)return fail(res,403,'Réservé au propriétaire.');
  if(act==='retention'){
   const m=Number(b.months);
   if(!RETENTION.includes(m))return fail(res,400,'Durée non autorisée.');
   await q('update services set retention_months=$2 where id=$1',[sv.id,m]);
   return res.json({ok:true});
  }
  // Enquête : la date d’activation n’est renouvelée qu’à chaque réactivation. Les tickets résolus avant ne reçoivent rien.
  if(act==='csat'){
   await q(`update services set csat_enabled=$2::boolean,
     csat_since=case when $2::boolean then now() else csat_since end where id=$1`,[sv.id,!!b.enabled]);
   return res.json({ok:true});
  }
  // Retrait d’une adresse de la liste de suppression : réservé au propriétaire.
  if(act==='unsub-remove'){
   const email=clip(b.email,200).toLowerCase();
   const r=await q('delete from unsubscribes where service_id=$1 and email=$2',[sv.id,email]);
   if(!r.rowCount)return fail(res,404,'Adresse introuvable.');
   await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',[sv.id,fullName(me),'Adresse retirée de la liste de suppression']);
   return res.json({ok:true});
  }
  if(act==='purge')return purge(sv,me,b,res);
  return fail(res,400,'Action inconnue.');
 }catch(e){
  console.error('admin',req.query.view||req.query.action,e);
  res.status(500).json({error:'Erreur serveur'});
 }
}
