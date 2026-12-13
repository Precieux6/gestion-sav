import {simpleParser} from 'mailparser';
import {q,tx} from './db.js';
import {ignoreReason} from './antiloop.js';
import {draftWithAI} from './ai.js';
import {dec} from './crypto.js';
import {notify} from './notify.js';

// Classement par mots-clés (livret de support). Déterministe : l’IA ne sert qu’à rédiger le brouillon.
// Le champ macro désigne le « kind » de la macro de l’espace (son nom d’origine).
const RULES=[
 {cat:'Facture',tabs:['ordinaire'],proc:'Procédure 4',re:/facture|reçu|invoice|receipt/i,macro:'Facture'},
 {cat:'Remboursement',tabs:['ordinaire'],proc:'Procédure 8',re:/rembours|refund|litige|chargeback/i,macro:'Remboursement dans les 14 jours',manual:true},
 {cat:'Accès aux formations',tabs:['ordinaire','acces'],proc:'Procédure 2',re:/accès|acces|mot de passe|code|connexion|login|password|identifiant/i,macro:'Accès : codes non reçus ou mot de passe perdu'},
 {cat:'Replay de webinaire',tabs:['ordinaire','webinaire'],proc:'Procédure 11',re:/replay|webinaire|webinar|enregistrement/i,macro:'Replay d’un webinaire'},
 {cat:'Désinscription',tabs:['ordinaire'],proc:'Procédure 6',re:/désinscri|desinscri|unsubscribe|retirer.*(liste|envoi)/i,macro:'Désinscription des e-mails'},
 {cat:'Question avant achat',tabs:['ordinaire'],proc:'Procédure 5',re:/prix|tarif|programme|durée|avant d.acheter|question/i,macro:'Question avant achat'},
 {cat:'Promotion',tabs:['ordinaire'],proc:'Procédure 9',re:/promo|réduction|offre/i,macro:'Promotion terminée'}
];
const SPAM=/(boost your|seo audit|free audit|guaranteed ranking|crypto|casino|loan offer|dear owner)/i;
const SENSITIVE=/(suicid|je ne veux plus vivre|deuil|décès|violence|menace|harcèle|urgence médicale|dépression)/i;

function classify(text,isSpam){
 if(isSpam)return {cat:'Démarchage commercial',tabs:['spam'],proc:'Aucune',conf:'Haute',spam:true,macro:null};
 for(const r of RULES)if(r.re.test(text))return {cat:r.cat,tabs:r.tabs,proc:r.proc,conf:'Moyenne',macro:r.macro,manual:!!r.manual};
 return {cat:'Non classée',tabs:['ordinaire'],proc:'Non déterminée',conf:'—',macro:null};
}
const langOf=t=>/\b(the|and|you|your|please)\b/i.test(t)&&!/\b(le|la|les|vous|est)\b/i.test(t)?'Anglais':'Français';

// Seuil anti-boucle : nombre de messages d’un même expéditeur accepté en 10 minutes.
const BURST=()=>+process.env.INBOUND_BURST_LIMIT||10;

