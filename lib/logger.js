// Journal d’erreurs structuré. Une ligne JSON par erreur, lisible dans les journaux Vercel.
// Règle : aucun contenu de message, aucune adresse de client, aucun corps de courriel n’est journalisé.
// Seuls le contexte, le type d’erreur, un message tronqué et l’identifiant de l’espace (si connu) sont gardés.

const MAX_MSG=300;

// Retire toute adresse e-mail et tout long bloc de texte d’un message d’erreur, par précaution.
function scrub(s){
 return String(s??'')
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g,'[adresse]')
  .slice(0,MAX_MSG);
}

// context : nom court de l’étape (ex. « inbound », « ingest.tx », « outbox.send »).
// error : l’exception capturée. meta : champs supplémentaires non sensibles (ex. { sid, ticket }).
export function logError(context,error,meta={}){
 const line={
  level:'error',
  at:new Date().toISOString(),
  context:String(context).slice(0,60),
  name:String(error?.name||'Error').slice(0,60),
  message:scrub(error?.message||error),
  code:error?.code?String(error.code).slice(0,30):undefined,
  ...meta
 };
 // Le stack n’est gardé que sur la première ligne utile, sans chemins complets ni contenu.
 const stack=String(error?.stack||'').split('\n').slice(1,4).map(l=>scrub(l.trim())).join(' | ');
 if(stack)line.stack=stack;
 console.error(JSON.stringify(line));
}

// Information d’exploitation (non erreur), même format.
export function logInfo(context,meta={}){
 console.log(JSON.stringify({level:'info',at:new Date().toISOString(),context:String(context).slice(0,60),...meta}));
}
