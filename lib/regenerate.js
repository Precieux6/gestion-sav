// Régénération du brouillon d’un ticket : par l’IA si une clé est enregistrée, sinon par la macro du ticket.
// Un brouillon modifié par l’agent n’est remplacé qu’avec confirmation (force).
// En cas d’échec, le brouillon existant reste intact.
import {q} from './db.js';
import {dec} from './crypto.js';
import {draftWithAI} from './ai.js';
import {fillMarkers} from './library.js';
import {fillVariables} from './variables.js';
import {textToHtml,htmlToText,norm} from './rich.js';

// Renvoie {source} en cas de succès, ou {status,error,extra} en cas d’échec.
export async function regenerateDraft(sv,me,who,t,force){
 if(t.status==='Résolu')return {status:409,error:'Ticket résolu : rouvrez-le avant de régénérer le brouillon.'};
 if(t.sensitive)return {status:400,error:'Ticket sensible : le brouillon est rédigé à la main.'};
 if((await q('select 1 from pending_sends where ticket_id=$1',[t.id])).rowCount)
  return {status:409,error:'Un envoi est déjà en attente pour ce ticket.'};

 // Un brouillon modifié par l’agent ne part pas sans confirmation.
 const edited=t.draft!=null&&norm(t.draft)!==norm(t.draft_base);
 if(edited&&!force)
  return {status:409,error:'Votre brouillon modifié sera remplacé. Continuer ?',extra:{code:'draft_modified'}};

 const lastIn=(await q("select body_text from messages where ticket_id=$1 and direction='in' order by created_at desc limit 1",[t.id])).rows[0];
 const message=lastIn?.body_text||'';
 const greet=t.greeting||t.customer_name||'';

 const macro=t.macro_id
  ?(await q('select id,name,kind,body from macros where id=$1 and service_id=$2',[t.macro_id,sv.id])).rows[0]
  :null;

 const aiKey=sv.ai_key_enc?dec(sv.ai_key_enc)?.key:null;
 let draft=null,draftHtml=null,source='';

 if(aiKey&&message){
  // La macro transmise à l’IA est déjà remplie : elle ne contient plus de variable à interpréter.
  const ai=await draftWithAI({key:aiKey,sid:sv.id,macroKind:macro?.kind||null,message,customerName:greet,
   category:t.category,macro:macro?fillVariables(macro.body,t,{who:greet}):null,sensitive:false,lang:t.lang});
  if(ai){
   draftHtml=fillVariables(ai.html,t,{who:greet});
   draft=htmlToText(draftHtml);
   source='IA';
  }
 }
 if(!draft&&macro){
  const filled=await fillMarkers(sv.id,fillVariables(macro.body,t,{who:greet}));
  draftHtml=textToHtml(filled);
  draft=htmlToText(draftHtml);
  source=`macro « ${macro.name} »`;
 }
 if(!draft)return {status:502,error:aiKey
  ?'L’IA n’a pas répondu et aucune macro n’est liée à ce ticket. Le brouillon est inchangé.'
  :'Aucune clé IA ni macro : impossible de régénérer le brouillon.'};

 // Le nouveau brouillon devient la base de comparaison des corrections.
 await q(`update tickets set draft=$2,draft_base=$2,draft_html=$3,status='Brouillon prêt',updated_at=now() where id=$1`,[t.id,draft,draftHtml]);
 await q('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',
  [sv.id,t.id,who,`Brouillon régénéré (${source})`]);
 return {source};
}
