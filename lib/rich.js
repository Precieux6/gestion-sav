// Mise en forme des messages : nettoyage HTML par liste blanche (bibliothèque sanitize-html), version texte, mise en page e-mail.
// Tout ce qui n’est pas autorisé est retiré ; le texte reste.
import sanitizeHtml from 'sanitize-html';

// ---- Réponses de l’agent (éditeur) : liste blanche stricte ----
// « code » et « pre » sont retirés : ils donnent un fond et une police à chasse fixe dans l’éditeur et dans l’e-mail.
const TAGS=['p','br','b','strong','i','em','u','s','span','div','h3','h4','ul','ol','li','blockquote','a','table','thead','tbody','tr','td','th','hr'];
const COLOR=[/^#[0-9a-f]{3,8}$/i,/^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i];

const OPTIONS={
 allowedTags:TAGS,
 // Les attributs de transformTags doivent figurer ici, sinon ils sont retirés après la transformation.
 allowedAttributes:{a:['href','target','rel'],'*':['style']},
 allowedSchemes:['http','https','mailto'],
 allowedSchemesByTag:{},
 allowProtocolRelative:false,
 allowedStyles:{'*':{color:COLOR,'background-color':COLOR,'text-align':[/^(left|center|right|justify)$/i]}},
 transformTags:{
  a:(tagName,attribs)=>({tagName:'a',attribs:{
   ...(attribs.href?{href:attribs.href}:{}),
   target:'_blank',rel:'noopener noreferrer'}})
 },
 nonTextTags:['script','style','textarea','option','noscript','iframe','object','embed','template'],
 disallowedTagsMode:'discard'
};

// ---- Brouillons générés par l’IA : liste encore plus stricte ----
// Pas de couleur, pas de fond, pas de police, pas de span ni de code : seulement une mise en forme sobre.
// Le texte reste ; la mise en évidence est limitée au gras.
const DRAFT_TAGS=['p','br','b','strong','i','em','u','ul','ol','li','a'];
const DRAFT_OPTIONS={
 ...OPTIONS,
 allowedTags:DRAFT_TAGS,
 allowedAttributes:{a:['href','target','rel']},
 allowedStyles:{}
};

// ---- Messages reçus : mise en forme d’origine conservée pour les citations ----
// Liste plus large (tableaux, couleurs, polices, tailles), mais sans image distante, sans script, sans formulaire.
// Les styles sont filtrés par propriété, et toute valeur qui chargerait une ressource (url(), @import…) est refusée.
const INCOMING_TAGS=['a','abbr','address','article','b','big','blockquote','br','caption','center','code','col','colgroup','dd','div','dl','dt','em','figcaption','figure','font','footer','h1','h2','h3','h4','h5','h6','header','hr','i','li','main','nav','ol','p','pre','section','small','span','strike','strong','sub','sup','s','table','tbody','td','tfoot','th','thead','tr','u','ul'];
const SAFE_VALUE=/^(?!.*(url\s*\(|expression|javascript|behavior|@import|image-set)).*$/i;
const CSS_PROPS=['color','background','background-color','font','font-family','font-size','font-weight','font-style','font-variant','text-decoration','text-align','text-transform','line-height','letter-spacing','margin','margin-top','margin-right','margin-bottom','margin-left','padding','padding-top','padding-right','padding-bottom','padding-left','border','border-top','border-right','border-bottom','border-left','border-color','border-style','border-width','border-radius','width','max-width','min-width','height','vertical-align','white-space','text-indent'];
const INCOMING_STYLES=Object.fromEntries(CSS_PROPS.map(p=>[p,[SAFE_VALUE]]));

const INCOMING={
 allowedTags:INCOMING_TAGS,
 allowedAttributes:{
  '*':['style','align','valign','dir','lang','title','role'],
  a:['href','name','target','rel'],
  font:['color','size','face'],
  table:['width','height','border','cellpadding','cellspacing','bgcolor','align','role'],
  td:['colspan','rowspan','width','height','bgcolor','align','valign'],
  th:['colspan','rowspan','width','height','bgcolor','align','valign'],
  tr:['bgcolor','align','valign'],
  col:['span','width'],
  hr:['color','size','width']
 },
 allowedSchemes:['http','https','mailto','tel'],
 allowedSchemesByTag:{},
 allowProtocolRelative:false,
 allowedStyles:{'*':INCOMING_STYLES},
 transformTags:{
  a:(tagName,attribs)=>({tagName:'a',attribs:{
   ...(attribs.href?{href:attribs.href}:{}),
   target:'_blank',rel:'noopener noreferrer'}})
 },
 nonTextTags:['script','style','textarea','option','noscript','iframe','object','embed','template','head','title'],
 disallowedTagsMode:'discard'
};

// Débuts usuels d’une citation dans un courriel HTML (Gmail, Outlook, Apple Mail, Yahoo, Thunderbird).
const QUOTE_START=[
 /<blockquote[\s>]/i,
 /<div[^>]*class=["'][^"']*gmail_quote/i,
 /<div[^>]*id=["']divRplyFwdMsg/i,
 /<div[^>]*id=["']mail-editor-reference-message/i,
 /<div[^>]*class=["'][^"']*yahoo_quoted/i,
 /<div[^>]*id=["']appendonsend/i
];
// Ligne d’attribution : « Le … a écrit : » ou « On … wrote: », juste avant la citation.
const ATTRIB=/(a écrit|wrote)\s*:\s*(<\/?[^>]+>\s*)*$/i;

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// HTML saisi par l’agent : les retours à la ligne bruts deviennent des <br>, pour que l’e-mail rende ce que l’éditeur affiche.
// Puis nettoyage par liste blanche.
export function cleanHtml(input){
 const s=String(input??'').replace(/\r\n?/g,'\n').replace(/\n/g,'<br>');
 return sanitizeHtml(s,OPTIONS).trim();
}

// HTML d’un brouillon IA : liste blanche sobre (voir DRAFT_TAGS).
export function cleanDraftHtml(input){
 const s=String(input??'').replace(/\r\n?/g,'\n').replace(/\n/g,'<br>');
 return sanitizeHtml(s,DRAFT_OPTIONS).trim();
}

// Version texte : sauts de ligne pour les blocs, puces pour les listes, séparateurs de cellules, entités décodées.
export function htmlToText(html){
 let s=String(html??'');
 s=s.replace(/<br\s*\/?>/gi,'\n')
  .replace(/<hr\s*\/?>/gi,'\n----\n')
  .replace(/<li[^>]*>/gi,'• ')
  .replace(/<\/t[dh]>/gi,' | ')
  .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre|ul|ol|table)>/gi,'\n')
  .replace(/<[^>]+>/g,'');
 // &amp; en dernier, pour ne pas décoder deux fois une même entité.
 s=s.replace(/&nbsp;|&#160;/gi,' ')
  .replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&quot;/gi,'"')
  .replace(/&#39;|&apos;/gi,"'").replace(/&amp;/gi,'&');
 return s.replace(/\u00a0/g,' ')
  .replace(/\r/g,'')
  .replace(/[ \t]+\n/g,'\n')
  .replace(/\n{3,}/g,'\n\n')
  .trim();
}

// Texte brut transformé en paragraphes HTML, entièrement échappé.
export function textToHtml(text){
 return String(text??'').replace(/\r/g,'').split(/\n{2,}/).filter(p=>p.length)
  .map(p=>`<p>${esc(p).replace(/\n/g,'<br>')}</p>`).join('');
}

// Enveloppe e-mail : police et couleur de la charte.
export function emailHtml(html){
 return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#3B2A20">${html}</div>`;
}

// Comparaison tolérante aux espaces : sert à savoir si l’agent a modifié le brouillon.
export function norm(s){
 return String(s??'').replace(/\r/g,'').replace(/[ \t\u00a0]+/g,' ').replace(/\n{2,}/g,'\n').trim();
}

// Sépare le HTML d’un message reçu en partie principale et citation (à partir du début de la citation).
export function splitIncomingHtml(raw){
 const html=String(raw??'');
 let idx=-1;
 for(const re of QUOTE_START){
  const m=html.search(re);
  if(m>=0&&(idx<0||m<idx))idx=m;
 }
 if(idx<0)return {main:html,quote:null};
 // La ligne « Le … a écrit : » fait partie de la citation : on remonte au bloc qui la contient.
 const before=html.slice(Math.max(0,idx-900),idx);
 if(ATTRIB.test(before)){
  const at=Math.max(before.lastIndexOf('<div'),before.lastIndexOf('<p'));
  if(at>=0)idx=idx-before.length+at;
 }
 return {main:html.slice(0,idx),quote:html.slice(idx)};
}

// HTML d’un message reçu, nettoyé pour l’affichage dans le cadre isolé.
export function cleanIncomingHtml(h){
 return sanitizeHtml(String(h??''),INCOMING).trim();
}

// Citation d’origine d’un courriel HTML, nettoyée. Renvoie null si le message n’a pas de citation HTML.
export function incomingQuoteHtml(raw){
 const {quote}=splitIncomingHtml(raw);
 if(!quote)return null;
 const c=cleanIncomingHtml(quote);
 return c?c.slice(0,200000):null;
}
