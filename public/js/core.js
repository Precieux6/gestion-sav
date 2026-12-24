// Noyau : état, appels API, navigation, rendu et délégation des actions.
import {cssFor} from './theme.js';

export const $=(s,r=document)=>r.querySelector(s);
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const fmtDate=d=>d?new Date(d).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
export const ago=m=>m<60?`${m} min`:m<1440?`${Math.round(m/60)} h`:`${Math.round(m/1440)} j`;
export const STAT=['Nouveau','Brouillon prêt','Envoyé','Résolu','Transmis à l’administrateur'];
export const TABS=[['ordinaire','Ticket ordinaire'],['sensible','Ticket sensible'],['acces','Accès aux formations'],['webinaire','Webinaires'],['spam','Démarchage / spam']];

// [vue, libellé, réservée au propriétaire]
// Toutes les rubriques sont déclarées ici, dans l’ordre d’affichage. Les modules qui les ajoutaient
// eux-mêmes (connaissance, transferts, notifications, desabonn) ne sont plus nécessaires : leur garde les ignore.
export const NAV=[
 ['dash','Tableau de bord',0],
 ['tickets','Tickets',0],
 ['archives','Archives',0],
 ['relances','Relances',0],
 ['etiq','Étiquettes',0],
 ['demandes','Demandes de l’équipe',1],
 ['equipe','Équipe',1],
 ['connexions','Connexions',1],
 ['dispo','Disponibilité',0],
 ['signature','Ma signature',0],
 ['macros','Macros',1],
 ['perf','Performance',1],
 ['stats','Statistiques',1],
 ['ameliore','Améliorations',1],
 ['retention','Conservation',1],
 ['connaissance','Base de connaissances',0],
 ['transferts','Sauvegarde des macros',1],
 ['notifications','Notifications mobiles',0],
 ['desabonn','Liste de suppression',0],
 ['journal','Journal',0]
];
export const NOTIFY=[['urgent','Ticket urgent'],['sensitive','Ticket sensible reçu'],['created','Nouveau ticket reçu (tous les membres)'],['late','Ticket en retard'],['absent','Agent absent avec tickets en attente']];
export const LB_LINK='https://formation-elearning.learnybox.com/app/crm/';
// Délai avant l’envoi effectif d’un message, en secondes. Doit rester identique à api/tickets.js.
export const SEND_DELAY=30;

// Durée de vie du cache de la liste des espaces de travail (en millisecondes).
const WS_TTL=30000;

// Durée d’une animation de fermeture, en millisecondes. Nulle si l’utilisateur demande de réduire les animations.
export const motionMs=ms=>matchMedia('(prefers-reduced-motion: reduce)').matches?0:ms;

// menu : état du tiroir mobile, conservé d’un rendu à l’autre.
// themeSid : identifiant de l’espace dont l’apparence est appliquée ; logoUrl : adresse du logo de l’équipe, ou null.
// counts : derniers compteurs connus (rafraîchis par refresh.js), affichés dès le rendu du menu.
// wsAt : moment où la liste des espaces de travail a été lue pour la dernière fois.
// category : famille de demandes active (filtre posé depuis le tableau de bord), vide si aucun.
export const S={me:null,sv:null,ws:null,wsAt:0,cfg:{},view:'dash',tid:null,tab:'ordinaire',status:'Tous',owner:'',q:'',category:'',msg:'',ok:true,reveal:false,editMacro:null,ticket:null,undo:null,photo:null,prevOpen:false,info:'',delCode:'',archive:'',fmt:false,hopen:{},menu:false,themeSid:null,logoUrl:null,counts:{open:'',waiting:'',reminders:''}};
export const reg={views:{},act:{},chg:{},toLogin:()=>{}};
const HIST=[];

export async function api(path,o={}){
 const method=o.method||(o.body!==undefined?'POST':'GET');
 const r=await fetch('/api/'+path,{method,credentials:'same-origin',headers:{'content-type':'application/json'},body:o.body!==undefined?JSON.stringify(o.body):undefined});
 const isJson=(r.headers.get('content-type')||'').includes('application/json');
 const j=isJson?await r.json():{};
 if(!r.ok){
  const e=new Error(j.error||(isJson?'Erreur '+r.status:'Le serveur n’a pas pu répondre (erreur '+r.status+'). Réessayez, ou prévenez l’éditeur si le problème persiste.'));
  e.status=r.status;e.code=j.code;e.owner=j.owner;throw e;
 }
 return j;
}
export const isOwner=()=>S.me?.role==='owner';
export const say=(t,ok=true)=>{S.msg=t;S.ok=ok};
export const kc=(a,attrs,label,v)=>`<button class="kc" data-a="${a}" ${attrs}><span>${label}</span><b>${v}</b></button>`;

