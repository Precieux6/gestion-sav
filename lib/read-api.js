// Pixel de lecture : image transparente d'un pixel, chargée à l'ouverture d'un courriel.
// Appelée via /api/r/<jeton> (réécriture vercel.json vers /api/team?module=read&t=<jeton>).
// Route publique : aucune session. Le jeton n'est jamais stocké en clair, seul son hachage est comparé.
// Aucune adresse de client n'est journalisée.
import {q} from './db.js';
import {sha} from './crypto.js';
import {logError} from './logger.js';

const GIF=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');

// Une ouverture dans les 10 secondes suivant l'envoi est en général un antivirus ou un aperçu de messagerie : elle n'est pas comptée.
const SCANNER_WINDOW_SEC=10;

export default async function h(req,res){
 res.setHeader('Content-Type','image/gif');
 res.setHeader('Content-Length',String(GIF.length));
 res.setHeader('Cache-Control','private, no-store, max-age=0');
 res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method!=='GET')return res.status(405).end();
 try{
  const t=String(req.query.t||'');
  if(/^[0-9a-f]{48}$/.test(t)){
   await q(
    `update read_receipts r set
      opened_at=coalesce(r.opened_at,now()),
      last_seen_at=now(),
      open_count=r.open_count+1
     from messages m
     where m.track_hash=$1 and r.message_id=m.id
       and r.sent_at<now()-make_interval(secs=>$2::int)`,
    [sha(t),SCANNER_WINDOW_SEC]);
  }
 }catch(e){
  logError('read',e);
 }
 // Le GIF est renvoyé dans tous les cas : un courriel ne doit jamais afficher une image cassée.
 return res.status(200).send(GIF);
}
