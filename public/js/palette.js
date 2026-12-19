// Palette Ctrl+K : recherche rapide de tickets, clients, macros et pages, navigation au clavier.
// Aucun contenu de message n’est affiché ni recherché : seulement le numéro, le nom, l’adresse, l’objet et le nom des macros.
import {esc,S,api,reg,go,isOwner,NAV,motionMs} from './core.js';

const DEBOUNCE=150;
const LEAVE=160; // durée de la fermeture animée, en millisecondes
const EMPTY={tickets:[],clients:[],macros:[]};

// Styles de la palette : ajoutés une seule fois, avec les variables du thème.
const css=document.createElement('style');
css.textContent=`
.pal-root{position:fixed;inset:0;z-index:60;display:flex;align-items:flex-start;justify-content:center;padding:10vh 16px 16px}
.pal-root[hidden]{display:none}
.pal-back{position:absolute;inset:0;background:rgba(59,42,32,.35);animation:palFade .18s ease both}
.pal-box{position:relative;width:min(640px,100%);max-height:70vh;display:flex;flex-direction:column;background:var(--card);border:.5px solid var(--line);border-radius:14px;box-shadow:0 24px 60px -20px rgba(59,42,32,.6);overflow:hidden;animation:palIn .18s ease both}
.pal-root.is-leaving .pal-back{animation:palFadeOut ${LEAVE}ms ease both}
.pal-root.is-leaving .pal-box{animation:palOut ${LEAVE}ms ease both}
.pal-in{width:100%;border:0;border-bottom:.5px solid var(--line);border-radius:0;padding:14px 16px;font-size:16px;background:transparent}
.pal-in:focus{outline:none}
.pal-list{overflow:auto;padding:6px;min-height:0}
.pal-group{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--m);padding:10px 10px 4px}
.pal-item{display:flex;flex-direction:column;align-items:flex-start;width:100%;text-align:left;background:transparent;color:var(--tx);border:.5px solid transparent;border-radius:10px;padding:9px 10px;cursor:pointer;white-space:normal;transition:background .15s ease,border-color .15s ease}
.pal-item:hover:not(:disabled){transform:none;filter:none;background:var(--card2)}
.pal-item.on{background:var(--card2);border-color:var(--or)}
.pal-sub{font-size:12px;color:var(--m);overflow-wrap:anywhere}
.pal-msg{padding:16px;color:var(--m);font-size:13px;margin:0}
.pal-foot{margin:0;padding:8px 14px;font-size:11px;color:var(--m);border-top:.5px solid var(--line)}
.pal-root kbd{font:inherit;font-size:11px;border:.5px solid var(--line);border-radius:4px;padding:0 4px;background:var(--card2)}
@keyframes palIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
@keyframes palOut{from{opacity:1;transform:none}to{opacity:0;transform:translateY(-6px)}}
@keyframes palFade{from{opacity:0}to{opacity:1}}
@keyframes palFadeOut{from{opacity:1}to{opacity:0}}
@media (prefers-reduced-motion:reduce){.pal-box,.pal-back{animation:none!important}}
`;
document.head.appendChild(css);

let root=null,input=null,list=null,opener=null;
let term='',timer=null,seq=0,loading=false,remote=EMPTY;
let items=[],active=0;
let leaveT=null; // minuterie de la fermeture animée ; null hors fermeture

// Pages accessibles au rôle courant, filtrées par le libellé saisi.
function pagesMatching(t){
 const owner=isOwner(),needle=t.toLowerCase();
 return NAV.filter(([,,own])=>owner||!own)
  .filter(([,label])=>!needle||label.toLowerCase().includes(needle))
  .map(([view,label])=>({group:'Pages',label,sub:'',run:()=>{close();go(view)}}));
}

// Ouvre le ticket par son identifiant. Aucun nom ni objet n’est transmis par ce chemin.
const openTicket=id=>{close();go('ticket',{tid:id})};

// Recherche un client : la liste des tickets est filtrée sur son adresse.
const openClient=email=>{
 close();
 S.q=email;S.tab='';S.status='Tous';S.owner='';
 go('tickets');
};

// Une macro ouvre la page Macros pour le propriétaire, la base de connaissances pour les agents (lecture seule).
const openMacro=()=>{close();go(isOwner()?'macros':'connaissance')};

function tk(x){
 return x.sensitive
  ?{group:'Tickets',label:`Ticket sensible #${x.number}`,sub:'Contenu masqué',run:()=>openTicket(x.id)}
  :{group:'Tickets',label:`${x.customer_name||x.customer_email} · #${x.number}`,sub:[x.subject,x.status].filter(Boolean).join(' · '),run:()=>openTicket(x.id)};
}
const cl=c=>({group:'Clients',label:c.name||c.email,sub:c.email,run:()=>openClient(c.email)});
const mc=m=>({group:'Macros',label:m.name,sub:m.shortcut?'/'+m.shortcut:'',run:openMacro});

