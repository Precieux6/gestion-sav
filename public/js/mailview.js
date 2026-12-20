// Citation d’origine d’un message reçu : courriel HTML affiché dans un cadre isolé.
// Le cadre n’est créé qu’à l’ouverture de la citation, pour mesurer son contenu quand il est visible.
// Il prend toute la largeur de la bulle et suit la hauteur de son contenu, sans défilement interne.
import {esc} from './core.js';

const FRAME_CSS=`
html,body{margin:0;padding:0;background:#fff;color:#222;font:14px/1.5 Arial,Helvetica,sans-serif;overflow-x:auto}
body{padding:14px 16px;box-sizing:border-box;width:100%;min-width:0;overflow-wrap:anywhere;word-break:break-word}
*{box-sizing:border-box;max-width:100%!important}
table{width:auto;border-collapse:collapse}
td,th{word-break:break-word}
img{height:auto!important}
a{color:#1a6fb5}
`;

const frameDoc=h=>`<!doctype html><html lang="fr"><head><meta charset="utf-8"><base target="_blank"><style>${FRAME_CSS}</style></head><body>${h}</body></html>`;

// Bloc repliable : le contenu du cadre est gardé en attribut, le cadre lui-même n’existe qu’à l’ouverture.
export function quoteFrame(h){
 return `<details class="mail-quote-html"><summary>Afficher le message cité</summary><div class="quote-slot" data-doc="${esc(frameDoc(h))}"></div></details>`;
}

// Hauteur du cadre égale à son contenu (marge de 4 px contre l’arrondi).
function fit(f){
 const d=f.contentDocument;
 if(!d||!d.documentElement)return;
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
  // La hauteur est recalculée quand la largeur change (fenêtre, tiroir) ou quand une image se charge.
  if(window.ResizeObserver)new ResizeObserver(()=>fit(f)).observe(d.body);
  d.querySelectorAll('img').forEach(im=>im.addEventListener('load',()=>fit(f)));
  d.fonts?.ready?.then(()=>fit(f));
 },{once:true});
}

// À l’ouverture de la citation, le cadre est créé et mesuré alors qu’il est visible.
document.addEventListener('toggle',e=>{
 const d=e.target;
 if(d?.classList?.contains('mail-quote-html')&&d.open)mount(d.querySelector('.quote-slot'));
},true);
