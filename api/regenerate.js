import {q} from '../lib/db.js';
import {session} from '../lib/actor.js';
import {dec} from '../lib/crypto.js';
import {draftWithAI} from '../lib/ai.js';
import {fillMarkers,nrm} from '../lib/library.js';
import {textToHtml,htmlToText} from '../lib/rich.js';

// Régénère le brouillon d’un ticket : par l’IA si une clé est enregistrée, sinon par la macro du ticket.
// Un brouillon modifié par l’agent n’est remplacé qu’après confirmation (force: true).
// En cas d’échec, le brouillon existant reste intact.
const CLOSED=['Envoyé','Résolu'];
const fail=(res,c,error,extra)=>res.status(c).json({error,...(extra||{})});

export default async function h(req,res){
 if(req.method!=='POST')return res.status(405).end();
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 const id=Number(req.query.id);
 if(!Number.isInteger(id)||id<=0)return fail(res,400,'Ticket invalide.');
 try{
  const t=(await q('select * from tickets where id=$1 and service_id=$2',[id,sv.id])).rows[0];
  if(!t)return fail(res,404,'Ticket introuvable.');
  if(t.status==='Résolu')return fail(res,409,'Ticket résolu : rouvrez-le avant de régénérer le brouillon.');
  if(t.sensitive)return fail(res,400,'Ticket sensible : le brouillon est rédigé à la main.');
  if((await q('select 1 from pending_sends where ticket_id=$1',[t.id])).rowCount)
   return fail(res,409,'Un envoi est déjà en attente pour ce ticket.');

  // Un brouillon modifié par l’agent ne part pas sans confirmation.
  const body=req.body||{};
  const edited=t.draft!=null&&nrm(t.draft)!==nrm(t.draft_base);
  if(edited&&!body.force)
   return fail(res,409,'Votre brouillon modifié sera remplacé. Continuer ?',{code:'draft_modified'});

  const lastIn=(await q("select body_text from messages where ticket_id=$1 and direction='in' order by created_at desc limit 1",[t.id])).rows[0];
  const message=lastIn?.body_text||'';
  const greet=t.greeting||t.customer_name||'';

  const macro=t.macro_id
   ?(await q('select id,name,kind,body from macros where id=$1 and service_id=$2',[t.macro_id,sv.id])).rows[0]
   :null;

  const aiKey=sv.ai_key_enc?dec(sv.ai_key_enc)?.key:null;
  let draft=null,draftHtml=null,source='';

  if(aiKey&&message){
   const ai=await draftWithAI({key:aiKey,sid:sv.id,macroKind:macro?.kind||null,message,customerName:greet,
    category:t.category,macro:macro?.body||null,sensitive:false,lang:t.lang});
   if(ai){draft=ai.text;draftHtml=ai.html;source='IA'}
  }
  if(!draft&&macro){
   const filled=await fillMarkers(sv.id,String(macro.body).split('{p}').join(greet));
   draft=htmlToText(textToHtml(filled));
   draftHtml=textToHtml(filled);
   source=`macro « ${macro.name} »`;
  }
  if(!draft)return fail(res,502,aiKey?'L’IA n’a pas répondu et aucune macro n’est liée à ce ticket. Le brouillon est inchangé.':'Aucune clé IA ni macro : impossible de régénérer le brouillon.');

  // Le brouillon de base est le nouveau : la comparaison des corrections repart de zéro.
  await q(`update tickets set draft=$2,draft_base=$2,draft_html=$3,status='Brouillon prêt',updated_at=now() where id=$1`,[t.id,draft,draftHtml]);
  await q('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',
   [sv.id,t.id,`${me.name}${me.surname?' '+me.surname:''}`,`Brouillon régénéré (${source})`]);
  return res.json({ok:true,source});
 }catch(e){
  console.error('regenerate',e);
  res.status(500).json({error:'Erreur serveur'});
 }
}
