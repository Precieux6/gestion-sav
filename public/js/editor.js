// Éditeur de réponse : collage depuis un autre outil (Gemini, Word, navigateur) en conservant la mise en forme de base.
// Le HTML du presse-papiers est lu, nettoyé ici (liste blanche de balises et de styles, sans script ni image),
// puis inséré. Sans HTML, le texte brut est converti en lignes. Le serveur nettoie de nouveau tout ce qui est enregistré.
// Les liens, le soulignement et les couleurs d’origine ne sont pas conservés : ils apparaissaient sur les adresses e-mail
// et numéros collés depuis Gmail ou Outlook.

// Balises conservées. Toute autre balise est retirée, mais son contenu est gardé.
// A et U ne sont plus conservées : un lien ou un soulignement collé ne doit pas rester dans la réponse.
const ALLOWED=new Set(['P','DIV','SPAN','BR','B','STRONG','I','EM','S','STRIKE','SUB','SUP','H1','H2','H3','H4','H5','H6',
 'UL','OL','LI','BLOCKQUOTE','PRE','CODE','TABLE','THEAD','TBODY','TR','TD','TH','HR']);
// Balises supprimées avec leur contenu.
const DROP=new Set(['SCRIPT','STYLE','IMG','IFRAME','OBJECT','EMBED','FORM','INPUT','BUTTON','SELECT','TEXTAREA',
 'NOSCRIPT','TEMPLATE','LINK','META','HEAD','TITLE','SVG','MATH','VIDEO','AUDIO','CANVAS']);
// Styles conservés : seulement la mise en forme de base (gras, italique, alignement).
// Couleur, fond et soulignement sont retirés : ils viennent souvent de l’outil d’origine, pas de l’auteur.
const STYLE_OK=new Set(['font-weight','font-style','text-align']);

// Déclarations de style autorisées. Toute valeur qui pourrait charger une ressource est refusée.
function styleOf(s){
 return String(s||'').split(';')
  .map(d=>d.split(':'))
  .filter(p=>p.length===2)
  .map(([k,v])=>[k.trim().toLowerCase(),v.trim()])
  .filter(([k,v])=>STYLE_OK.has(k)&&v&&/^[#a-z0-9(),.%\s-]+$/i.test(v)&&!/url|expression|javascript/i.test(v))
  .map(([k,v])=>`${k}:${v}`)
  .join(';');
}

// Ne garde que les attributs utiles : portées de cellules, style filtré.
function cleanAttrs(el){
 const keep={};
 if(el.tagName==='TD'||el.tagName==='TH'){
  for(const k of ['colspan','rowspan']){
   const v=el.getAttribute(k);
   if(v&&/^\d{1,2}$/.test(v))keep[k]=v;
  }
 }
 const st=styleOf(el.getAttribute('style'));
 if(st)keep.style=st;
 for(const a of [...el.attributes])el.removeAttribute(a.name);
 for(const [k,v] of Object.entries(keep))el.setAttribute(k,v);
}

// Nettoyage récursif. Les retours à la ligne du HTML copié sont des espaces (règle HTML) ; les blancs entre blocs sont retirés.
function cleanNode(parent){
 for(const child of [...parent.childNodes]){
  if(child.nodeType===3){
   const v=child.nodeValue;
   if(/^\s*$/.test(v)&&v.includes('\n'))child.remove();
   else child.nodeValue=v.replace(/\s*\n\s*/g,' ');
   continue;
  }
  if(child.nodeType!==1){child.remove();continue}
  const tag=child.tagName;
  if(DROP.has(tag)){child.remove();continue}
  cleanNode(child);
  // Une balise non autorisée (dont A et U) disparaît, mais son contenu reste.
  if(!ALLOWED.has(tag)){
   const kids=[...child.childNodes];
   child.replaceWith(...kids);
   continue;
  }
  cleanAttrs(child);
 }
}

// HTML du presse-papiers -> fragment nettoyé. Le document analysé est inerte : aucun script ne s’exécute.
function htmlToFragment(html){
 const doc=new DOMParser().parseFromString(String(html),'text/html');
 const body=doc.body;
 cleanNode(body);
 const frag=document.createDocumentFragment();
 while(body.firstChild)frag.appendChild(body.firstChild);
 return frag;
}

// Normalise les retours à la ligne : CRLF, espaces en fin de ligne, pas plus d’une ligne vide.
const normalise=t=>String(t??'')
 .replace(/\r\n?/g,'\n')
 .replace(/\u00a0/g,' ')
 .replace(/[ \t]+\n/g,'\n')
 .replace(/\n{3,}/g,'\n\n')
 .replace(/^\n+|\n+$/g,'');

// Texte brut -> fragment : chaque retour à la ligne devient un <br>.
export function plainToFragment(text){
 const frag=document.createDocumentFragment();
 normalise(text).split('\n').forEach((line,i)=>{
  if(i>0)frag.appendChild(document.createElement('br'));
  if(line)frag.appendChild(document.createTextNode(line));
 });
 return frag;
}

// Insère le fragment au curseur (ou en fin de texte), puis replace le curseur juste après.
function insertAtCursor(frag){
 const ed=document.getElementById('dr');
 if(!ed)return;
 ed.focus();
 const sel=getSelection();
 let range;
 if(sel&&sel.rangeCount&&ed.contains(sel.anchorNode)){
  range=sel.getRangeAt(0);
  range.deleteContents();
 }else{
  range=document.createRange();
  range.selectNodeContents(ed);
  range.collapse(false);
 }
 const last=frag.lastChild;
 range.insertNode(frag);
 if(last&&sel){
  const after=document.createRange();
  after.setStartAfter(last);
  after.collapse(true);
  sel.removeAllRanges();
  sel.addRange(after);
 }
 // Prévient l’enregistrement automatique du brouillon (écouteur « input » de tickets.js).
 ed.dispatchEvent(new Event('input',{bubbles:true}));
}

// Collage : HTML nettoyé si disponible, sinon texte brut. Le gestionnaire passe avant tout autre écouteur de collage.
window.addEventListener('paste',e=>{
 const ed=document.getElementById('dr');
 if(!ed||!ed.contains(e.target))return;
 e.preventDefault();
 e.stopImmediatePropagation();
 const dt=e.clipboardData||window.clipboardData;
 const html=dt?.getData('text/html')||'';
 const text=dt?.getData('text/plain')||'';
 let frag=null;
 if(html.trim()){
  frag=htmlToFragment(html);
  if(!frag.textContent.trim()&&!frag.querySelector('img,table'))frag=null;
 }
 if(!frag)frag=plainToFragment(text);
 if(frag.childNodes.length)insertAtCursor(frag);
},true);
