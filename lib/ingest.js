import {simpleParser} from 'mailparser';
import {q,tx} from './db.js';
import {ignoreReason} from './antiloop.js';
import {draftWithAI} from './ai.js';
import {dec} from './crypto.js';
import {notify,excerptOf} from './notify.js';
import {senderVerified} from './mail-auth.js';
import {storageEnabled,newKey,putBytes} from './storage.js';
import {textToHtml,incomingQuoteHtml} from './rich.js';
import {deviceOf} from './device.js';
import {teamAddress} from './mail.js';
import {findMacro,macroReference} from './macro-match.js';
import {fillVariables} from './variables.js';
import {splitQuote,quoteHtml,htmlToPlain} from './quote-text.js';

// Classement déterministe : l’IA ne sert qu’à rédiger un brouillon, et jamais sur un ticket sensible.
// Les règles lisent l’objet et le début du message, pas tout le courriel, pour limiter les faux positifs.
const RULES=[
 {cat:'Facture',tabs:['ordinaire'],proc:'Procédure 4',
  re:/\bfactures?\b|\binvoice\b|\bre[cç]us? de (paiement|commande)\b/i,macro:'Facture'},
 {cat:'Remboursement',tabs:['ordinaire'],proc:'Procédure 8',
  re:/\brembours|\brefund|\blitige\b|chargeback/i,macro:'Remboursement dans les 14 jours',manual:true},
 {cat:'Accès aux formations',tabs:['ordinaire','acces'],proc:'Procédure 2',
  re:/\bacc[eè]s\b.{0,40}\bformation|\bformation.{0,40}\bacc[eè]s\b|mot de passe|\bmdp\b|code d.acc[eè]s|identifiants?\b|impossible de me connecter|je n.arrive pas [àa] me connecter|code non re[cç]u|je n.ai (jamais )?re[cç]u (mes )?(codes|acc[eè]s)/i,
  macro:'Accès : codes non reçus ou mot de passe perdu'},
 {cat:'Replay de webinaire',tabs:['ordinaire','webinaire'],proc:'Procédure 11',
  re:/\breplay\b|\bwebinaires?\b|\bwebinars?\b/i,macro:'Replay d’un webinaire'},
 {cat:'Désinscription',tabs:['ordinaire'],proc:'Procédure 6',
  re:/d[ée]sinscri|d[ée]sabonn|unsubscribe|retirer (mon adresse|de la liste|votre adresse)|ne plus (recevoir|être (contacté|sollicit))/i,
  macro:'Désinscription des e-mails',scope:'subject'},
 {cat:'Question avant achat',tabs:['ordinaire'],proc:'Procédure 5',
  re:/\bprix\b|\btarifs?\b|\bprogramme\b|avant d.acheter|combien co[uû]te/i,macro:'Question avant achat'},
 {cat:'Promotion',tabs:['ordinaire'],proc:'Procédure 9',
  re:/\bcode promo\b|\bpromotions?\b|\br[ée]duction\b/i,macro:'Promotion terminée'}
];

// Démarchage : mots typiques des courriels commerciaux non sollicités (objet et début du message).
const SPAM=/(boost your|seo audit|free audit|guaranteed ranking|crypto|casino|loan offer|dear owner|we can boost|rank (your|higher))/i;
// Détresse : ticket sensible. Jamais de brouillon automatique, réponse rédigée par un agent.
const SENSITIVE=/(suicid|je ne veux plus vivre|deuil|décès|violence|menace|harcèle|urgence médicale|dépression)/i;

// Expéditeurs automatiques : plateformes et services de notification. Classés à part, sans brouillon.
const AUTO_LOCAL=/^(login|security|accounts?|alerts?|digest|notifications?|notification|no-?reply|do-?not-?reply|noreply|mailer|newsletter|news|updates?|team)$/i;
const AUTO_DOMAIN=/(^|\.)(vercel\.com|linkedin\.com|google\.com|facebookmail\.com|facebook\.com|github\.com|notion\.so|apple\.com|instagram\.com|tiktok\.com|youtube\.com|x\.com)$/i;

// Pièces jointes entrantes : mêmes limites que pour les envois. Types exécutables refusés.
const MAX_ATT=8;
const MAX_FILE=3*1024*1024;
const BLOCKED=/\.(exe|bat|cmd|scr|js|vbs|msi|com|ps1|sh|jar|dll|reg|lnk)$/i;

const clip=(s,n)=>String(s??'').trim().slice(0,n);
const BURST=()=>+process.env.INBOUND_BURST_LIMIT||10;

