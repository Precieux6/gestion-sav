// Libellés des accusés de lecture, dans le fuseau de l'espace.
// Règle : moins d'une minute, « à l'instant » ; moins d'une heure, « il y a N min » ;
// même jour, « à HH h MM » ; jours précédents, date et heure exactes, quelle que soit l'ancienneté.
import {TZ} from './metrics.js';

const hm=(date,tz)=>new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:tz}).format(date).replace(':',' h ');
const dayKey=(date,tz)=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
const dateHm=(date,tz)=>new Intl.DateTimeFormat('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:tz})
 .format(date).replace(',', ' à ').replace(':',' h ');

// Libellé d'un accusé de lecture pour une réponse envoyée.
export function readLabel(opened,now=new Date(),tz=TZ()){
 if(!opened)return {state:'sent',text:'Envoyé'};
 const at=new Date(opened);
 const diffMin=Math.floor((now-at)/60000);
 if(diffMin<1)return {state:'seen',text:'Vu à l’instant'};
 if(diffMin<60)return {state:'seen',text:`Vu il y a ${diffMin} min`};
 const sameDay=dayKey(at,tz)===dayKey(now,tz);
 if(sameDay)return {state:'seen',text:`Vu à ${hm(at,tz)}`};
 return {state:'seen',text:`Vu le ${dateHm(at,tz)}`};
}

// Libellé d'une note interne : première consultation par un membre de l'équipe.
export function noteLabel(viewedBy,viewedAt,now=new Date(),tz=TZ()){
 if(!viewedAt)return {state:'none',text:''};
 const base=readLabel(viewedAt,now,tz).text.replace(/^Vu/,'Vue');
 return {state:'seen',text:`${base} par ${viewedBy}`};
}
