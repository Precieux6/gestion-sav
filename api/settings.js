import {q,tx} from '../lib/db.js';
import {need} from '../lib/auth.js';
import {enc,dec} from '../lib/crypto.js';
import {sendPlain,teamAddress} from '../lib/mail.js';

const LABEL_MAX=20;
const NOTIFY_KEYS=['urgent','sensitive','late','absent'];
const clip=(s,n)=>String(s??'').trim().slice(0,n);
const ACCESS=['Désactivée','Proposer à l’agent','Automatique'];
const LB=['Lien direct','Lecture seule','Lecture et actions'];

export default async function h(req,res){
 const u=need(req,res,'owner');if(!u)return;
 try{
  const sv=(await q('select * from services where id=$1',[u.sid])).rows[0],b=req.body||{};
  if(!sv||sv.status!=='active')return res.status(403).json({error:'Espace suspendu.'});

  if(req.method==='GET'){
   const n=(await q('select count(*)::int n from tickets where service_id=$1',[sv.id])).rows[0].n;
   const s24=(await q("select count(*)::int n from messages mm join tickets t on t.id=mm.ticket_id where t.service_id=$1 and mm.direction='out' and mm.created_at>now()-interval '24 hours'",[sv.id])).rows[0].n;
   const sm=(await q('select from_email,subject,body_text,created_at from setup_messages where service_id=$1 order by created_at desc limit 5',[sv.id])).rows;
   return res.json({
    name:sv.name,address:teamAddress(sv),support_email:sv.support_email,
    reachable:!!sv.first_inbound_at,tickets:n,custom_smtp:!!sv.smtp_enc,
    daily_limit:sv.daily_limit,sent_24h:s24,setup_messages:sm,
    labels:sv.labels,alert_hours:sv.alert_hours,reassign_hours:sv.reassign_hours,
    notify:sv.notify,access_mode:sv.access_mode,lb_mode:sv.lb_mode,
    lb_configured:!!process.env.LEARNYBOX_API_KEY,
    csat_enabled:sv.csat_enabled,retention_months:sv.retention_months,
    options:{access:ACCESS,lb:LB,alert:[2,4,8],reassign:[0,4,8,24]}
   });
  }

  if(req.method!=='POST')return res.status(405).end();
  const act=String(req.query.action||'');

  if(act==='test-send'){
   await sendPlain(sv,u.email,'Test d’envoi SAV','Si vous lisez ce message, l’envoi des réponses fonctionne.');
   return res.json({ok:'Message de test envoyé à '+u.email+'.'});
  }

  // Adresse de support, nom du service, SMTP personnel.
  if(act==='' && (b.support_email!==undefined||b.smtp!==undefined||b.clearSmtp||b.name!==undefined)){
   const own=b.smtp&&b.smtp.host
    ?enc({host:b.smtp.host,port:b.smtp.port||undefined,user:b.smtp.user,pass:b.smtp.pass||(dec(sv.smtp_enc)||{}).pass})
    :(b.clearSmtp?null:sv.smtp_enc);
   await q('update services set name=coalesce($2,name),support_email=coalesce($3,support_email),smtp_enc=$4 where id=$1',
    [sv.id,b.name?clip(b.name,120):null,b.support_email!==undefined?String(b.support_email).trim().toLowerCase():null,own]);
   return res.json({ok:true});
  }

  // Étiquettes globales.
  if(act==='labels-add'){
   const l=clip(b.label,LABEL_MAX);
   if(!l)return res.status(400).json({error:'Étiquette vide.'});
   await q('update services set labels=array_append(labels,$2) where id=$1 and not ($2 = any(labels))',[sv.id,l]);
   return res.json({ok:true});
  }
  if(act==='labels-remove'){
   const l=clip(b.label,LABEL_MAX);
   await tx(async c=>{
    await c.query('update services set labels=array_remove(labels,$2) where id=$1',[sv.id,l]);
    await c.query('update tickets set labels=array_remove(labels,$2) where service_id=$1',[sv.id,l]);
   });
   return res.json({ok:true});
  }

  // Délais, notifications, modes.
  if(act==='alerts'){
   const alert=Number(b.alert_hours),reassign=Number(b.reassign_hours);
   if(![2,4,8].includes(alert)||![0,4,8,24].includes(reassign))return res.status(400).json({error:'Valeur non autorisée.'});
   await q('update services set alert_hours=$2,reassign_hours=$3 where id=$1',[sv.id,alert,reassign]);
   return res.json({ok:true});
  }
  if(act==='notify'){
   const n={};
   for(const k of NOTIFY_KEYS)n[k]=!!(b.notify||{})[k];
   n.channel='E-mail';
   await q('update services set notify=$2 where id=$1',[sv.id,JSON.stringify(n)]);
   return res.json({ok:true});
  }
  if(act==='access'){
   if(!ACCESS.includes(b.mode))return res.status(400).json({error:'Mode non autorisé.'});
   await q('update services set access_mode=$2 where id=$1',[sv.id,b.mode]);
   return res.json({ok:true});
  }
  if(act==='lb-mode'){
   if(!LB.includes(b.mode))return res.status(400).json({error:'Niveau non autorisé.'});
   await q('update services set lb_mode=$2 where id=$1',[sv.id,b.mode]);
   return res.json({ok:true});
  }

  return res.status(400).json({error:'Action inconnue.'});
 }catch(e){console.error(e);res.status(400).json({error:e.message||'Erreur'})}
}