// Applique l’apparence de l’équipe : variables CSS (clair et sombre) et logo.
// Sans réglage, rien n’est ajouté : app.css reste la référence. Sans thème (déconnexion), l’apparence par défaut revient.
const THEME_EL='team-theme';
export function applyTheme(theme,logo){
 let el=document.getElementById(THEME_EL);
 if(theme?.customized){
  if(!el){el=document.createElement('style');el.id=THEME_EL;document.head.appendChild(el)}
  el.textContent=cssFor(theme.values);
 }else el?.remove();
 S.logoUrl=logo?`/api/team?view=logo&v=${encodeURIComponent(logo.v)}`:null;
}

// Charge l’apparence de l’espace courant. Une erreur ne bloque pas l’application : l’apparence par défaut reste en place.
async function applyLook(){
 try{
  const t=await api('team');
  S.themeSid=S.me.sid;
  applyTheme(t.theme,t.logo);
 }catch{}
}

// En-tête : logo de l’équipe s’il existe, sinon le nom de la plateforme.
const brandHtml=()=>S.logoUrl
 ?`<img class="team-logo" src="${esc(S.logoUrl)}" alt="${esc(S.sv?.name||'Logo de l’équipe')}" style="display:block;height:34px;max-width:180px;object-fit:contain">`
 :'SAV · Votre espace';

// Compteur affiché dans le menu : vide tant qu’aucune valeur n’est connue. Le nombre est mis à jour par refresh.js.
const badge=key=>`<span class="nav-cnt" data-cnt="${key}">${esc(S.counts[key]??'')}</span>`;

// Rend le cadre (menu et barre) une seule fois quand l’utilisateur est connecté.
export function draw(html){$('#app').innerHTML=S.me?shell(html):html}

// Valeur utilisable d’un champ de profil. Un champ qui contient une adresse e-mail (par erreur) est ignoré.
const cleanField=v=>{const t=String(v??'').trim();return t.includes('@')?'':t};

// Nom affiché : une seule forme, sans doublon, sans adresse e-mail.
function displayName(){
 const n=cleanField(S.me.name),s=cleanField(S.me.surname);
 if(!s)return n;
 return n.toLowerCase().split(/\s+/).includes(s.toLowerCase())?n:`${n} ${s}`;
}

// Carte d’identité : Nom, Mail et Rôle sur une ligne chacun, puis le sélecteur d’espace.
function idCard(){
 const ws=S.ws||{current:S.me.sid,items:[]};
 const items=ws.items.length?ws.items:[{sid:ws.current||S.me.sid,name:S.sv?.name||''}];
 const cur=items.find(i=>i.sid===ws.current)||items[0];
 const initials=[displayName()].join(' ').split(/\s+/).filter(Boolean).map(s=>s[0]).join('').toUpperCase().slice(0,2)||'?';
 const avatar=S.me.photo?`<img class="id-av" src="${esc(S.me.photo)}" alt="">`:`<span class="id-av id-ini">${esc(initials)}</span>`;
 const name=displayName();
 const mail=String(S.me.email||'').toLowerCase();
 const role=isOwner()?'Propriétaire':'Agent SAV';
 const opts=items.map(i=>`<option value="${esc(i.sid)}" ${i.sid===cur.sid?'selected':''}>${esc(i.name)}</option>`).join('');
 return `<div class="idcard">
  <button class="id-head" data-a="profile">${avatar}<span class="id-txt">
   <span class="id-line"><span class="id-lab">Nom :</span> <span class="id-val" title="${esc(name)}">${esc(name)}</span></span>
   <span class="id-line"><span class="id-lab">Mail :</span> <span class="id-val" title="${esc(mail)}">${esc(mail)}</span></span>
   <span class="id-line"><span class="id-lab">Rôle :</span> <span class="id-val">${role}</span></span>
  </span></button>
  <label class="ws-lab" for="wsSel">Espace de travail</label>
  <select id="wsSel" class="ws-select" data-c="workspace"${items.length<2?' disabled':''}>${opts}</select>
 </div>`;
}

// Interrupteur du mode sombre : l’état reflète le thème courant. Le libellé est placé sous l’interrupteur.
function themeSwitch(){
 const dark=document.documentElement.dataset.theme==='dark';
 return `<div class="theme-switch">
  <button type="button" class="sw-track${dark?' on':''}" role="switch" aria-checked="${dark}" data-a="theme" aria-label="Mode sombre">
   <span class="sw-knob" aria-hidden="true"></span>
  </button>
  <span class="sw-label">Mode sombre</span>
 </div>`;
}

