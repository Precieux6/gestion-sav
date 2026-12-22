// Rédaction de brouillons avec Claude (Anthropic). La clé est celle de l’espace (propriétaire).
// Les tickets sensibles ne sont jamais transmis : ils sont traités à la main par un agent.
// Les documents de référence de l’espace (macros) sont fournis comme source. Sans clé, aucun appel : le brouillon reste celui de la macro.
import {q} from './db.js';
import {cleanDraftHtml,htmlToText,textToHtml} from './rich.js';

const URL='https://api.anthropic.com/v1/messages';
const model=()=>process.env.ANTHROPIC_MODEL||'claude-haiku-5-5';
// Plafond du texte de référence transmis à chaque brouillon, pour maîtriser le coût.
const REF_MAX=40000;
// Délai maximal d’un appel : la réception d’un courriel ne doit jamais dépendre de l’IA.
const TIMEOUT_MS=12000;

const BASE=`Vous rédigez une réponse de service après-vente au nom d’une équipe SAV.
Règles : ton chaleureux et professionnel ; répondez uniquement à ce que le client demande ; ne promettez rien que l’équipe ne peut pas tenir ; n’inventez ni prix, ni délai, ni lien ; si une information manque, écrivez un marqueur entre crochets (par exemple [lien]) pour que l’agent le complète ; ne signez pas (la signature est ajoutée à l’envoi).
Format de sortie : uniquement du HTML. Chaque paragraphe est dans une balise <p>…</p>. La salutation (par exemple « Bonjour {prenom}, ») est un paragraphe à part. Dans un paragraphe, chaque retour à la ligne s’écrit <br>. Mettez toujours un espace entre deux mots, y compris après une virgule ou un point.
Balises autorisées : p, br, b, strong, i, em, u, ul, ol, li, a. Interdit : code, pre, span, div, style, couleurs, surlignage, police à chasse fixe. Pour attirer l’attention, utilisez seulement <b>…</b>. N’écrivez aucun texte hors des balises, aucun markdown.
Si des documents de référence sont fournis, appuyez-vous sur eux pour les informations précises (prix, délais, procédures, liens). Ne les recopiez pas mot pour mot.`;

// Texte des documents de référence de l’espace : ceux de la macro choisie d’abord, puis les autres.
export async function referenceFor(sid,kind){
 const rows=(await q(
  `select d.text_content t from macro_documents d join macros m on m.id=d.macro_id
   where m.service_id=$1 order by (m.kind=$2) desc, d.id`,[sid,kind||''])).rows;
 return rows.map(r=>r.t).join('\n\n').slice(0,REF_MAX);
}

// Transforme la sortie du modèle en brouillon : HTML nettoyé (liste blanche sobre) et sa version texte.
// Les retours à la ligne sont conservés : entre balises, ce sont des mises en page sans effet, supprimées ;
// à l’intérieur d’un paragraphe, ce sont de vrais sauts de ligne, convertis en <br>.
// Si le modèle a renvoyé du texte sans balises, il est découpé en paragraphes (ligne vide = nouveau paragraphe).
export function toDraft(raw){
 let s=String(raw??'').trim().replace(/^```(?:html)?\s*/i,'').replace(/\s*```$/,'');
 if(!/<p[\s>]/i.test(s)){
  s=textToHtml(s);
 }else{
  s=s.replace(/>\s*\n\s*</g,'><').replace(/\r\n?/g,'\n').replace(/\n/g,'<br>');
 }
 const html=cleanDraftHtml(s);
 const text=htmlToText(html);
 return text?{html,text}:null;
}

async function call(key,{system,user,max=900}){
 const r=await fetch(URL,{
  method:'POST',
  headers:{'content-type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01'},
  body:JSON.stringify({model:model(),max_tokens:max,system,messages:[{role:'user',content:user}]}),
  signal:AbortSignal.timeout(TIMEOUT_MS)
 });
 if(!r.ok)throw new Error('Anthropic '+r.status);
 const j=await r.json();
 return (j.content||[]).filter(b=>b.type==='text').map(b=>b.text).join('').trim();
}

// Renvoie {html,text} ou null en cas d’absence de clé, de ticket sensible, de délai dépassé ou d’erreur.
export async function draftWithAI({key,sid,macroKind,message,customerName,category,macro,sensitive,lang}){
 if(!key||sensitive)return null;
 let ref='';
 try{ref=sid?await referenceFor(sid,macroKind):''}catch(e){console.error('ref',e.message)}
 const system=`${BASE}\nLangue de la réponse : ${lang||'Français'}.`;
 const user=[
  `Catégorie : ${category||'non classée'}`,
  macro?`Modèle de référence (à adapter, pas à copier mot pour mot) :\n${macro}`:'',
  ref?`Documents de référence de l’équipe :\n${ref}`:'',
  `Message du client${customerName?` (${customerName})`:''} :\n${String(message).slice(0,8000)}`
 ].filter(Boolean).join('\n\n');
 try{
  const out=await call(key,{system,user,max:1200});
  return out?toDraft(out):null;
 }catch(e){console.error('ai',e.message);return null}
}

// Vérifie une clé lors de son enregistrement. Lève une erreur si elle est refusée.
export async function testKey(key){
 await call(key,{system:'Répondez uniquement par OK.',user:'Test de connexion.',max:10});
 return true;
}
