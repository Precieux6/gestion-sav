// Citation d’origine d’un message reçu : courriel HTML affiché dans un cadre isolé, à la largeur de la bulle.
// Avant affichage, le HTML est nettoyé dans le navigateur : largeurs et hauteurs fixes, marges horizontales,
// retraits empilés et blocs vides imposés par l’expéditeur sont retirés. Le cadre se recalcule à chaque changement de taille.
// Le cadre n’est créé qu’à l’ouverture de la citation.
import {esc} from './core.js';

// Propriétés de style qui fixent la mise en page de l’expéditeur : elles sont retirées.
const DROP_PROPS=new Set([
 'width','min-width','max-width','height','min-height','max-height',
 'position','float','left','right','overflow','overflow-x','overflow-y','white-space',
 'margin-left','margin-right','padding-left','padding-right','text-indent'
]);

// Balises dont les dimensions et l’alignement d’origine sont retirés.
const SIZED_TAGS=new Set(['TABLE','TD','TH','TR','IMG','DIV','COL','HR','SPAN','P']);

const FRAME_CSS=`
html{margin:0;padding:0;background:#fff}
body{margin:0;padding:12px 14px;box-sizing:border-box;width:100%;max-width:100%;overflow-x:auto;background:#fff;color:#222;font:14px/1.5 Arial,Helvetica,sans-serif;overflow-wrap:anywhere;word-break:break-word}
a{color:#1a6fb5}
img,video,iframe{max-width:100%!important;height:auto!important}
table{max-width:100%!important;width:auto!important;border-collapse:collapse}
td,th{max-width:100%}
pre,code{white-space:pre-wrap!important;overflow-wrap:anywhere}
`;

const frameDoc=body=>`<!doctype html><html lang="fr"><head><meta charset="utf-8"><base target="_blank"><style>${FRAME_CSS}</style></head><body>${body}</body></html>`;

// Retire les propriétés de style qui fixent la largeur, la hauteur ou les retraits. Le reste est conservé.
function cleanStyle(style){
 return String(style||'').split(';')
  .map(d=>{
   const i=d.indexOf(':');
   if(i<0)return '';
   const k=d.slice(0,i).trim().toLowerCase();
   const v=d.slice(i+1).trim();
   if(!k||!v||DROP_PROPS.has(k)||/url\(|expression|javascript/i.test(v))return '';
   return `${k}:${v}`;
  })
  .filter(Boolean)
  .join(';');
}

// Nettoyage du HTML d’une citation pour l’affichage dans le cadre. Le HTML est déjà filtré côté serveur (liste blanche) ;
// ici on ne fait que retirer ce qui fixe la mise en page.
export function cleanFrameHtml(h){
 const doc=new DOMParser().parseFromString(`<body>${String(h??'')}</body>`,'text/html');
 const root=doc.body;

 root.querySelectorAll('*').forEach(el=>{
  const tag=el.tagName;
  if(SIZED_TAGS.has(tag)){
   for(const a of ['width','height','align','valign','bgcolor'])el.removeAttribute(a);
  }
  let st=cleanStyle(el.getAttribute('style'));
  // Citation imbriquée : retrait réduit et fixe, au lieu de marges qui s’additionnent.
  if(tag==='BLOCKQUOTE')st+=(st?';':'')+'margin:0 0 0 6px;padding:0 0 0 10px;border-left:2px solid #ccc';
  if(st)el.setAttribute('style',st);
  else el.removeAttribute('style');
 });

 // Blocs vides (espaces imposés par l’expéditeur) : retirés pour éviter le vide en haut de la citation.
 root.querySelectorAll('div,p,span,u,b,i,font').forEach(el=>{
  if(!el.textContent.trim()&&!el.querySelector('img,table,hr'))el.remove();
 });

 return root.innerHTML;
}

// Bloc repliable : le HTML du courriel est gardé en attribut, le cadre lui-même n’existe qu’à l’ouverture.
export function quoteFrame(h){
 return `<details class="mail-quote-html"><summary>Afficher le message cité</summary><div class="quote-slot" data-body="${esc(h)}"></div></details>`;
}

// Hauteur du cadre égale à celle de son contenu. La hauteur est remise à zéro avant la mesure,
// sinon scrollHeight ne descend jamais sous la hauteur courante du cadre.
function fit(f){
 const d=f.contentDocument;
 if(!d||!d.body)return;
 f.style.height='0px';
 const h=Math.max(d.documentElement.scrollHeight,d.body.scrollHeight);
 f.style.height=(h+4)+'px';
}

function mount(slot){
 if(!slot||slot.firstElementChild)return;
 const f=document.createElement('iframe');
 f.className='quote-frame';
 f.title='Message cité';
 f.setAttribute('sandbox','allow-same-origin allow-popups allow-popups-to-escape-sandbox');
 f.srcdoc=frameDoc(cleanFrameHtml(slot.dataset.body||''));
 slot.appendChild(f);
 f.addEventListener('load',()=>{
  const d=f.contentDocument;
  if(!d||!d.body)return;
  fit(f);
  // La hauteur suit le contenu : changement de largeur de l’écran, images chargées, polices.
  if(window.ResizeObserver)new ResizeObserver(()=>fit(f)).observe(d.body);
  d.querySelectorAll('img').forEach(im=>{if(!im.complete)im.addEventListener('load',()=>fit(f))});
  d.fonts?.ready?.then(()=>fit(f));
 },{once:true});
}

// À l’ouverture de la citation, le cadre est créé et mesuré alors qu’il est visible.
document.addEventListener('toggle',e=>{
 const d=e.target;
 if(d?.classList?.contains('mail-quote-html')&&d.open)mount(d.querySelector('.quote-slot'));
},true);
