// Rédaction de brouillon avec Claude (Anthropic). Sans clé, renvoie null : le brouillon reste celui de la macro.
const MODEL=process.env.ANTHROPIC_MODEL||'claude-haiku-4-5';

const BASE=`Vous rédigez une réponse de service après-vente en français, au nom d’une équipe SAV.
Règles : ton chaleureux et professionnel ; répondez uniquement à ce que le client demande ; ne promettez rien que vous ne pouvez pas tenir ; n’inventez ni prix, ni délai, ni lien ; si une information manque, écrivez un marqueur entre crochets, par exemple [lien], pour que l’agent le complète ; ne signez pas (la signature est ajoutée à l’envoi) ; commencez par « Bonjour {prenom}, ».`;
const SENSITIVE=`Ce ticket est sensible (détresse, litige, sujet personnel). Ton très prudent et humain. Aucune promesse, aucun lien commercial, aucune information médicale ou juridique. Proposez qu’un membre de l’équipe reprenne la main.`;

export async function draftWithAI({message,customerName,category,macro,sensitive,lang}){
 const key=process.env.ANTHROPIC_API_KEY;
 if(!key)return null;
 const system=`${BASE}\n${sensitive?SENSITIVE:''}\nLangue de la réponse : ${lang||'Français'}.`;
 const user=[
  `Catégorie : ${category||'non classée'}`,
  macro?`Modèle de référence (à adapter, pas à copier mot pour mot) :\n${macro}`:'',
  `Message du client${customerName?` (${customerName})`:''} :\n${String(message).slice(0,8000)}`
 ].filter(Boolean).join('\n\n');
 try{
  const r=await fetch('https://api.anthropic.com/v1/messages',{
   method:'POST',
   headers:{'content-type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01'},
   body:JSON.stringify({model:MODEL,max_tokens:900,system,messages:[{role:'user',content:user}]})
  });
  if(!r.ok){console.error('Anthropic',r.status);return null}
  const j=await r.json();
  return (j.content||[]).filter(b=>b.type==='text').map(b=>b.text).join('').trim()||null;
 }catch(e){console.error(e);return null}
}
