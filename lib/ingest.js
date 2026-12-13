import {simpleParser} from 'mailparser';
import {q,tx} from './db.js';
import {ignoreReason} from './antiloop.js';
// Reçoit un courrier brut (RFC822), applique l'anti-boucle, puis crée un ticket ou complète un ticket existant.
export async function ingest(svc,raw){
 const m=await simpleParser(raw),a=m.from?.value?.[0]||{},from=(a.address||'').toLowerCase();
 const subject=m.subject||'(sans objet)',mid=m.messageId||null;
 if(mid){const d=await q('select 1 from messages mm join tickets t on t.id=mm.ticket_id where t.service_id=$1 and mm.message_id=$2',[svc.id,mid]);if(d.rowCount)return {duplicate:true}}
 await q('update services set first_inbound_at=coalesce(first_inbound_at,now()) where id=$1',[svc.id]);
 // Messages de configuration (ex. confirmation de transfert Gmail) : affichés dans les réglages, pas de ticket.
 if(/forwarding confirmation|confirmation de transfert|forwarding-noreply@google\.com/i.test(subject+' '+from)){
  await q('insert into setup_messages(service_id,from_email,subject,body_text) values($1,$2,$3,$4)',[svc.id,from,subject,(m.text||'').slice(0,3000)]);return {setup:true}}
 const dom=String(process.env.INBOUND_DOMAIN||'').toLowerCase();
 let why=dom&&from.endsWith('@'+dom)?'Message de la plateforme (anti-boucle)':ignoreReason(m,svc.support_email);
 if(!why){const r=await q("select count(*)::int n from messages mm join tickets t on t.id=mm.ticket_id where t.service_id=$1 and t.customer_email=$2 and mm.direction='in' and mm.created_at>now()-interval '10 minutes'",[svc.id,from]);if(r.rows[0].n>=5)why='Plus de 5 messages en 10 minutes';}
 if(why){await q('insert into ignored_mail(service_id,from_email,subject,reason) values($1,$2,$3,$4)',[svc.id,from,subject,why]);return {ignored:why}}
 const refs=[].concat(m.references||[],m.inReplyTo||[]),tag=subject.match(/\[#(\d+)\]/),text=(m.text||'').slice(0,50000);
 return tx(async c=>{
  let t=null;
  if(tag)t=(await c.query('select * from tickets where service_id=$1 and number=$2',[svc.id,+tag[1]])).rows[0];
  if(!t&&refs.length)t=(await c.query('select t.* from tickets t join messages mm on mm.ticket_id=t.id where t.service_id=$1 and mm.message_id=any($2) limit 1',[svc.id,refs])).rows[0];
  if(t){
   await c.query("update tickets set updated_at=now(),status=case when status in ('Résolu','Envoyé') then 'Nouveau' else status end where id=$1",[t.id]);
   await c.query("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",[svc.id,t.id,t.status==='Résolu'?'Réponse du client : ticket rouvert automatiquement':'Réponse du client rattachée au ticket']);
  }else{
   const n=(await c.query('select coalesce(max(number),0)+1 n from tickets where service_id=$1',[svc.id])).rows[0].n;
   t=(await c.query('insert into tickets(service_id,number,subject,customer_email,customer_name) values($1,$2,$3,$4,$5) returning *',[svc.id,n,subject.replace(/^((re|tr|fwd?)\s*:\s*)+/i,''),from,a.name||from])).rows[0];
   await c.query("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système','Ticket reçu')",[svc.id,t.id]);
  }
  await c.query("insert into messages(ticket_id,direction,message_id,in_reply_to,refs,body_text,author_name) values($1,'in',$2,$3,$4,$5,$6)",[t.id,mid,m.inReplyTo||null,refs.join(' '),text,a.name||from]);
  return {ticket:t.number};
 });
}
