import {q} from '../lib/db.js';
import {same} from '../lib/crypto.js';
import {ingest} from '../lib/ingest.js';
import {logError} from '../lib/logger.js';

// Reçoit un courrier brut (octet-stream) du Worker Cloudflare ou de la redirection. En-têtes : x-secret et x-recipient.
export default async function h(req,res){
 if(req.method!=='POST')return res.status(405).end();
 if(!same(req.headers['x-secret'],process.env.INBOUND_SECRET)){
  logError('inbound.auth',new Error('secret invalide'));
  return res.status(401).end();
 }
 try{
  const [local,dom]=String(req.headers['x-recipient']||'').toLowerCase().split('@');
  if(!local||dom!==String(process.env.INBOUND_DOMAIN||'').toLowerCase())return res.status(404).json({error:'Destinataire inconnu'});
  const sv=(await q("select * from services where slug=$1 and status='active'",[local.split('+')[0]])).rows[0];
  if(!sv)return res.status(404).json({error:'Adresse inconnue'});
  const raw=Buffer.isBuffer(req.body)?req.body:Buffer.from(typeof req.body==='string'?req.body:'');
  if(!raw.length||raw.length>4e6)return res.status(400).json({error:'Corps vide ou trop volumineux'});
  res.json(await ingest(sv,raw));
 }catch(e){
  logError('inbound',e,{sid:req.headers['x-recipient']?'connu':undefined});
  res.status(500).json({error:'Erreur serveur'});
 }
}
