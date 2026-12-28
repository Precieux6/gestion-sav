// Webhooks Brevo : « delivered » (distribué), « hard_bounce » et « soft_bounce » (rebond).
// Appelée via /api/brevo (réécriture vercel.json vers /api/team?module=brevo).
// Authentifiée par le secret partagé BREVO_WEBHOOK_SECRET, transmis dans l'en-tête x-secret.
// Le jeton de suivi transmis par Brevo n'est comparé qu'après hachage.
import {q} from './db.js';
import {same,sha} from './crypto.js';
import {logError} from './logger.js';

export default async function h(req,res){
 if(req.method!=='POST')return res.status(405).end();
 if(!process.env.BREVO_WEBHOOK_SECRET||!same(req.headers['x-secret'],process.env.BREVO_WEBHOOK_SECRET))
  return res.status(401).end();
 try{
  const ev=req.body||{};
  const token=String(ev['message-id-token']||ev.token||'');
  const type=String(ev.event||'');
  // Événement sans jeton reconnu, ou type non suivi : accusé de réception sans action.
  if(!/^[0-9a-f]{48}$/.test(token))return res.json({ok:true,ignored:true});
  const hash=sha(token);
  if(type==='delivered'){
   await q(
    `update read_receipts r set delivered_at=coalesce(r.delivered_at,now())
     from messages m where m.track_hash=$1 and r.message_id=m.id`,[hash]);
  }else if(type==='hard_bounce'||type==='soft_bounce'){
   await q(
    `update read_receipts r set bounced_at=coalesce(r.bounced_at,now())
     from messages m where m.track_hash=$1 and r.message_id=m.id`,[hash]);
  }
  return res.json({ok:true});
 }catch(e){
  logError('brevo',e);
  return res.status(500).json({ok:false});
 }
}
