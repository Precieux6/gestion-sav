// Citation d’origine d’un message reçu : courriel HTML affiché dans un cadre isolé, à la largeur de la bulle.
// Avant affichage, le HTML est nettoyé dans le navigateur : tailles de police, largeurs fixes, marges, retraits,
// flottants et blocs vides imposés par l’expéditeur sont retirés. Le cadre se recalcule à chaque changement de taille.
// Le cadre n’est créé qu’à l’ouverture de la citation.
import {esc} from './core.js';

// Propriétés de style qui fixent la mise en page ou la taille du texte de l’expéditeur : elles sont retirées.
// white-space n’est pas dans cette liste : il conserve les retours à la ligne des citations en texte brut.
const DROP_PROPS=new Set([
 'width','min-width','max-width','height','min-height','max-height',
 'position','float','left','right','overflow','overflow-x','overflow-y',
 'margin','margin-left','margin-right','padding','padding-left','padding-right','padding-top','padding-bottom',
 'text-indent','font-size','font','letter-spacing'
]);

// Balises dont les dimensions et l’alignement d’origine sont retirés.
const SIZED_TAGS=new Set(['TABLE','TD','TH','TR','IMG','DIV','COL','HR','SPAN','P','CENTER','FONT','SECTION','ARTICLE','H1','H2','H3','H4','H5','H6']);

const FRAME_CSS=`
html{margin:0;padding:0;background:#fff}
body{margin:0;padding:8px 10px;box-sizing:border-box;width:100%;max-width:100%;overflow-x:hidden;background:#fff;color:#222;font:14px/1.5 Arial,Helvetica,sans-serif;overflow-wrap:anywhere;word-break:break-word}
body *{box-sizing:border-box;max-width:100%!important;min-width:0!important;float:none!important}
body div,body p,body span,body td,body th,body center,body section,body article{margin-left:0!important;margin-right:0!important;padding-left:0!important;padding-right:0!important}
table{width:100%!important;border-collapse:collapse}
td,th{width:auto!important;vertical-align:top}
a{color:#1a6fb5}
img{max-width:100%!important;height:auto!important}
pre,code{white-space:pre-wrap!important;overflow-wrap:anywhere}
`;

const frameDoc=body=>`<!doctype html><html lang="fr"><head><meta charset="utf-8"><base target="_blank"><style>${FRAME_CSS}</style></head><body>${body}</body></html>`;

// Retire les propriétés de style qui fixent la largeur, la hauteur, les retraits ou la taille du texte.
// Le reste (couleur, gras, italique, soulignement, alignement, bordures, retours à la ligne) est conservé.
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
// ici on retire ce qui fixe la mise en page sur petit écran.
export function cleanFrameHtml(h){
 const doc=new DOMParser().parseFromString(`<body>${String(h??'')}</body>`,'text/html');
 const root=doc.body;

 root.querySelectorAll('*').forEach(el=>{
  const tag=el.tagName;
  if(SIZED_TAGS.has(tag)){
   for(const a of ['width','height','align','valign','bgcolor','size','face','cellpadding','cellspacing','border'])el.removeAttribute(a);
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
// Repli : si le contenu n’est pas encore mesurable (cadre replié ou document vide), une hauteur minimale est gardée.
const MIN_FRAME=60;
function fit(f){
 const d=f.contentDocument;
 if(!d||!d.body)return;
 f.style.height='0px';
 const h=Math.max(d.documentElement.scrollHeight,d.body.scrollHeight,MIN_FRAME);
 f.style.height=(h+4)+'px';
}

// Mesure répétée sur plusieurs images d’une même frame : après le premier passage, puis à 150 ms et 600 ms,
// pour rattraper les polices et les mises en page qui se stabilisent après le chargement.
function fitSoon(f){
 fit(f);
 setTimeout(()=>fit(f),150);
 setTimeout(()=>fit(f),600);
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
  fitSoon(f);
  // La hauteur suit le contenu : changement de largeur de l’écran, images chargées, polices.
  if(window.ResizeObserver)new ResizeObserver(()=>fit(f)).observe(d.body);
  d.querySelectorAll('img').forEach(im=>{if(!im.complete)im.addEventListener('load',()=>fit(f))});
  d.fonts?.ready?.then(()=>fit(f));
 },{once:true});
}

// Au changement d’orientation ou de taille de fenêtre, les cadres ouverts sont remesurés.
window.addEventListener('resize',()=>{
 document.querySelectorAll('.quote-frame').forEach(f=>{if(f.contentDocument?.body)fit(f)});
});

// À l’ouverture de la citation, le cadre est créé et mesuré alors qu’il est visible.
// Le contenu étant alors affiché, la mesure est juste dès le premier passage.
document.addEventListener('toggle',e=>{
 const d=e.target;
 if(d?.classList?.contains('mail-quote-html')&&d.open){
  const slot=d.querySelector('.quote-slot');
  mount(slot);
  // Cadre déjà créé et replié puis rouvert : on le remesure, la largeur a pu changer.
  const f=slot?.querySelector('.quote-frame');
  if(f&&f.contentDocument?.body)fitSoon(f);
 }
},true);