// Liste plate : tickets, clients, macros, puis pages. Les pages sont toujours proposées (filtrées par la saisie).
function build(){
 items=[
  ...remote.tickets.map(tk),
  ...remote.clients.map(cl),
  ...remote.macros.map(mc),
  ...pagesMatching(term)
 ];
 if(active>=items.length)active=Math.max(0,items.length-1);
}

function render(){
 const rows=[];let last=null;
 items.forEach((it,i)=>{
  if(it.group!==last){rows.push(`<div class="pal-group">${esc(it.group)}</div>`);last=it.group}
  rows.push(`<button type="button" class="pal-item${i===active?' on':''}" id="pal-o-${i}" role="option" tabindex="-1" aria-selected="${i===active}" data-pal-i="${i}">`+
   `<span>${esc(it.label)}</span>${it.sub?`<span class="pal-sub">${esc(it.sub)}</span>`:''}</button>`);
 });
 const msg=loading?'Recherche…':term.length>=2?'Aucun résultat.':'Tapez au moins 2 caractères, ou choisissez une page.';
 list.innerHTML=rows.join('')||`<p class="pal-msg">${msg}</p>`;
 input.setAttribute('aria-activedescendant',items.length?`pal-o-${active}`:'');
 list.querySelector('.pal-item.on')?.scrollIntoView({block:'nearest'});
}

function move(d){
 if(!items.length)return;
 active=(active+d+items.length)%items.length;
 render();
}

// Ouverte et non en cours de fermeture.
const isOpen=()=>!!root&&!root.hidden&&leaveT===null;

// Retire la palette du rendu, sans animation (utilisé en fin de fermeture ou pour une réouverture immédiate).
function finish(){
 clearTimeout(leaveT);leaveT=null;
 if(root){root.hidden=true;root.classList.remove('is-leaving')}
}

function ensure(){
 if(root)return;
 root=document.createElement('div');
 root.id='palette';
 root.className='pal-root';
 root.hidden=true;
 root.innerHTML=`<div class="pal-back" data-pal="close"></div>
<div class="pal-box" role="dialog" aria-modal="true" aria-label="Recherche rapide">
 <input id="pal-in" class="pal-in" type="search" placeholder="Ticket, client, macro ou page…" autocomplete="off"
  role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list">
 <div id="pal-list" class="pal-list" role="listbox"></div>
 <p class="pal-foot">↑ ↓ pour naviguer · Entrée pour ouvrir · Échap pour fermer</p>
</div>`;
 document.body.appendChild(root);
 input=root.querySelector('#pal-in');
 list=root.querySelector('#pal-list');

 input.addEventListener('input',onInput);
 // Les touches sont écoutées sur la racine : elles restent actives tant que la palette est ouverte.
 root.addEventListener('keydown',e=>{
  if(e.key==='ArrowDown'){e.preventDefault();move(1)}
  else if(e.key==='ArrowUp'){e.preventDefault();move(-1)}
  else if(e.key==='Enter'){e.preventDefault();items[active]?.run()}
  else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}
  // Le focus reste dans la palette : Tab ne sort pas de la saisie.
  else if(e.key==='Tab'){e.preventDefault()}
 });
 root.addEventListener('click',e=>{
  if(e.target.closest('[data-pal="close"]')){close();return}
  const b=e.target.closest('[data-pal-i]');
  if(b)items[Number(b.dataset.palI)]?.run();
 });
}

function open(){
 ensure();
 // Réouverture pendant la fermeture : on termine la fermeture d’abord, puis on ouvre normalement.
 if(leaveT!==null)finish();
 if(isOpen())return;
 opener=document.activeElement;
 root.hidden=false;
 input.value='';term='';active=0;loading=false;remote=EMPTY;
 build();render();
 input.focus();
}

// Fermeture animée : la palette reste dans le rendu le temps de l’animation, puis se retire.
function close(){
 if(!isOpen())return;
 clearTimeout(timer);
 seq++;
 loading=false;
 root.classList.add('is-leaving');
 leaveT=setTimeout(finish,motionMs(LEAVE));
 if(opener?.isConnected)opener.focus();
}

// Recherche distante avec délai : une réponse périmée (saisie depuis) est ignorée.
function onInput(){
 term=input.value.trim().slice(0,80);
 active=0;
 clearTimeout(timer);
 if(term.length<2){
  seq++;loading=false;remote=EMPTY;
  build();render();
  return;
 }
 loading=true;
 build();render();
 const mine=++seq;
 timer=setTimeout(async()=>{
  try{
   const d=await api(`team?view=palette&q=${encodeURIComponent(term)}`);
   if(mine!==seq)return;
   remote={tickets:d.tickets||[],clients:d.clients||[],macros:d.macros||[]};
  }catch{
   if(mine!==seq)return;
   remote=EMPTY;
  }
  loading=false;
  build();render();
 },DEBOUNCE);
}

// Ctrl+K (ou Cmd+K) et le bouton de la barre : ouvre, ou ferme si la palette est déjà ouverte.
reg.act.palette=()=>{isOpen()?close():open()};
