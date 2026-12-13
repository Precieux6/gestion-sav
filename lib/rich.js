// Mise en forme des messages : nettoyage HTML par liste blanche, version texte, mise en page e-mail.
// Aucune dépendance externe. Tout ce qui n’est pas autorisé est retiré ; le texte reste.
const ALLOWED=new Set(['p','br','b','strong','i','em','u','s','span','div','h3','h4','ul','ol','li','blockquote','a','table','thead','tbody','tr','td','th','pre','code','hr']);
const VOID=new Set(['br','hr']);

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Texte : les entités déjà présentes (&amp; &lt; …) sont conservées, pour ne pas les doubler.
const escText=s=>String(s??'').replace(/&(?!(?:amp|lt|gt|quot|#39|nbsp);)/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

// Seules quelques propriétés de style sont gardées : couleurs (hexadécimal ou rgb), alignement.
const styleOf=v=>v.split(';').map(d=>d.trim()).filter(d=>{
 const m=d.match(/^(color|background-color|text-align)\s*:\s*(.+)$/i);
 if(!m)return false;
 const val=m[2].trim();
 if(/^text-align$/i.test(m[1]))return /^(left|center|right|justify)$/i.test(val);
 return /^#[0-9a-f]{3,8}$/i.test(val)||/^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i.test(val);
}).join('; ');

function attrsFor(tag,raw){
 const out=[];
 const re=/([a-zA-Z-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g;
 let a;
 while((a=re.exec(raw))){
  const k=a[1].toLowerCase(),v=(a[2]??a[3]??a[4]??'').trim();
  if(tag==='a'&&k==='href'&&/^(https?:|mailto:)/i.test(v))out.push(`href="${esc(v)}"`);
  else if(k==='style'){const s=styleOf(v);if(s)out.push(`style="${esc(s)}"`)}
 }
 if(tag==='a')out.push('target="_blank" rel="noopener noreferrer"');
 return out.length?' '+out.join(' '):'';
}

export function cleanHtml(input){
 // Blocs dangereux supprimés avec leur contenu.
 let src=String(input??'')
  .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1\s*>/gi,'')
  .replace(/<(script|style|iframe|object|embed)[^>]*>/gi,'');
 let out='',last=0,m;
 const re=/<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?)*)\s*\/?>/g;
 while((m=re.exec(src))){
  out+=escText(src.slice(last,m.index));
  last=re.lastIndex;
  const close=!!m[1],tag=m[2].toLowerCase();
  if(!ALLOWED.has(tag))continue;
  if(close){if(!VOID.has(tag))out+=`</${tag}>`;continue}
  out+=`<${tag}${attrsFor(tag,m[3]||'')}>`;
 }
 out+=escText(src.slice(last));
 return out;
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

// Texte brut (ancien format) transformé en paragraphes HTML.
export function textToHtml(text){
 return String(text??'').replace(/\r/g,'').split(/\n{2,}/).filter(p=>p.length)
  .map(p=>`<p>${escText(p).replace(/\n/g,'<br>')}</p>`).join('');
}

// Enveloppe e-mail : police et couleur de la charte.
export function emailHtml(html){
 return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#3B2A20">${html}</div>`;
}

// Comparaison tolérante aux espaces : sert à savoir si l’agent a modifié le brouillon.
export function norm(s){
 return String(s??'').replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/\n{2,}/g,'\n').trim();
}
