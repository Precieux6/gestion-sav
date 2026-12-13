import {q} from '../lib/db.js';import {need} from '../lib/auth.js';import {enc,dec} from '../lib/crypto.js';import {sendPlain,teamAddress} from '../lib/mail.js';
export default async function h(req,res){
 const u=need(req,res,'owner');if(!u)return;
 try{
  const sv=(await q('select * from services where id=$1',[u.sid])).rows[0],b=req.body||{};
  if(!sv||sv.status!=='active')return res.status(403).json({error:'Espace suspendu.'});
  if(req.method==='GET'){
   const n=(await q('select count(*)::int n from tickets where service_id=$1',[sv.id])).rows[0].n;
   const s24=(await q("select count(*)::int n from messages mm join tickets t on t.id=mm.ticket_id where t.service_id=$1 and mm.direction='out' and mm.created_at>now()-interval '24 hours'",[sv.id])).rows[0].n;
   const sm=(await q('select from_email,subject,body_text,created_at from setup_messages where service_id=$1 order by created_at desc limit 5',[sv.id])).rows;
   return res.json({name:sv.name,address:teamAddress(sv),support_email:sv.support_email,reachable:!!sv.first_inbound_at,tickets:n,custom_smtp:!!sv.smtp_enc,daily_limit:sv.daily_limit,sent_24h:s24,setup_messages:sm});
  }
  if(req.method==='POST'&&req.query.action==='test-send'){await sendPlain(sv,u.email,'Test d’envoi SAV','Si vous lisez ce message, l’envoi des réponses fonctionne.');return res.json({ok:'Message de test envoyé à '+u.email+'.'})}
  if(req.method==='POST'){
   const own=b.smtp&&b.smtp.host?enc({host:b.smtp.host,port:b.smtp.port||undefined,user:b.smtp.user,pass:b.smtp.pass||(dec(sv.smtp_enc)||{}).pass}):(b.clearSmtp?null:sv.smtp_enc);
   await q('update services set name=coalesce($2,name),support_email=coalesce($3,support_email),smtp_enc=$4 where id=$1',[sv.id,b.name||null,b.support_email?String(b.support_email).trim().toLowerCase():null,own]);
   return res.json({ok:true});
  }
  res.status(405).end();
 }catch(e){console.error(e);res.status(400).json({error:e.message||'Erreur'})}
}
