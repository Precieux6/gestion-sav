// Sépare, dans le texte d’un courriel reçu, le message du client de la citation du message précédent.
// Reconnaît : « Le … a écrit : », « On … wrote: », « Message d’origine », et le format texte des webmails
// « Envoyé avec … De : … Envoyé : … À : … » (qui recopie tout sur une seule ligne).
// Les lignes commençant par « > » ne sont pas traitées ici : l’affichage les replie déjà.

const MARKERS=[
 /(?:^|\n)[ \t]*Le\s[^\n]{3,200}?a\s+écrit\s*:/i,
 /(?:^|\n)[ \t]*On\s[^\n]{3,200}?wrote\s*:/i,
 /(?:^|\n)[ \t]*-{2,}\s*(?:Message d[’']origine|Message original|Message transféré|Forwarded message)/i,
 /(?:Envoy[ée]\s+avec\s[^\n]{0,80}?\s+)?\bDe\s?:\s*[^\n]{3,200}?\s+Envoy[ée]\s?:\s*[^\n]{3,80}?\s+À\s?:/i
];

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const unesc=s=>String(s??'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&');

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

// Remet en forme le texte du client, recopié sur une seule ligne par le webmail :
// deux espaces ou plus marquent un nouveau paragraphe, la formule d’appel et le prénom final passent à la ligne.
export function structureBody(text){
 let s=String(text??'').replace(/\r\n?/g,'\n').trim();
 if(!s)return s;
 s=s.replace(/[ \t]{2,}/g,'\n\n');
 s=s.replace(/^((?:Bonjour|Bonsoir|Salut|Hello|Chère?|Cher)\b[^,\n]{0,40},)\s*/i,'$1\n\n');
 s=s.replace(/([.!?…])\s+(\p{Lu}[\p{L}'’-]{1,25})\s*$/u,'$1\n\n$2');
 return s.replace(/\n{3,}/g,'\n\n');
}

// Remet en forme une citation recopiée sur une seule ligne :
// chaque en-tête (De, Envoyé, À, Cc, Objet) passe à la ligne, et le sujet répété par le webmail n’apparaît qu’une fois.
export function structureQuote(text){
 let s=String(text??'').replace(/\s+/g,' ').trim();
 s=s.replace(/\s+(?=(?:De|Envoy[ée]|À|Cc|Objet)\s?:)/g,'\n');
 s=s.replace(/(Objet\s?:\s*)(.{4,160}?)\s+\2(\s|$)/i,'$1$2\n\n');
 return s;
}

// Citation affichée sous forme de texte échappé, avec les sauts de ligne reconstitués.
export function quoteHtml(text){
 return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#555;white-space:pre-wrap;overflow-wrap:anywhere">${esc(structureQuote(text))}</div>`;
}

// Citations déjà enregistrées (meta.quote_html) : on reprend leur texte et on applique la même mise en forme.
export function restructureQuoteHtml(html){
 const m=/^<div[^>]*>([\s\S]*)<\/div>$/.exec(String(html??''));
 if(!m)return html;
 return quoteHtml(unesc(m[1]));
}