function classify({subject,text,from}){
 const head=`${subject}\n${text.slice(0,400)}`;
 if(SPAM.test(subject)||SPAM.test(text.slice(0,4000)))
  return {cat:'Démarchage commercial',tabs:['spam'],proc:'Aucune',conf:'Haute',spam:true,automated:false,manual:false,macro:null};
 const [local='',dom=''] = from.split('@');
 if(AUTO_LOCAL.test(local)||AUTO_DOMAIN.test(dom))
  return {cat:'Notification automatique',tabs:['ordinaire'],proc:'Aucune',conf:'Haute',spam:false,automated:true,manual:false,macro:null};
 for(const r of RULES){
  const target=r.scope==='subject'?subject:head;
  if(r.re.test(target))
   return {cat:r.cat,tabs:r.tabs,proc:r.proc,conf:'Moyenne',spam:false,automated:false,manual:!!r.manual,macro:r.macro};
 }
 return {cat:'Non classée',tabs:['ordinaire'],proc:'Non déterminée',conf:'—',spam:false,automated:false,manual:false,macro:null};
}

const langOf=t=>/\b(the|and|you|your|please)\b/i.test(t)&&!/\b(le|la|les|vous|est)\b/i.test(t)?'Anglais':'Français';

// Stockage d’une pièce jointe reçue : sur R2 si configuré, avec repli sur la base si R2 échoue.
async function storeIncoming(sid,a){
 const mime=clip(a.contentType||'application/octet-stream',100);
 if(storageEnabled()){
  try{
   const key=newKey(sid);
   await putBytes(key,a.content,mime);
   return {data:null,stored_in:'r2',storage_key:key};
  }catch(e){console.error('r2 entrant, repli sur la base :',e.message)}
 }
 return {data:a.content,stored_in:'db',storage_key:null};
}

// Enregistre les pièces jointes d’un message reçu. Retourne le nombre enregistré et le nombre ignoré.
async function saveAttachments(c,sid,tid,mid,list){
 let saved=0,skipped=Math.max(0,list.length-MAX_ATT);
 for(const a of list.slice(0,MAX_ATT)){
  const name=clip(a.filename||'piece-jointe',150);
  const content=a.content;
  if(!content||!content.length||content.length>MAX_FILE||BLOCKED.test(name)){skipped++;continue}
  const s=await storeIncoming(sid,{...a,content});
  await c.query(
   "insert into attachments(service_id,ticket_id,message_id,kind,filename,mime,size,data,stored_in,storage_key) values($1,$2,$3,'in',$4,$5,$6,$7,$8,$9)",
   [sid,tid,mid,name,clip(a.contentType||'application/octet-stream',100),content.length,s.data,s.stored_in,s.storage_key]);
  saved++;
 }
 return {saved,skipped};
}

// Détails affichés sous le nom du client : expéditeur, destinataires d’origine, adresse de transmission, appareil.
function messageMeta(m,svc,from){
 const meta={
  from:clip(m.from?.text||from,300),
  to:clip(m.to?.text||'',300),
  cc:clip(m.cc?.text||'',300),
  forwarded_to:clip(teamAddress(svc),200),
  device:deviceOf(m.headers)
 };
 if(m.html){
  const quote=incomingQuoteHtml(m.html);
  if(quote)meta.quote_html=quote;
 }
 return meta;
}

// Clé du verrou consultatif : propre à l’espace et au message. Deux traitements de la même clé s’attendent.
const lockKey=(sid,mid)=>`mail:${sid}:${mid}`;

// Doublon déjà enregistré pour cet espace (message entrant ou sortant portant le même identifiant).
// clientOrNull : client de transaction si l’appel est fait dans tx(), sinon null (on utilise alors la connexion du pool).
async function alreadyStored(clientOrNull,sid,mid){
 const run=clientOrNull?(s,p)=>clientOrNull.query(s,p):q;
 return (await run('select 1 from messages mm join tickets t on t.id=mm.ticket_id where t.service_id=$1 and mm.message_id=$2 limit 1',[sid,mid])).rowCount>0;
}

