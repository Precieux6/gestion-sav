import {q} from '../lib/db.js';import {need} from '../lib/auth.js';import {sendReply} from '../lib/mail.js';
const ev=(sid,tid,actor,label)=>q('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',[sid,tid,actor,label]);
const sent24=sid=>q("select count(*)::int n from messages mm join tickets t on t.id=mm.ticket_id where mm.direction='out' and mm.created_at>now()-interval '24 hours'"+(sid?' and t.service_id=$1':''),sid?[sid]:[]).then(r=>r.rows[0].n);
export default async function h(req,res){
 const u=need(req,res);if(!u)return;const id=req.query.id,b=req.body||{};
 try{
  const sv=(await q('select * from services where id=$1',[u.sid])).rows[0];
  if(!sv||sv.status!=='active')return res.status(403).json({error:'Espace suspendu.'});
  if(req.method==='GET'&&!id)return res.json((await q('select id,number,subject,customer_email,customer_name,status,sensitive,urgent,owner_id,updated_at from tickets where service_id=$1 order by updated_at desc limit 200',[u.sid])).rows);
  const t=id&&(await q('select * from tickets where id=$1 and service_id=$2',[id,u.sid])).rows[0];
  if(id&&!t)return res.status(404).json({error:'Ticket introuvable.'});
  if(req.method==='GET'){
   if(t.sensitive)await ev(u.sid,t.id,u.name,'Message complet affiché');
   const m=(await q('select direction,body_text,author_name,created_at from messages where ticket_id=$1 order by created_at',[t.id])).rows;
   const e=(await q('select actor,label,created_at from events where ticket_id=$1 order by created_at desc',[t.id])).rows;
   return res.json({ticket:t,messages:m,events:e});
  }
  if(req.method==='POST'&&t){
   const text=String(b.text||'').trim();if(!text)return res.status(400).json({error:'Écrivez un message.'});
   if(b.note){await q("insert into messages(ticket_id,direction,body_text,author_name) values($1,'note',$2,$3)",[t.id,text,u.name]);await ev(u.sid,t.id,u.name,'Note interne ajoutée');return res.json({ok:true})}
   const ph=text.match(/\[[^\]]+\]/);if(ph)return res.status(400).json({error:'Marqueur à compléter avant envoi : '+ph[0]});
   if(await sent24(sv.id)>=sv.daily_limit)return res.status(429).json({error:`Limite de ${sv.daily_limit} réponses par 24 h atteinte pour votre équipe.`});
   if(await sent24()>=(+process.env.GLOBAL_DAILY_LIMIT||280))return res.status(429).json({error:'Limite d’envoi de la plateforme atteinte pour le moment. Réessayez plus tard.'});
   const last=(await q("select message_id,refs from messages where ticket_id=$1 and direction='in' order by created_at desc limit 1",[t.id])).rows[0];
   const r=await sendReply(sv,t,last,text,u.name);
   await q("insert into messages(ticket_id,direction,message_id,body_text,author_name) values($1,'out',$2,$3,$4)",[t.id,r.messageId,text,u.name]);
   await q("update tickets set status='Envoyé',updated_at=now() where id=$1",[t.id]);
   await ev(u.sid,t.id,u.name,`Envoyé · Objet « ${r.subject} »`);
   return res.json({ok:true});
  }
  if(req.method==='PATCH'&&t){
   const sets=[],vals=[t.id];
   for(const k of ['status','urgent','sensitive'])if(k in b){vals.push(b[k]);sets.push(`${k}=$${vals.length}`)}
   if('owner_id' in b){vals.push(b.owner_id||null);sets.push(`owner_id=$${vals.length}`)}
   if(sets.length){await q(`update tickets set ${sets.join(',')},updated_at=now() where id=$1`,vals);await ev(u.sid,t.id,u.name,'Ticket modifié : '+Object.keys(b).join(', '))}
   return res.json({ok:true});
  }
  res.status(405).end();
 }catch(e){console.error(e);res.status(400).json({error:e.message||'Erreur'})}
}
