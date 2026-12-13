import {simpleParser} from 'mailparser';
import {q,tx} from './db.js';
import {ignoreReason} from './antiloop.js';
import {draftWithAI} from './ai.js';
import {DEFAULT_MACROS} from '../api/macros.js';

// Classement par mots-clés, repris de la logique de la maquette. Les catégories suivent le livret de support.
const RULES=[
 {cat:'Facture',tabs:['ordinaire'],proc:'Procédure 4',re:/facture|reçu|invoice|receipt/i,macro:'Facture'},
 {cat:'Remboursement',tabs:['ordinaire'],proc:'Procédure 8',re:/rembours|refund|litige|chargeback/i,macro:'Remboursement dans les 14 jours',manual:true},
 {cat:'Accès aux formations',tabs:['ordinaire','acces'],proc:'Procédure 2',re:/accès|acces|mot de passe|code|connexion|login|password|identifiant/i,macro:'Accès : codes non reçus ou mot de passe perdu'},
 {cat:'Replay de webinaire',tabs:['ordinaire','webinaire'],proc:'Procédure 11',re:/replay|webinaire|webinar|enregistrement/i,macro:'Replay d’un webinaire'},
 {cat:'Désinscription',tabs:['ordinaire'],proc:'Procédure 6',re:/désinscri|desinscri|unsubscribe|retirer.*(liste|envoi)/i,macro:'Désinscription des e-mails'},
 {cat:'Question avant achat',tabs:['ordinaire'],proc:'Procédure 5',re:/prix|tarif|programme|durée|avant d.acheter|question/i,macro:'Question avant achat'},
 {cat:'Promotion',tabs:['ordinaire'],proc:'Procédure 9',re:/promo|code promo|réduction|offre/i,macro:'Promotion terminée'}
];
const SPAM=/(boost your|seo audit|free audit|guaranteed ranking|crypto|casino|loan offer|dear owner)/i;
const SENSITIVE=/(suicid|je ne veux plus vivre|deuil|décès|violence|menace|harcèle|urgence médicale|dépression)/i;

function classify(text,isSpam){
 if(isSpam)return {cat:'Démarchage commercial',tabs:['spam'],proc:'Aucune',conf:'Haute',spam:true};
 for(const r of RULES)if(r.re.test(text))return {cat:r.cat,tabs:r.tabs,proc:r.proc,conf:'Moyenne',macro:r.macro,manual:!!r.manual};
 return {cat:'Non classée',tabs:['ordinaire'],proc:'Non déterminée',conf:'—',macro:null};
}
const langOf=t=>/\b(the|and|you|your|please)\b/i.test(t)&&!/\b(le|la|les|vous|est)\b/i.test(t)?'Anglais':'Français';

