// Traitement du texte des courriels reçus : conversion HTML → texte, séparation de la citation,
// remise en forme du corps et de la citation (salutation, formules de politesse, adresse, pied de message).

const MARKERS=[
 // Français : « Le … a écrit : »
 /(?:^|\n)[ \t]*Le\s[^\n]{3,200}?a\s+écrit\s*:/i,
 // Anglais : « On … wrote: »
 /(?:^|\n)[ \t]*On\s[^\n]{3,200}?wrote\s*:/i,
 // Séparateurs de transfert
 /(?:^|\n)[ \t]*-{2,}\s*(?:Message d[’']origine|Message original|Message transféré|Forwarded message)/i,
 // En-tête français : « De : … Envoyé : … À : »
 /(?:Envoy[ée]\s+avec\s[^\n]{0,80}?\s+)?\bDe\s?:\s*[^\n]{3,200}?\s+Envoy[ée]\s?:\s*[^\n]{3,80}?\s+À\s?:/i,
 // En-tête Outlook (mobile ou bureau, en anglais), avec ou sans la ligne « Envoyé à partir de ».
 /(?:^|\n)[ \t]*(?:Envoy[ée]\s+à\s+partir\s+de\b[^\n]*\n(?:[ \t]*\n)*)?[ \t]*From\s?:\s[^\n]{3,200}\n(?:[ \t]*\n)*[ \t]*(?:Sent|Date|To)\s?:\s/i,
 // Ligne « Envoyé à partir de » suivie de l’appareil : marqueur seul, utilisé si « From: » est absent ou sur une autre ligne.
 /(?:^|\n)[ \t]*Envoy[ée]\s+à\s+partir\s+de\s*(?:\n[ \t]*)?\n[ \t]*[^\n]{2,80}\n(?:[ \t]*\n)*[ \t]*From\s?:/i
];

// Début exact de la citation en texte brut (produite par quoteHtml). Toute autre citation est du HTML d’origine.
const TEXT_QUOTE_PREFIX='<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#555;white-space:pre-wrap';

// Formules et débuts de blocs habituels. Ils ne servent qu’à couper le texte, jamais à le modifier.
const CLOSINGS=['Avec bienveillance','Très cordialement','Bien cordialement','Cordialement','Bien à vous','Bien sincèrement','Sincèrement','À bientôt'];
const FOOTERS=['Si vous désirez','Si vous ne souhaitez','Si vous voulez ne plus','Pour vous désabonner','Pour se désabonner','Cliquez ici pour','Désinscription','Se désabonner','Mettre à jour vos informations'];
const STREET_TYPES='[Rr]ue|[Aa]venue|av|[Bb]oulevard|bd|[Pp]lace|[Aa]llée|[Cc]hemin|[Ii]mpasse|[Rr]oute|[Qq]uai|[Cc]ours|[Ss]quare|[Pp]assage';

const GREET_RE=/^((?:Bonjour|Bonsoir|Salut|Hello|Chère?|Cher)\b[^,\n]{0,40},)\s+/i;
const NAME_GREET_RE=/^(\p{Lu}[\p{Ll}'’-]{1,25}),\s+(?=\p{Lu})/u;
const CLOSING_RE=new RegExp(`\\s+(?=(?:${CLOSINGS.join('|')})(?!\\p{L}))`,'giu');
const CLOSING_NAME_RE=new RegExp(`((?:${CLOSINGS.join('|')}),)\\s+`,'giu');
const FOOTER_RE=new RegExp(`\\s+(?=(?:${FOOTERS.join('|')})(?!\\p{L}))`,'giu');
const SIGN_DASH_RE=/(\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)*)\s+-\s+(?=\d)/gu;
const ADDRESS_RE=new RegExp(`(\\p{Lu}[\\p{L}'’-]+(?:\\s+\\p{Lu}[\\p{L}'’-]+)*)\\s+(?=\\d{1,4}\\s*(?:bis|ter)?,?\\s+(?:${STREET_TYPES})(?!\\p{L}))`,'gu');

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

// Lignes de repère d’une citation HTML : on ignore les lignes très courtes et les en-têtes génériques.
const ANCHOR_SKIP=/^(de|à|to|from|sent|envoy[ée]|subject|objet|cc|date)\s*:?$/i;
function anchorsOf(quoteHtmlStr){
 return htmlToPlain(quoteHtmlStr).split('\n')
  .map(l=>l.trim())
  .filter(l=>l.length>=12&&!ANCHOR_SKIP.test(l));
}

// Découpe un message reçu en partie principale et citation, même lorsque la citation n’a été repérée qu’en HTML
// (quote_html) et que le texte ne contient pas de marqueur reconnu. Ordre de recherche :
// 1. un marqueur de texte (splitQuote) ;
// 2. une ligne de repère issue de la citation HTML, cherchée dans le texte en tolérant les espaces et les retours à la ligne ;
// 3. à défaut, le message reste entier : on ne coupe jamais au hasard.
export function splitIncoming(raw,quoteHtmlStr){
 const text=String(raw??'');
 const base=splitQuote(text);
 if(base.quote||!quoteHtmlStr)return base;
 for(const anchor of anchorsOf(quoteHtmlStr).slice(0,6)){
  // Espaces et retours à la ligne de la citation HTML peuvent différer du texte brut : on compare souplement.
  const pattern=anchor.split(/\s+/).map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s+');
  const m=new RegExp(pattern,'i').exec(text);
  if(!m||m.index<=0)continue;
  // La coupure remonte jusqu’au début de la ligne qui contient le repère, pour ne pas garder une partie de l’en-tête.
  const lineStart=text.lastIndexOf('\n',m.index-1)+1;
  const main=text.slice(0,lineStart).trim();
  if(!main)continue;
  return {main,quote:text.slice(lineStart).trim()};
 }
 return base;
}

// Coupe une ponctuation de fin de phrase collée à un nom propre (« avance.Karelle » devient deux lignes).
export function unglue(s){
 return String(s??'').split('\n')
  .map(l=>l.replace(/([.!?…])(\p{Lu}[\p{Ll}'’-]+(?:\s+\p{Lu}[\p{Ll}'’-]+)?)\s*$/u,'$1\n\n$2'))
  .join('\n');
}

// Met en forme une seule ligne de texte : salutation, formule de politesse suivie d’un nom,
// adresse collée au nom, pied de message. Une ligne déjà coupée n’est pas modifiée une seconde fois.
function breakBlock(line){
 let l=String(line??'');
 // Paragraphe long commençant par un prénom suivi d’une virgule (« Angélique, Je t’ai… »).
 if(l.length>80)l=l.replace(NAME_GREET_RE,'$1,\n\n');
 // Salutation : « Bonjour Karelle, » sur sa ligne.
 l=l.replace(GREET_RE,'$1\n\n');
 // Formule de politesse : chaque formule commence un bloc.
 l=l.replace(CLOSING_RE,'\n\n');
 // Le nom qui suit une formule passe à la ligne.
 l=l.replace(CLOSING_NAME_RE,'$1\n');
 // Nom suivi d’un tiret puis d’une adresse, ou nom suivi directement d’une adresse : le nom passe seul sur sa ligne.
 l=l.replace(SIGN_DASH_RE,'$1\n');
 l=l.replace(ADDRESS_RE,'$1\n');
 // Pied de message : séparé du corps par une ligne vide et un tiret. Un pied déjà en tête de ligne n’est pas coupé à nouveau.
 l=l.replace(FOOTER_RE,(m,off,str)=>(off===0||/—\s*$/.test(str.slice(0,off)))?m:'\n\n— ');
 return l;
}

// Remise en forme du corps d’un message. Un texte aplati (sans retour à la ligne) reçoit en plus une coupure
// avant le prénom final. Dans tous les cas, les blocs sont coupés ligne par ligne.
export function structureBody(text){
 const s0=String(text??'').replace(/\r\n?/g,'\n').trim();
 if(!s0)return s0;
 const flat=!s0.includes('\n');
 let s=flat?s0.replace(/[ \t]{2,}/g,'\n\n'):s0;
 s=s.split('\n').map(breakBlock).join('\n');
 if(flat)s=s.replace(/([.!?…])\s+(\p{Lu}[\p{L}'’-]{1,25})\s*$/u,'$1\n\n$2');
 return unglue(s).replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}

// Remise en forme d’une citation. Une citation aplatie : chaque en-tête (De, Envoyé, À, Cc, Objet, From, Sent, To, Subject)
// passe à la ligne, et le sujet répété n’apparaît qu’une fois. Ensuite, chaque ligne reçoit la même mise en forme que le corps.
export function structureQuote(text){
 const raw=String(text??'').replace(/\r\n?/g,'\n').trim();
 let s=raw;
 if(!raw.includes('\n')){
  s=raw.replace(/\s+/g,' ');
  s=s.replace(/\s+(?=(?:De|Envoy[ée]|À|Cc|Objet|From|Sent|To|Subject)\s?:)/g,'\n');
  s=s.replace(/(Objet\s?:\s*)(.{4,160}?)\s+\2(\s|$)/i,'$1$2\n\n');
 }
 return s.split('\n')
  .map(breakBlock)
  .join('\n')
  .replace(/[ \t]+\n/g,'\n')
  .replace(/\n{3,}/g,'\n\n')
  .trim();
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