// Pièces jointes reçues : 5 par message, 3 Mo chacune. Les images incorporées (logos de signature) sont ignorées.
const MAX_ATT=3*1024*1024;
async function keepAttachments(c,sid,tid,mid,list){
 let n=0;
 for(const a of list||[]){
  if(n>=5)break;
  if(a.related||!a.content||!a.content.length||a.content.length>MAX_ATT)continue;
  const name=String(a.filename||'piece-jointe').replace(/[\\/:*?"<>|\r\n\t]/g,'_').trim().slice(0,120)||'piece-jointe';
  await c.query("insert into attachments(service_id,ticket_id,message_id,kind,filename,mime,size,data) values($1,$2,$3,'in',$4,$5,$6,$7)",
   [sid,tid,mid,name,String(a.contentType||'application/octet-stream').slice(0,100),a.content.length,a.content]);
  n++;
 }
}

export async function ingest(svc,raw){
 const m=await simpleParser(raw),a=m.from?.value?.[0]||{},from=(a.address||'').toLowerCase();
 const subject=m.subject||'(sans objet)',mid=m.messageId||null;
 if(mid){
  const d=await q('select 1 from messages mm join tickets t on t.id=mm.ticket_id where t.service_id=$1 and mm.message_id=$2',[svc.id,mid]);
  if(d.rowCount)return {duplicate:true};
 }
 await q('update services set first_inbound_at=coalesce(first_inbound_at,now()) where id=$1',[svc.id]);

 if(/forwarding confirmation|confirmation de transfert|forwarding-noreply@google\.com/i.test(subject+' '+from)){
  await q('insert into setup_messages(service_id,from_email,subject,body_text) values($1,$2,$3,$4)',[svc.id,from,subject,(m.text||'').slice(0,3000)]);
  return {setup:true};
 }

 const dom=String(process.env.INBOUND_DOMAIN||'').toLowerCase();
 let why=dom&&from.endsWith('@'+dom)?'Message de la plateforme (anti-boucle)':ignoreReason(m,svc.support_email);
 if(!why){
  const burst=BURST();
  const r=await q("select count(*)::int n from messages mm join tickets t on t.id=mm.ticket_id where t.service_id=$1 and t.customer_email=$2 and mm.direction='in' and mm.created_at>now()-interval '10 minutes'",[svc.id,from]);
  if(r.rows[0].n>=burst)why=`Plus de ${burst} messages en 10 minutes`;
 }
 if(why){
  await q('insert into ignored_mail(service_id,from_email,subject,reason) values($1,$2,$3,$4)',[svc.id,from,subject,why]);
  return {ignored:why};
 }

 const text=(m.text||'').slice(0,50000),refs=[].concat(m.references||[],m.inReplyTo||[]),tag=subject.match(/\[#(\d+)\]/);
 const c0=classify(subject+'\n'+text,SPAM.test(text));
 const sensitive=SENSITIVE.test(text)&&!c0.spam;
 const lang=langOf(text);

 const {t,created}=await tx(async c=>{
  let t=null;
  if(tag)t=(await c.query('select * from tickets where service_id=$1 and number=$2',[svc.id,+tag[1]])).rows[0];
  if(!t&&refs.length)t=(await c.query('select t.* from tickets t join messages mm on mm.ticket_id=t.id where t.service_id=$1 and mm.message_id=any($2) limit 1',[svc.id,refs])).rows[0];
  if(t){
   // Un message du client rouvre le ticket : il sort des archives (resolved_at remis à zéro).
   await c.query("update tickets set updated_at=now(),resolved_at=null,status=case when status in ('Résolu','Envoyé') then 'Nouveau' else status end where id=$1",[t.id]);
   await c.query("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",
    [svc.id,t.id,t.status==='Résolu'?'Réponse du client : ticket rouvert automatiquement':'Réponse du client rattachée au ticket']);
   const mi=(await c.query("insert into messages(ticket_id,direction,message_id,in_reply_to,refs,body_text,author_name) values($1,'in',$2,$3,$4,$5,$6) returning id",
    [t.id,mid,m.inReplyTo||null,refs.join(' '),text,a.name||from])).rows[0];
   await keepAttachments(c,svc.id,t.id,mi.id,m.attachments);
   return {t,created:false};
  }
  const n=(await c.query('select coalesce(max(number),0)+1 n from tickets where service_id=$1',[svc.id])).rows[0].n;
  const nt=(await c.query(
   `insert into tickets(service_id,number,subject,customer_email,customer_name,category,tabs,spam,procedure,confidence,lang,sensitive,checks)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning *`,
   [svc.id,n,subject.replace(/^((re|tr|fwd?)\s*:\s*)+/i,''),from,a.name||from,c0.cat,c0.tabs,!!c0.spam,c0.proc,c0.conf,lang,sensitive,
    JSON.stringify(c0.spam?[]:[{label:'Achat dans LearnyBox',done:false},{label:'Accès ouvert',done:false}])])).rows[0];
  await c.query("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système','Ticket reçu')",[svc.id,nt.id]);
  await c.query("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",
   [svc.id,nt.id,c0.spam?'Détecté comme démarchage':`Classé : ${c0.cat}`]);
  const mi=(await c.query("insert into messages(ticket_id,direction,message_id,in_reply_to,refs,body_text,author_name) values($1,'in',$2,$3,$4,$5,$6) returning id",
   [nt.id,mid,m.inReplyTo||null,refs.join(' '),text,a.name||from])).rows[0];
  await keepAttachments(c,svc.id,nt.id,mi.id,m.attachments);
  return {t:nt,created:true};
 });

 if(created&&sensitive){
  await notify(svc,'sensitive',{subject:`Ticket sensible reçu #${t.number}`,lines:[
   `Un ticket sensible (${c0.cat}) a été reçu : #${t.number}.`,
   'Le contenu n’est pas inclus dans ce message. Relisez-le depuis la plateforme avant toute réponse.']});
 }

 // Notification « nouveau ticket » (facultative, désactivée par défaut, au propriétaire seulement).
 // Les tickets sensibles ont leur propre notification ; le démarchage n’en déclenche aucune.
 if(created&&!sensitive&&!c0.spam){
  try{
   await notify(svc,'created',{scope:'owner',subject:`Nouveau ticket #${t.number}`,lines:[
    `Un nouveau ticket (${c0.cat}) a été reçu : #${t.number}.`,
    'Le contenu n’est pas inclus dans ce message.']});
  }catch(e){console.error('notify created',e.message)}
 }

 // Brouillon initial : nouveau ticket, hors démarchage et remboursement (traitement manuel).
 // La macro utilisée est celle de l’espace (texte modifié par le propriétaire). Si le propriétaire
 // l’a désactivée ou supprimée, elle n’est pas utilisée. Avec une clé IA, Claude rédige à partir du message et de la macro.
 const aiKey=svc.ai_key_enc?dec(svc.ai_key_enc)?.key:null;
 let macroRow=null;
 if(c0.macro){
  macroRow=(await q('select id,body,active from macros where service_id=$1 and kind=$2 order by id limit 1',[svc.id,c0.macro])).rows[0]||null;
  if(macroRow&&!macroRow.active)macroRow=null;
 }
 const macroBody=macroRow?macroRow.body:null;
 if(created&&!c0.spam&&!c0.manual&&(macroBody||aiKey)){
  const greet=t.customer_name||'';
  const base=macroBody?macroBody.split('{p}').join(greet):null;
  const ai=await draftWithAI({key:aiKey,message:text,customerName:greet,category:c0.cat,macro:macroBody,sensitive,lang});
  const draft=ai||base;
  if(draft){
   await q("update tickets set macro_id=$1,draft=$2,draft_base=$2,draft_html=null,status='Brouillon prêt' where id=$3",[macroRow?.id||null,draft,t.id]);
   await q("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",
    [svc.id,t.id,ai?'Brouillon rédigé par l’IA':`Brouillon créé depuis la macro « ${c0.macro} »`]);
  }
 }
 return {ticket:t.number,category:c0.cat,created};
}