// Traite un courrier brut (RFC822) : anti-boucle, puis ticket ou nouveau message dans un ticket existant.
export async function ingest(svc,raw){
 const m=await simpleParser(raw),a=m.from?.value?.[0]||{},from=(a.address||'').toLowerCase();
 const subject=m.subject||'(sans objet)',mid=m.messageId||null;
 if(mid){
  const d=await q('select 1 from messages mm join tickets t on t.id=mm.ticket_id where t.service_id=$1 and mm.message_id=$2',[svc.id,mid]);
  if(d.rowCount)return {duplicate:true};
 }
 await q('update services set first_inbound_at=coalesce(first_inbound_at,now()) where id=$1',[svc.id]);

 // Messages de configuration (confirmation de transfert Gmail) : affichés dans les réglages, pas de ticket.
 if(/forwarding confirmation|confirmation de transfert|forwarding-noreply@google\.com/i.test(subject+' '+from)){
  await q('insert into setup_messages(service_id,from_email,subject,body_text) values($1,$2,$3,$4)',[svc.id,from,subject,(m.text||'').slice(0,3000)]);
  return {setup:true};
 }

 const dom=String(process.env.INBOUND_DOMAIN||'').toLowerCase();
 let why=dom&&from.endsWith('@'+dom)?'Message de la plateforme (anti-boucle)':ignoreReason(m,svc.support_email);
 if(!why){
  const r=await q("select count(*)::int n from messages mm join tickets t on t.id=mm.ticket_id where t.service_id=$1 and t.customer_email=$2 and mm.direction='in' and mm.created_at>now()-interval '10 minutes'",[svc.id,from]);
  if(r.rows[0].n>=5)why='Plus de 5 messages en 10 minutes';
 }
 if(why){
  await q('insert into ignored_mail(service_id,from_email,subject,reason) values($1,$2,$3,$4)',[svc.id,from,subject,why]);
  return {ignored:why};
 }

 const text=(m.text||'').slice(0,50000),refs=[].concat(m.references||[],m.inReplyTo||[]),tag=subject.match(/\[#(\d+)\]/);
 const c0=classify(subject+'\n'+text,SPAM.test(text));
 const sensitive=SENSITIVE.test(text);
 const lang=langOf(text);

 // Macro de départ : nom de la macro correspondant à la catégorie, ou aucune.
 const macroName=c0.macro||null;
 const macroBody=macroName?(DEFAULT_MACROS.find(x=>x.name===macroName)?.body||null):null;

 const result=await tx(async c=>{
  let t=null;
  if(tag)t=(await c.query('select * from tickets where service_id=$1 and number=$2',[svc.id,+tag[1]])).rows[0];
  if(!t&&refs.length)t=(await c.query('select t.* from tickets t join messages mm on mm.ticket_id=t.id where t.service_id=$1 and mm.message_id=any($2) limit 1',[svc.id,refs])).rows[0];
  if(t){
   await c.query("update tickets set updated_at=now(),status=case when status in ('Résolu','Envoyé') then 'Nouveau' else status end where id=$1",[t.id]);
   await c.query("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",
    [svc.id,t.id,t.status==='Résolu'?'Réponse du client : ticket rouvert automatiquement':'Réponse du client rattachée au ticket']);
  }else{
   const n=(await c.query('select coalesce(max(number),0)+1 n from tickets where service_id=$1',[svc.id])).rows[0].n;
   t=(await c.query(
    `insert into tickets(service_id,number,subject,customer_email,customer_name,category,tabs,spam,procedure,confidence,lang,sensitive,checks)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning *`,
    [svc.id,n,subject.replace(/^((re|tr|fwd?)\s*:\s*)+/i,''),from,a.name||from,c0.cat,c0.tabs,!!c0.spam,c0.proc,c0.conf,lang,sensitive,
     JSON.stringify(c0.spam?[]:[{label:'Achat dans LearnyBox',done:false},{label:'Accès ouvert',done:false}])])).rows[0];
   await c.query("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système','Ticket reçu')",[svc.id,t.id]);
   await c.query("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",
    [svc.id,t.id,c0.spam?'Détecté comme démarchage':`Classé : ${c0.cat}`]);
  }
  await c.query("insert into messages(ticket_id,direction,message_id,in_reply_to,refs,body_text,author_name) values($1,'in',$2,$3,$4,$5,$6)",
   [t.id,mid,m.inReplyTo||null,refs.join(' '),text,a.name||from]);
  return t;
 });

 // Brouillon initial : seulement si le ticket n’a pas encore de brouillon, ni démarchage, ni remboursement manuel.
 if(!result.spam&&result.draft==null&&macroBody&&!c0.manual){
  const greet=result.customer_name||'';
  const base=macroBody.split('{p}').join(greet);
  const ai=await draftWithAI({message:text,customerName:greet,category:c0.cat,macro:macroBody,sensitive,lang});
  const draft=ai||base;
  await q(`update tickets set macro_id=(select id from macros where service_id=$1 and name=$2 limit 1),
    draft=$3,draft_base=$4,status=case when status='Nouveau' then 'Brouillon prêt' else status end where id=$5`,
   [svc.id,macroName,draft,base,result.id]);
  await q("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",
   [svc.id,result.id,ai?'Brouillon généré par IA':`Brouillon créé depuis la macro « ${macroName} »`]);
 }
 return {ticket:result.number,category:c0.cat};
}