export async function ingest(svc,raw){
 const m=await simpleParser(raw),a=m.from?.value?.[0]||{},from=(a.address||'').toLowerCase();
 const subject=m.subject||'(sans objet)',mid=m.messageId||null;
 // La partie HTML conserve les paragraphes ; la partie texte brut peut les avoir perdus.
 const text=(m.html?htmlToPlain(m.html):(m.text||'')).slice(0,50000);

 // Contrôle rapide hors transaction : un doublon évident s’arrête ici, sans travail supplémentaire.
 // Le contrôle décisif est refait sous verrou, plus bas.
 if(mid&&await alreadyStored(null,svc.id,mid))return {duplicate:true};
 await q('update services set first_inbound_at=coalesce(first_inbound_at,now()) where id=$1',[svc.id]);

 // Messages de configuration (confirmation de transfert Gmail) : affichés dans les réglages, pas de ticket.
 if(/forwarding confirmation|confirmation de transfert|forwarding-noreply@google\.com/i.test(subject+' '+from)){
  await q('insert into setup_messages(service_id,from_email,subject,body_text) values($1,$2,$3,$4)',[svc.id,from,subject,text.slice(0,3000)]);
  return {setup:true};
 }

 // Anti-boucle : réponses automatiques, listes, adresses système, messages de la plateforme, rafales.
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

 const refs=[].concat(m.references||[],m.inReplyTo||[]),tag=subject.match(/\[#(\d+)\]/);
 const c0=classify({subject,text,from});
 const sensitive=SENSITIVE.test(text)&&!c0.spam&&!c0.automated;
 // Un ticket sensible n’apparaît que dans son onglet, et n’a jamais de brouillon automatique.
 const tabs=sensitive?['sensible',...c0.tabs.filter(x=>x!=='ordinaire')]:c0.tabs;
 const lang=langOf(text);
 const noDraft=c0.spam||c0.automated||c0.manual||sensitive;
 const files=(c0.spam||c0.automated)?[]:(m.attachments||[]);

 // Message du client sans la citation du message précédent. La citation est gardée à part, dans les détails du message.
 const parts=splitQuote(text);
 const body=parts.main;
 const meta=messageMeta(m,svc,from);
 if(!meta.quote_html&&parts.quote)meta.quote_html=quoteHtml(parts.quote.slice(0,20000)).slice(0,200000);

 // Authentification DKIM/DMARC, calculée une fois. Sans résultat fiable, l’expéditeur est considéré non vérifié.
 const verified=(c0.spam||c0.automated)?true:await senderVerified(raw,from);

 const result=await tx(async c=>{
  // Verrou transactionnel sur ce message : une seconde livraison simultanée attend ici, puis voit le premier enregistrement.
  if(mid)await c.query('select pg_advisory_xact_lock(hashtext($1))',[lockKey(svc.id,mid)]);
  if(mid&&await alreadyStored(c,svc.id,mid))return {duplicate:true};

  const ev=(tid,label)=>c.query("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",[svc.id,tid,label]);
  let t=null,mismatch=false,dup=null;

  // Rattachement à un ticket existant : seulement si l’expéditeur est le client de ce ticket.
  // Sinon, un courriel pourrait ajouter des messages au dossier d’un autre client, simplement en devinant un numéro.
  if(tag){
   const cand=(await c.query('select * from tickets where service_id=$1 and number=$2',[svc.id,+tag[1]])).rows[0];
   if(cand&&String(cand.customer_email).toLowerCase()===from)t=cand;
   else if(cand)mismatch=true;
  }
  if(!t&&refs.length){
   t=(await c.query(
    'select t.* from tickets t join messages mm on mm.ticket_id=t.id where t.service_id=$1 and t.customer_email=$2 and mm.message_id=any($3) limit 1',
    [svc.id,from,refs])).rows[0]||null;
  }

  let isNew=false;
  if(t){
   // Nouveau message sur un ticket existant : il revient dans Tickets s’il était résolu.
   await c.query("update tickets set updated_at=now(),status=case when status in ('Résolu','Envoyé') then 'Nouveau' else status end,resolved_at=case when status='Résolu' then null else resolved_at end where id=$1",[t.id]);
   await ev(t.id,t.status==='Résolu'?'Réponse du client : ticket rouvert automatiquement':'Réponse du client rattachée au ticket');
  }else{
   isNew=true;
   const n=(await c.query('select coalesce(max(number),0)+1 n from tickets where service_id=$1',[svc.id])).rows[0].n;
   const checks=[];
   t=(await c.query(
    `insert into tickets(service_id,number,subject,customer_email,customer_name,category,tabs,spam,procedure,confidence,lang,sensitive,checks)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning *`,
    [svc.id,n,clip(subject.replace(/^((re|tr|fwd?)\s*:\s*)+/i,''),200),from,clip(a.name||from,120),c0.cat,tabs,!!c0.spam,c0.proc,c0.conf,lang,sensitive,JSON.stringify(checks)])).rows[0];
   await ev(t.id,'Ticket reçu');
   await ev(t.id,c0.spam?'Détecté comme démarchage':`Classé : ${c0.cat}`);
   if(!verified&&!c0.spam&&!c0.automated)await ev(t.id,'Expéditeur non authentifié (DKIM/DMARC) : vérification requise avant envoi');
   if(mismatch)await ev(t.id,'Numéro de ticket cité par un autre expéditeur : nouveau ticket ouvert');
   if(sensitive)await ev(t.id,'Ticket sensible : rédaction manuelle, aucun brouillon automatique');

   // Doublon à la réception : le client a déjà un ticket ouvert. Signalé dès l’arrivée (journal, e-mail, fiche).
   if(!c0.spam&&!c0.automated){
    dup=(await c.query(
     "select id,number,created_at from tickets where service_id=$1 and customer_email=$2 and id<>$3 and status<>'Résolu' and spam=false order by created_at limit 1",
     [svc.id,from,t.id])).rows[0]||null;
    if(dup)await ev(t.id,`Client déjà ouvert : ticket #${dup.number}`);
   }
  }

  const row=(await c.query(
   "insert into messages(ticket_id,direction,message_id,in_reply_to,refs,body_text,author_name,meta) values($1,'in',$2,$3,$4,$5,$6,$7) returning id",
   [t.id,mid,m.inReplyTo||null,refs.join(' '),body,clip(a.name||from,120),JSON.stringify(meta)])).rows[0];

  const att=files.length?await saveAttachments(c,svc.id,t.id,row.id,files):{saved:0,skipped:0};
  if(att.saved)await ev(t.id,`${att.saved} pièce(s) jointe(s) reçue(s)`);
  if(att.skipped)await ev(t.id,`${att.skipped} pièce(s) jointe(s) ignorée(s) : trop volumineuse(s) ou type refusé`);
  return {t,created:isNew,att,dup};
 });

 // Livraison déjà traitée par un autre passage : rien à faire, ni ticket, ni notification, ni brouillon.
 if(result.duplicate)return {duplicate:true};
 const {t,created,att,dup}=result;

 // Notifications : pas pour les démarchages ni les notifications automatiques.
 // E-mail : le début du message est inclus, sauf pour un ticket sensible. Push : aucun contenu.
 if(created&&!c0.spam&&!c0.automated)await notify(svc,'created',{subject:`Nouveau ticket #${t.number}`,
  excerpt:sensitive?'':excerptOf(body),
  lines:[
   `Catégorie : ${c0.cat}.`,
   ...(dup?[`Ce client a déjà un ticket ouvert : #${dup.number}.`]:[]),
   'Ouvrez la plateforme pour le traiter.']});

 if(created&&sensitive){
  await notify(svc,'sensitive',{subject:`Ticket sensible reçu #${t.number}`,lines:[
   `Un ticket sensible (${c0.cat}) a été reçu : #${t.number}.`,
   'Le contenu n’est pas inclus dans ce message. Il est à traiter par un membre de l’équipe, sans brouillon automatique.']});
 }

 // Brouillon initial. Ordre de priorité :
 // 1. la macro de la catégorie (règle de classement), si elle existe dans l’espace ;
 // 2. la macro qui correspond au message (noms, raccourcis, fiches de connaissances) ;
 // 3. seulement si rien ne correspond : l’IA, avec l’ensemble des macros approuvées comme référence.
 // Dans tous les cas, le brouillon reste à relire par l’agent avant envoi.
 const aiKey=svc.ai_key_enc?dec(svc.ai_key_enc)?.key:null;
 if(created&&!noDraft){
  const greet=t.customer_name||'';
  let hit=null,how='';
  if(c0.macro){
   const r=(await q('select id,name,body from macros where service_id=$1 and kind=$2 and active=true limit 1',[svc.id,c0.macro])).rows[0];
   if(r){hit=r;how='règle de classement'}
  }
  if(!hit){
   const r=await findMacro(svc.id,subject,body);
   if(r){hit=r;how='correspondance avec le message'}
  }
  if(hit){
   const draft=fillVariables(hit.body,t,{who:greet});
   await q("update tickets set macro_id=$2,draft=$3,draft_base=$3,draft_html=$4,status='Brouillon prêt' where id=$1",
    [t.id,Number(hit.id),draft,textToHtml(draft)]);
   await q("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",
    [svc.id,t.id,`Brouillon créé depuis la macro « ${hit.name} » (${how})`]);
  }else if(aiKey&&body){
   const ai=await draftWithAI({key:aiKey,sid:svc.id,macroKind:null,message:body,customerName:greet,
    category:c0.cat,macro:await macroReference(svc.id),sensitive:false,lang});
   if(ai){
    await q("update tickets set macro_id=null,draft=$2,draft_base=$2,draft_html=$3,status='Brouillon prêt' where id=$1",
     [t.id,fillVariables(ai.text,t,{who:greet}),fillVariables(ai.html,t,{who:greet})]);
    await q("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",
     [svc.id,t.id,'Brouillon rédigé par l’IA (aucune macro ne correspond)']);
   }
  }
 }
 return {ticket:t.number,category:c0.cat,created,attachments:att,sender_verified:verified,duplicate_of:dup?dup.number:null};
}
