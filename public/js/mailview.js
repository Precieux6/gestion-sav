// Citation d’origine d’un message reçu : courriel HTML affiché dans un cadre isolé.
// Le cadre n’est créé qu’à l’ouverture de la citation. Il garde la largeur naturelle du courriel :
// si le courriel est plus large que la bulle, seule la zone de la citation défile horizontalement.
import {esc} from './core.js';

const FRAME_CSS=`
html,body{margin:0;padding:0;background:#fff;color:#222;font:14px/1.5 Arial,Helvetica,sans-serif}
body{padding:14px 16px;box-sizing:border-box}
a{color:#1a6fb5}
`;

const frameDoc=h=>`<!doctype html><html lang="fr"><head><meta charset="utf-8"><base target="_blank"><style>${FRAME_CSS}</style></head><body>${h}</body></html>`;

// Bloc repliable : le contenu du cadre est gardé en attribut, le cadre lui-même n’existe qu’à l’ouverture.
export function quoteFrame(h){
 return `<details class="mail-quote-html"><summary>Afficher le message cité</summary><div class="quote-slot" data-doc="${esc(frameDoc(h))}"></div></details>`;
}

// Ajuste le cadre à la largeur naturelle du courriel, puis à sa hauteur.
// La hauteur est remise à zéro avant la mesure : sans cela, scrollHeight ne descend jamais sous la hauteur courante du cadre.
function fit(f){
 const d=f.contentDocument;
 const slot=f.parentElement;
 if(!d||!d.documentElement||!slot)return;
 f.style.height='0px';
 f.style.width='100%';
 const avail=slot.clientWidth;
 const natural=Math.max(d.documentElement.scrollWidth,d.body?d.body.scrollWidth:0);
 f.style.width=Math.max(avail,natural+2)+'px';
 const content=Math.max(d.documentElement.scrollHeight,d.body?d.body.scrollHeight:0);
 f.style.height=(content+4)+'px';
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
  // Recalcul seulement quand la largeur de la zone change (fenêtre, tiroir). La hauteur de l’iframe ne déclenche rien.
  let lastW=slot.clientWidth;
  if(window.ResizeObserver){
   new ResizeObserver(()=>{
    const w=slot.clientWidth;
    if(w!==lastW){lastW=w;fit(f)}
   }).observe(slot);
  }
  // Les images et les polices peuvent changer la hauteur après le chargement.
  d.querySelectorAll('img').forEach(im=>{if(!im.complete)im.addEventListener('load',()=>fit(f))});
  d.fonts?.ready?.then(()=>fit(f));
 },{once:true});
}

// À l’ouverture de la citation, le cadre est créé et mesuré alors qu’il est visible.
document.addEventListener('toggle',e=>{
 const d=e.target;
 if(d?.classList?.contains('mail-quote-html')&&d.open)mount(d.querySelector('.quote-slot'));
},true);
