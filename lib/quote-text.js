// Traitement du texte des courriels reçus : conversion HTML → texte, séparation de la citation,
// remise en forme du corps et de la citation, et séparation du pied de message.

const MARKERS=[
 /(?:^|\n)[ \t]*Le\s[^\n]{3,200}?a\s+écrit\s*:/i,
 /(?:^|\n)[ \t]*On\s[^\n]{3,200}?wrote\s*:/i,
 /(?:^|\n)[ \t]*-{2,}\s*(?:Message d[’']origine|Message original|Message transféré|Forwarded message)/i,
 /(?:Envoy[ée]\s+avec\s[^\n]{0,80}?\s+)?\bDe\s?:\s*[^\n]{3,200}?\s+Envoy[ée]\s?:\s*[^\n]{3,80}?\s+À\s?:/i
];

// Début exact de la citation en texte brut (produite par quoteHtml). Toute autre citation est du HTML d’origine.
const TEXT_QUOTE_PREFIX='<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#555;white-space:pre-wrap';

const ENTITIES={nbsp:' ',amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const unesc=s=>String(s??'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&');

// Convertit le HTML d’un courriel en texte, en conservant les paragraphes et les lignes.
// Le texte obtenu n’est jamais réinterprété comme du HTML : il est échappé à l’affichage.
export function htmlToPlain(html){
 let s=String(html??'');
 s=s.replace(/<(script|style|head|title)[\s\S]*?<\/\1>/gi,'');
 s=s.replace(/<!--[\s\S]*?-->/g,'');
 s=s.replace(/<br\s*\/?>/gi,'\n');
 s=s.replace(/<\/p>/gi,'\n\n');
 s=s.replace(/<\/(div|h[1-6]|blockquote|table|ul|ol|tr)>/gi,'\n');
 s=s.replace(/<li[^>]*>/gi,'• ');
 s=s.replace(/<\/t[dh]>/gi,' ');
 s=s.replace(/<[^>]+>/g,'');
 s=s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi,(m,e)=>{
  if(e[0]==='#'){
   const n=e[1]==='x'||e[1]==='X'?parseInt(e.slice(2),16):parseInt(e.slice(1),10);
   return Number.isFinite(n)&&n>0&&n<=0x10FFFF?String.fromCodePoint(n):m;
  }
  return ENTITIES[e.toLowerCase()]??m;
 });
 s=s.replace(/\r\n?/g,'\n').replace(/\u00a0/g,' ');
 s=s.split('\n').map(l=>l.replace(/[ \t]+/g,' ').trim()).join('\n');
 return s.replace(/\n{3,}/g,'\n\n').trim();
}

// Renvoie {main, quote}. quote vaut null si aucune citation n’est repérée, ou si le message entier est une citation.
export function splitQuote(raw){
 const text=String(raw??'');
 let idx=-1;
 for(const re of MARKERS){
  const m=re.exec(text);
  if(m&&(idx<0||m.index<idx))idx=m.index;
 }
 if(idx<=0)return {main:text.trim(),quote:null};
 const main=text.slice(0,idx).trim();
 const quote=text.slice(idx).trim();
 if(!main)return {main:text.trim(),quote:null};
 return {main,quote};
}

// Coupe une signature collée au dernier mot : « merci d’avance.Karelle Bourhis » devient deux lignes.
// Ne touche qu’une ponctuation de fin de phrase suivie directement d’un nom propre, en fin de ligne.
export function unglue(s){
 return String(s??'').split('\n')
  .map(l=>l.replace(/([.!?…])(\p{Lu}[\p{Ll}'’-]+(?:\s+\p{Lu}[\p{Ll}'’-]+)?)\s*$/u,'$1\n\n$2'))
  .join('\n');
}

// Remise en forme du corps d’un message. Un texte qui a déjà des retours à la ligne (issu du HTML) n’est pas modifié,
// sauf pour la signature collée. Un texte aplati reçoit des coupures aux endroits habituels.
export function structureBody(text){
 const s0=String(text??'').replace(/\r\n?/g,'\n').trim();
 if(!s0)return s0;
 if(s0.includes('\n'))return unglue(s0).replace(/\n{3,}/g,'\n\n');

 let s=s0.replace(/[ \t]{2,}/g,'\n\n');
 // Formule d’appel : « Bonjour Frédéric, » sur sa propre ligne.
 s=s.replace(/^((?:Bonjour|Bonsoir|Salut|Hello|Chère?|Cher)\b[^,\n]{0,40},)\s*/i,'$1\n\n');
 // Formules de politesse : chacune commence un bloc, et le nom qui suit passe à la ligne.
 s=s.replace(/\s+(?=(?:Avec bienveillance|Très cordialement|Bien cordialement|Cordialement|Bien à vous|Bien sincèrement|Sincèrement|À bientôt)\b)/gi,'\n\n');
 s=s.replace(/((?:Avec bienveillance|Très cordialement|Bien cordialement|Cordialement|Bien à vous|Bien sincèrement|Sincèrement|À bientôt),)\s+/gi,'$1\n');
 // Pied de message (désinscription, mentions légales) : séparé du corps par un trait.
 s=s.replace(/\s+(?=(?:Si vous désirez|Si vous ne souhaitez|Si vous voulez ne plus|Pour vous désabonner|Pour se désabonner|Cliquez ici pour|Désinscription|Se désabonner|Mettre à jour vos informations)\b)/gi,'\n\n— ');
 // Prénom final : seul sur sa ligne.
 s=s.replace(/([.!?…])\s+(\p{Lu}[\p{L}'’-]{1,25})\s*$/u,'$1\n\n$2');
 return s.replace(/\n{3,}/g,'\n\n');
}

// Remise en forme d’une citation. Une citation avec des retours à la ligne est conservée telle quelle.
// Une citation aplatie : chaque en-tête (De, Envoyé, À, Cc, Objet) passe à la ligne, et le sujet répété n’apparaît qu’une fois.
export function structureQuote(text){
 const raw=String(text??'').replace(/\r\n?/g,'\n').trim();
 if(raw.includes('\n'))return raw.replace(/\n{3,}/g,'\n\n');
 let s=raw.replace(/\s+/g,' ');
 s=s.replace(/\s+(?=(?:De|Envoy[ée]|À|Cc|Objet)\s?:)/g,'\n');
 s=s.replace(/(Objet\s?:\s*)(.{4,160}?)\s+\2(\s|$)/i,'$1$2\n\n');
 return s;
}

// Citation affichée sous forme de texte échappé, avec les sauts de ligne reconstitués.
export function quoteHtml(text){
 return `${TEXT_QUOTE_PREFIX};overflow-wrap:anywhere">${esc(structureQuote(text))}</div>`;
}

// Citation enregistrée sous quote_html. Deux cas :
// - citation en texte brut (générée par quoteHtml) : on reformate le texte ;
// - citation HTML d’origine (courriel reçu) : elle est affichée telle quelle, dans son cadre isolé.
export function restructureQuoteHtml(html){
 const s=String(html??'');
 if(!s.startsWith(TEXT_QUOTE_PREFIX))return s;
 const m=/^<div[^>]*>([\s\S]*)<\/div>$/.exec(s);
 if(!m)return s;
 return quoteHtml(unesc(m[1]));
}