// Barre du haut : retour, recherche (occupe la largeur disponible) et interrupteur du mode sombre.
function topBar(){
 return `<div class="top">
  ${HIST.length?'<button class="g top-back" data-a="back">← Retour</button>':''}
  <button class="g pal-open" data-a="palette" aria-keyshortcuts="Control+K" title="Recherche rapide (Ctrl+K)">🔍 <span class="pal-txt">Rechercher, ouvrir…</span> <kbd>Ctrl K</kbd></button>
  ${themeSwitch()}
 </div>`;
}

// Cadre de l’application : menu fixe sur ordinateur, tiroir sur tablette et téléphone.
function shell(body){
 const adm=isOwner();
 // Les entrées « Tickets » et « Relances » portent un compteur visible à côté de leur libellé.
 const counted={tickets:badge('open'),relances:badge('reminders')};
 const nav=NAV.filter(n=>adm||!n[2]).map(([v,l])=>`<button class="${S.view===v||(S.view==='ticket'&&v==='tickets')?'on':''}" data-a="go" data-v="${v}">${l}${counted[v]||''}</button>`).join('');
 const left=S.undo?Math.max(0,Math.ceil((S.undo.until-Date.now())/1000)):0;
 const undo=S.undo?`<div class="notice">Envoi dans <span id="undo-s">${left}</span> s… <button class="g" data-a="undo">Annuler l’envoi et modifier</button></div>`:'';
 return `<div class="app${S.menu?' menu-open':''}">
 <aside id="side" aria-label="Menu">
  <div class="side-head"><div class="brand">${brandHtml()}</div><button class="g side-close" data-a="menuClose" aria-label="Fermer le menu" title="Fermer le menu">✕ Fermer</button></div>
  ${idCard()}
  <nav class="nav">${nav}</nav>
  <div class="grow"></div>
  <p class="fine">${adm?'Propriétaire (chef du service)':'Agent SAV'} · ${esc(S.sv?.name||'')}</p>
  <button class="g" data-a="logout">Se déconnecter</button>
 </aside>
 <div class="scrim" data-a="menuClose" aria-hidden="true"></div>
 <div class="main">
  <header class="mobbar">
   <button class="g menu-btn" data-a="menu" aria-label="Ouvrir le menu" aria-expanded="${S.menu?'true':'false'}">☰</button>
   <span class="brand">${brandHtml()}</span>
  </header>
  ${topBar()}
  <div class="wrap${S.view==='ticket'?' wide':''}">${undo}${body}</div>
 </div>
</div>`;
}

// Change l’état du tiroir et met à jour le cadre sans recharger la vue.
const setMenu=open=>{
 S.menu=!!open;
 const app=document.querySelector('.app');
 if(app)app.classList.toggle('menu-open',S.menu);
 document.querySelector('.menu-btn')?.setAttribute('aria-expanded',String(S.menu));
};

export function go(v,o={}){
 const tid=o.tid??null;
 if(!o.noPush&&(S.view!==v||S.tid!==tid))HIST.push({view:S.view,tid:S.tid});
 S.view=v;S.tid=tid;S.msg='';S.reveal=false;S.editMacro=null;S.prevOpen=false;S.menu=false;
 if(v==='archives')S.archive='';
 return load();
}
export function back(){
 const p=HIST.pop();
 S.menu=false;
 // Sans historique, le retour ramène au tableau de bord (vue par défaut).
 if(!p)return go('dash',{noPush:true});
 S.view=p.view;S.tid=p.tid;S.msg='';S.reveal=false;S.prevOpen=false;
 return load();
}
export function resetHistory(){HIST.length=0}

// Liste des espaces de travail : relue au plus toutes les 30 secondes, et à chaque changement d’espace.
// En cas d’échec du réseau, la dernière liste connue reste affichée.
async function loadWorkspaces(force=false){
 const fresh=!force&&S.ws&&Date.now()-S.wsAt<WS_TTL;
 if(fresh)return S.ws;
 const r=await api('auth?action=workspaces').catch(()=>null);
 if(r){S.ws=r;S.wsAt=Date.now()}
 return S.ws;
}

export async function load(){
 if(!S.me){applyTheme(null,null);S.themeSid=null;return reg.toLogin()}
 await loadWorkspaces();
 // L’apparence est rechargée à chaque changement d’espace (identifiant différent).
 if(S.themeSid!==S.me.sid)await applyLook();
 const view=reg.views[S.view];
 if(!view){S.view='dash';return load()}
 try{draw(await view())}
 catch(e){
  if(e.status===401){S.me=null;S.ws=null;S.wsAt=0;return reg.toLogin()}
  draw(`<div class="card"><p class="ko">${esc(e.message)}</p></div>`);
 }
}
export async function refreshMe(){S.me=await api('auth?action=me')}

