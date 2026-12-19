// Enquête de satisfaction : envoi après clôture, jeton à usage unique (haché en base), respect de la liste de suppression.
// La table des enquêtes ne contient ni adresse ni contenu de message : seulement la note et le commentaire volontaire.
import crypto from 'node:crypto';
import {q} from './db.js';
import {sendPlain} from './mail.js';
import {sha} from './crypto.js';

const DAYS=30;         // durée de validité du lien
const BATCH=5;         // enquêtes traitées par équipe et par passage du cron
export const RATING_MIN=1,RATING_MAX=5,COMMENT_MAX=500;

// Tickets éligibles : résolus après l’activation, dans les 24 dernières heures, avec au moins une réponse envoyée,
// et sans enquête déjà envoyée.
export async function dueSurveys(sv){
 return (await q(`select t.id,t.number,t.customer_name,t.customer_email from tickets t
  where t.service_id=$1 and t.status='Résolu' and t.resolved_at>$2::timestamptz
   and t.resolved_at>now()-interval '24 hours'
   and exists(select 1 from messages m where m.ticket_id=t.id and m.direction='out')
   and not exists(select 1 from surveys s where s.ticket_id=t.id)
  order by t.resolved_at limit $3`,[sv.id,sv.csat_since,BATCH])).rows;
}

// Envoie l’enquête d’un ticket. Renvoie {status}:
// 'sent' (envoyée), 'skipped' (adresse dans la liste de suppression : aucun envoi, sans journal),
// 'deferred' (limite d’envoi atteinte : nouvel essai au passage suivant), 'failed' (erreur d’envoi : nouvel essai).
export async function sendSurvey(sv,t){
 const email=String(t.customer_email||'').toLowerCase();
 if((await q('select 1 from unsubscribes where service_id=$1 and email=$2',[sv.id,email])).rowCount)
  return {status:'skipped'};

 const used=(await q(`select
   (select count(*) from messages m join tickets tt on tt.id=m.ticket_id
     where tt.service_id=$1 and m.direction='out' and m.created_at>now()-interval '24 hours')
  +(select count(*) from surveys where service_id=$1 and sent_at>now()-interval '24 hours') n`,[sv.id])).rows[0].n;
 if(Number(used)>=sv.daily_limit)return {status:'deferred'};

 // Le jeton n’est gardé qu’haché : le courriel est la seule trace du lien en clair.
 const token=crypto.randomBytes(24).toString('hex');
 const link=`${process.env.APP_URL||''}/enquete.html#${token}`;
 const hello=t.customer_name?` ${t.customer_name}`:'';
 try{
  await sendPlain(sv,email,`Votre avis sur notre échange (#${t.number})`,
   `Bonjour${hello},\n\n`+
   `Vous avez été accompagné(e) par ${sv.name}. Pourriez-vous nous donner votre avis en une minute ?\n\n`+
   `Une note de 1 à 5 et un commentaire facultatif :\n${link}\n\n`+
   `Ce lien est valable ${DAYS} jours et ne peut être utilisé qu’une fois. Merci de ne pas répondre à ce message.\n\n`+
   `— ${sv.name}\nMessage automatique.`);
 }catch(e){
  console.error('enquête',e.message);
  return {status:'failed'};
 }
 await q("insert into surveys(service_id,ticket_id,token_hash,expires_at) values($1,$2,$3,now()+($4||' days')::interval)",
  [sv.id,t.id,sha(token),String(DAYS)]);
 return {status:'sent'};
}

// Enregistre une réponse à partir du jeton. Le jeton est à usage unique : l’UPDATE n’agit qu’une fois.
// Renvoie {service_id,ticket_id} ou null si le lien est inconnu, expiré ou déjà utilisé.
export async function submitSurvey(token,rating,comment){
 const r=(await q(`update surveys set rating=$2,comment=$3,answered_at=now()
  where token_hash=$1 and answered_at is null and expires_at>now()
  returning service_id,ticket_id`,[sha(String(token)),rating,comment])).rows[0];
 return r||null;
}
