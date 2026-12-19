// Éditeur de réponse : collage de texte multi-lignes sans perte de sauts de ligne ni de mots.
// Le texte collé devient des fragments « texte » et « <br> » : aucun bloc n’est imbriqué dans un paragraphe.
// Le gestionnaire est placé en capture au niveau de la fenêtre : il passe avant le collage de tickets.js, qui ne s’exécute donc plus.

// Normalise les retours à la ligne : CRLF, espaces en fin de ligne, pas plus d’une ligne vide.
const normalise=t=>String(t??'')
 .replace(/\r\n?/g,'\n')
 .replace(/\u00a0/g,' ')
 .replace(/[ \t]+\n/g,'\n')
 .replace(/\n{3,}/g,'\n\n')
 .replace(/^\n+|\n+$/g,'');

// Texte brut -> fragment DOM : chaque retour à la ligne devient un <br>, une ligne vide reste une ligne vide.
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

window.addEventListener('paste',e=>{
 const ed=document.getElementById('dr');
 if(!ed||!ed.contains(e.target))return;
 e.preventDefault();
 e.stopImmediatePropagation();
 const text=(e.clipboardData||window.clipboardData)?.getData('text/plain')||'';
 const frag=plainToFragment(text);
 if(frag.childNodes.length)insertAtCursor(frag);
},true);
