// Libellés des accusés de lecture, dans le fuseau de l’espace.
// États, du plus faible au plus fort : sent (envoyé), delivered (distribué), seen (vu), bounced (rebond).
// Règle de temps pour « vu » : moins d’une minute, « à l’instant » ; moins d’une heure, « il y a N min » ;
// même jour, « à HH h MM » ; jours précédents, date ET heure exactes, quelle que soit l’ancienneté.
import {TZ} from './metrics.js';

const hm=(date,tz)=>new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:tz}).format(date).replace(':',' h ');
const dayKey=(date,tz)=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
// Date et heure complètes : « 26/12 à 09 h 10 ». Utilisé pour tout ce qui n’est pas le jour même.
const dateHm=(date,tz)=>new Intl.DateTimeFormat('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:tz})
 .format(date).replace(',', ' à ').replace(':',' h ');

// Libellé « vu » selon l’ancienneté de l’ouverture.
function seenText(at,now,tz){
 const diffMin=Math.floor((now-at)/60000);
 if(diffMin<1)return 'Vu à l’instant';
 if(diffMin<60)return `Vu il y a ${diffMin} min`;
 if(dayKey(at,tz)===dayKey(now,tz))return `Vu à ${hm(at,tz)}`;
 return `Vu le ${dateHm(at,tz)}`;
}

// Libellé d’un accusé pour une réponse envoyée.
// r : { sent_at, delivered_at, opened_at, bounced_at } tels que lus dans read_receipts. Peut être null.
// Priorité : rebond (état d’erreur), puis vu, puis distribué, puis envoyé.
export function readLabel(r,now=new Date(),tz=TZ()){
 const sentAt=r?.sent_at?new Date(r.sent_at):null;
 if(r?.bounced_at&&!r?.opened_at)return {state:'bounced',text:'Non distribué'};
 if(r?.opened_at)return {state:'seen',text:seenText(new Date(r.opened_at),now,tz)};
 if(r?.delivered_at)return {state:'delivered',text:'Distribué'};
 if(sentAt||r)return {state:'sent',text:'Envoyé'};
 return {state:'sent',text:'Envoyé'};
}

// Libellé d’une note interne : première consultation par un membre de l’équipe (pas de pixel).
// Format : « Vue par Karelle à 14 h 32 » ; au-delà du jour même, date et heure exactes.
// Sans consultation, la note n’affiche aucun accusé.
export function noteLabel(viewedBy,viewedAt,now=new Date(),tz=TZ()){
 if(!viewedAt)return {state:'none',text:''};
 const at=new Date(viewedAt);
 const who=viewedBy?` par ${viewedBy}`:'';
 return {state:'seen',text:seenText(at,now,tz).replace(/^Vu/,'Vue')+who};
}
