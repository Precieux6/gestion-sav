// Mise en forme des messages : nettoyage HTML par liste blanche (bibliothèque sanitize-html), version texte, mise en page e-mail.
// Tout ce qui n’est pas autorisé est retiré ; le texte reste.
import sanitizeHtml from 'sanitize-html';

const TAGS=['p','br','b','strong','i','em','u','s','span','div','h3','h4','ul','ol','li','blockquote','a','table','thead','tbody','tr','td','th','pre','code','hr'];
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

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// HTML saisi par l’agent : nettoyé avant stockage et avant envoi.
export function cleanHtml(input){
 return sanitizeHtml(String(input??''),OPTIONS).trim();
}

// Version texte : sauts de ligne pour les blocs, puces pour les listes, entités décodées.
export function htmlToText(html){
 let s=String(html??'');
 s=s.replace(/<br\s*\/?>/gi,'\n')
  .replace(/<hr\s*\/?>/gi,'\n----\n')
  .replace(/<li[^>]*>/gi,'• ')
  .replace(/<\/(p|div|h3|h4|li|tr|blockquote|pre|ul|ol|table)>/gi,'\n')
  .replace(/<[^>]+>/g,'');
 s=s.replace(/&nbsp;/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&');
 return s.replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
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
 return String(s??'').replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/\n{2,}/g,'\n').trim();
}
