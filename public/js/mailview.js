// Citation d’origine d’un message reçu : courriel HTML affiché dans un cadre isolé.
// Le cadre n’est créé qu’à l’ouverture de la citation. Il garde la largeur naturelle du courriel :
// si le courriel est plus large que la bulle, c’est la zone de la citation qui défile, sans rien compresser.
import {esc} from './core.js';

const FRAME_CSS=`
html,body{margin:0;padding:0;background:#fff;color:#222;font:14px/1.5 Arial,Helvetica,sans-serif}
body{padding:14px 16px;box-sizing:border-box}
img{max-width:100%;height:auto}
a{color:#1a6fb5}
`;

const frameDoc=h=>`<!doctype html><html lang="fr"><head><meta charset="utf-8"><base target="_blank"><style>${FRAME_CSS}</style></head><body>${h}</body></html>`;

// Bloc repliable : le contenu du cadre est gardé en attribut, le cadre lui-même n’existe qu’à l’ouverture.
export function quoteFrame(h){
 return `<details class="mail-quote-html"><summary>Afficher le message cité</summary><div class="quote-slot" data-doc="${esc(frameDoc(h))}"></div></details>`;
}

// Ajuste le cadre à la largeur naturelle du courriel, et à sa hauteur.
// Largeur : au moins la largeur disponible, et au moins la largeur réelle du contenu (les tableaux gardent leur taille).
function fit(f){
 const d=f.contentDocument;
 if(!d||!d.documentElement||!f.parentElement)return;
 const slot=f.parentElement;
 f.style.width='100%';
 const avail=slot.clientWidth;
 const natural=Math.max(d.documentElement.scrollWidth,d.body?d.body.scrollWidth:0);
 f.style.width=Math.max(avail,natural+2)+'px';
 f.style.height=(d.documentElement.scrollHeight+4)+'px';
}

function mount(slot){
 if(!slot||slot.firstElementChild)return;
 const f=document.createElement('iframe');
 f.className='quote-frame';
 f.title='Message cité';
 f.setAttribute('sandbox','allow-same-origin allow-popups allow-popups-to-escape-sandbox');
 f.srcdoc=slot.dataset.doc||'';
 slot.appendChild(f);
 f.addEventListener('load',()=>{
  const d=f.contentDocument;
  if(!d||!d.body)return;
  fit(f);
  // Recalcul quand la bulle change de largeur (fenêtre, tiroir) ; l’observation porte sur la zone, pas sur le contenu du cadre.
  if(window.ResizeObserver)new ResizeObserver(()=>fit(f)).observe(slot);
  d.fonts?.ready?.then(()=>fit(f));
 },{once:true});
}

// À l’ouverture de la citation, le cadre est créé et mesuré alors qu’il est visible.
document.addEventListener('toggle',e=>{
 const d=e.target;
 if(d?.classList?.contains('mail-quote-html')&&d.open)mount(d.querySelector('.quote-slot'));
},true);