// Fenêtres : ouverture immédiate ; fermeture animée, puis retrait du DOM après la durée de l’animation.
let modalTimer=null;
export const openModal=h=>{
 // Une fenêtre qui s’ouvre pendant une fermeture remplace celle-ci sans attendre.
 clearTimeout(modalTimer);modalTimer=null;
 $('#modal').innerHTML=`<div class="overlay">${h}</div>`;
};
export const closeModal=()=>{
 const ov=$('#modal .overlay');
 if(!ov){$('#modal').innerHTML='';return}
 // Fermeture déjà en cours : on ne relance pas l’animation.
 if(modalTimer)return;
 ov.classList.add('is-leaving');
 modalTimer=setTimeout(()=>{modalTimer=null;$('#modal').innerHTML=''},motionMs(160));
};

export function download(name,text,type='application/json'){
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;a.click();
}

export function toast(text,ok=true){
 let w=document.getElementById('toasts');
 if(!w){w=document.createElement('div');w.id='toasts';w.className='toast-wrap';document.body.appendChild(w)}
 const t=document.createElement('div');
 t.className='toast'+(ok?'':' ko');t.setAttribute('role','status');t.textContent=text;
 w.appendChild(t);
 setTimeout(()=>t.remove(),ok?3500:6000);
}

setInterval(()=>{
 const el=$('#undo-s');
 if(el&&S.undo)el.textContent=Math.max(0,Math.ceil((S.undo.until-Date.now())/1000));
},500);
window.addEventListener('beforeunload',e=>{if(S.undo){e.preventDefault();e.returnValue=''}});

const menuOpen=()=>!!S.menu;

// Clic sur « Tickets » dans le menu : le filtre famille est remis à zéro, la liste complète s’affiche.
reg.act.go=el=>{
 setMenu(false);
 if(el.dataset.v==='tickets')S.category='';
 return go(el.dataset.v);
};
reg.act.back=()=>back();
reg.act.menu=()=>{setMenu(!menuOpen());};
reg.act.menuClose=()=>{setMenu(false);};

// Bascule le mode sombre. Le nouvel état est mémorisé et l’interrupteur est mis à jour sur place.
reg.act.theme=()=>{
 const r=document.documentElement,dark=r.dataset.theme!=='dark';
 r.dataset.theme=dark?'dark':'light';
 try{localStorage.setItem('sav-theme',r.dataset.theme)}catch{}
 const sw=document.querySelector('.sw-track');
 if(sw){sw.classList.toggle('on',dark);sw.setAttribute('aria-checked',String(dark))}
};
reg.act.info=el=>{S.info=S.info===el.dataset.k?'':el.dataset.k;return load()};

// Changement d’espace de travail depuis le sélecteur.
reg.chg.workspace=async el=>{
 const sid=el.value;
 if(!sid||sid===S.me.sid)return load();
 if(S.undo){say('Un envoi est en attente : attendez la fin avant de changer d’espace.',false);return load()}
 await api('auth?action=switch',{body:{sid}});
 S.me=await api('auth?action=me');
 const t=await api('team');
 S.sv={name:t.service.name};
 // La liste est relue tout de suite : l’espace courant doit être marqué comme tel.
 S.ws=null;S.wsAt=0;
 S.view='dash';S.tid=null;S.q='';S.category='';S.menu=false;
 // Les compteurs de l’ancien espace ne doivent pas rester affichés.
 S.counts={open:'',waiting:'',reminders:''};
 resetHistory();
 say('Espace : '+t.service.name+'.');
 return load();
};

document.addEventListener('click',e=>{
 const el=e.target.closest('[data-a]');
 if(!el||el.disabled||el.dataset.busy)return;
 const f=reg.act[el.dataset.a];
 if(!f)return;
 e.preventDefault();
 el.dataset.busy='1';el.disabled=true;el.classList.add('is-busy');
 Promise.resolve().then(()=>f(el))
  .then(()=>{if(S.msg)toast(S.msg,S.ok);S.msg=''})
  .catch(err=>{toast(err.message,false);S.msg='';S.me?load():reg.toLogin()})
  .finally(()=>{delete el.dataset.busy;el.disabled=false;el.classList.remove('is-busy')});
});
document.addEventListener('change',e=>{
 const el=e.target,name=el.dataset?.c,f=name&&reg.chg[name];
 if(!f)return;
 Promise.resolve().then(()=>f(el)).catch(err=>{say(err.message,false);if(S.me)load()})
  .then(()=>{if(S.msg)toast(S.msg,S.ok);S.msg=''});
});
document.addEventListener('keydown',e=>{
 if(e.ctrlKey&&e.key==='Enter'&&$('#dr')){e.preventDefault();reg.act.send({});return}
 if(e.key==='Enter'&&e.target?.id==='lp'){reg.act.login({});return}
 if(e.key==='Escape'&&menuOpen()){setMenu(false);return}
 // Ctrl+K (ou Cmd+K) : ouvre ou ferme la palette de recherche rapide (défini dans palette.js).
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();reg.act.palette?.({})}
});
