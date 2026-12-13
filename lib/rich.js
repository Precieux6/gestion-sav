// Éditeur riche : nettoyage du HTML (liste blanche), version texte, mise en forme pour l’e-mail.
import sanitizeHtml from 'sanitize-html';

const COLOR=[/^#[0-9a-f]{3,8}$/i,/^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i];
const OPTS={
 allowedTags:['p','br','div','span','strong','b','em','i','u','h3','ul','ol','li','blockquote','pre','code','hr','table','thead','tbody','tr','td','th'],
 allowedAttributes:{span:['style'],blockquote:['style']},
 allowedStyles:{
  span:{color:COLOR},
  blockquote:{margin:[/^0(px)? 0(px)? 0(px)? \d{1,3}px$/],border:[/^none$/],padding:[/^0(px)?$/]}
 }
};

const escHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export const cleanHtml=h=>sanitizeHtml(String(h||''),OPTS);
export const textToHtml=t=>escHtml(t).replace(/\r?\n/g,'<br>');
export const norm=s=>String(s??'').replace(/\s+/g,' ').trim();

export function htmlToText(h){
 return String(h||'')
  .replace(/<br\s*\/?>/gi,'\n')
  .replace(/<\/(p|div|h3|li|tr|blockquote|pre|ul|ol|table)>/gi,'\n')
  .replace(/<\/(td|th)>/gi,'\t')
  .replace(/<hr\s*\/?>/gi,'\n---\n')
  .replace(/<li[^>]*>/gi,'• ')
  .replace(/<[^>]+>/g,'')
  .replace(/&nbsp;/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&')
  .replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}

// Styles en ligne pour les clients de messagerie (les feuilles de style ne sont pas fiables dans les e-mails).
export const emailHtml=h=>String(h||'')
 .replace(/<table>/g,'<table style="border-collapse:collapse;margin:8px 0">')
 .replace(/<(td|th)>/g,'<$1 style="border:1px solid #ccc;padding:4px 8px">')
 .replace(/<blockquote>/g,'<blockquote style="border-left:3px solid #ccc;margin:8px 0;padding-left:10px;color:#555">')
 .replace(/<pre>/g,'<pre style="background:#f4f4f4;padding:8px;border-radius:4px;white-space:pre-wrap">')
 .replace(/<code>/g,'<code style="background:#f4f4f4;padding:1px 4px;border-radius:3px">')
 .replace(/<hr\s*\/?>/g,'<hr style="border:0;border-top:1px solid #ccc">')
 .replace(/<h3>/g,'<h3 style="margin:10px 0 6px;font-size:16px">');
