// Doublons d’envoi : un texte identique à un message déjà envoyé (ou en attente) est refusé côté serveur.
// Comparaison exacte après une seule normalisation : espaces et retours à la ligne réduits, bords retirés.
// La casse et la ponctuation restent significatives. Le texte du client n’est jamais renvoyé par ce module.
import {q} from './db.js';

// Forme normalisée d’un texte. Doit rester identique à la requête SQL ci-dessous (regexp_replace puis btrim).
export const normMsg=s=>String(s??'').replace(/\s+/g,' ').trim();

// Date d’un envoi telle qu’elle est affichée à l’agent (fuseau du rapport hebdomadaire).
export const whenLabel=at=>new Date(at).toLocaleString('fr-FR',{
 day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',
 timeZone:process.env.REPORT_TZ||'Africa/Porto-Novo'});

// Cherche un envoi identique au texte donné. Renvoie {kind,at} ou null.
// Sur le même ticket : envois passés (sans limite de temps) et envois en attente.
// Sur les autres tickets du même client : seulement les envois des 10 dernières minutes (en attente compris).
export async function findDuplicate(sid,ticket,text){
 const n=normMsg(text);
 if(!n)return null;
 const r=(await q(`select * from (
   select 'sent' kind,m.created_at sent_at from messages m join tickets t on t.id=m.ticket_id
    where t.service_id=$1 and t.customer_email=$2 and m.direction='out'
     and btrim(regexp_replace(m.body_text,'[[:space:]]+',' ','g'))=$3
     and (t.id=$4 or m.created_at>now()-interval '10 minutes')
   union all
   select 'pending',p.created_at from pending_sends p join tickets t on t.id=p.ticket_id
    where p.service_id=$1 and t.customer_email=$2
     and btrim(regexp_replace(p.body,'[[:space:]]+',' ','g'))=$3
     and (t.id=$4 or p.created_at>now()-interval '10 minutes')
 ) x order by sent_at desc limit 1`,[sid,ticket.customer_email,n,ticket.id])).rows[0];
 return r?{kind:r.kind,at:r.sent_at}:null;
}
