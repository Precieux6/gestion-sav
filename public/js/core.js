// Noyau : état, appels API, navigation, rendu et délégation des actions.
export const $=(s,r=document)=>r.querySelector(s);
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const fmtDate=d=>d?new Date(d).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
export const ago=m=>m<60?`${m} min`:m<1440?`${Math.round(m/60)} h`:`${Math.round(m/1440)} j`;
export const STAT=['Nouveau','Brouillon prêt','Envoyé','Résolu','Transmis à l’administrateur'];
export const TABS=[['ordinaire','Ticket ordinaire'],['sensible','Ticket sensible'],['acces','Accès aux formations'],['webinaire','Webinaires'],['spam','Démarchage / spam']];
// [vue, libellé, réservée au propriétaire]
export const NAV=[['dash','Tableau de bord',0],['tickets','Tickets',0],['archives','Archives',0],['relances','Relances',0],['etiq','Étiquettes',0],['demandes','Demandes de l’équipe',1],['equipe','Équipe',1],['connexions','Connexions',1],['dispo','Disponibilité',0],['macros','Macros',1],['perf','Performance',1],['stats','Statistiques',1],['ameliore','Améliorations',1],['retention','Conservation',1],['journal','Journal',0]];
export const NOTIFY=[['urgent','Ticket urgent'],['sensitive','Ticket sensible reçu'],['created','Nouveau ticket reçu (tous les membres)'],['late','Ticket en retard'],['absent','Agent absent avec tickets en attente']];
export const LB_LINK='https://formation-elearning.learnybox.com/app/crm/';
// Délai avant l’envoi effectif d’un message, en secondes. Pendant ce délai, l’envoi peut être annulé.
export const SEND_DELAY=60;

export const S={me:null,sv:null,ws:null,cfg:{},view:'dash',tid:null,tab:'ordinaire',status:'Tous',owner:'',q:'',msg:'',ok:true,reveal:false,editMacro:null,ticket:null,undo:null,photo:null,prevOpen:false,info:'',delCode:'',archive:'',fmt:false,hopen:{}};
export const reg={views:{},act:{},chg:{},toLogin:()=>{}};
const HIST=[];

export async function api(path,o={}){
 const method=o.method||(o.body!==undefined?'POST':'GET');
 const r=await fetch('/api/'+path,{method,credentials:'same-origin',headers:{'content-type':'application/json'},body:o.body!==undefined?JSON.stringify(o.body):undefined});
 const isJson=(r.headers.get('content-type')||'').includes('application/json');
 const j=isJson?await r.json():{};
 if(!r.ok){const e=new Error(j.error||'Erreur '+r.status);e.status=r.status;e.code=j.code;e.owner=j.owner;throw e}
 return j;
}
export const isOwner=()=>S.me?.role==='owner';
export const say=(t,ok=true)=>{S.msg=t;S.ok=ok};
export const kc=(a,attrs,label,v)=>`<button class="kc" data-a="${a}" ${attrs}><span>${label}</span><b>${v}</b></button>`;

// Rend le cadre (menu et barre) une seule fois quand l’utilisateur est connecté.
export function draw(html){$('#app').innerHTML=S.me?shell(html):html}

// Carte d’identité : nom, rôle, espace actif, propriétaire, et sélecteur des espaces de travail.
function idCard(){
 const ws=S.ws||{current:S.me.sid,items:[]};
 const cur=ws.items.find(i=>i.sid===ws.current)||{name:S.sv?.name||'',owner:''};
 const initials=[S.me.name,S.me.surname].filter(Boolean).map(s=>s[0]).join('').toUpperCase().slice(0,2)||'?';
 const avatar=S.me.photo?`<img class="id-av" src="${esc(S.me.photo)}" alt="">`:`<span class="id-av id-ini">${esc(initials)}</span>`;
 const opts=(ws.items.length?ws.items:[{sid:ws.current,name:cur.name}]).map(i=>`<option value="${esc(i.sid)}" ${i.sid===ws.current?'selected':''}>${esc(i.name)}</option>`).join('');
 return `<div class="idcard">
  <button class="id-head" data-a="profile">${avatar}<span class="id-txt"><span class="id-name">${esc(S.me.name)} ${esc(S.me.surname||'')}</span><span class="id-role">${isOwner()?'Propriétaire':'Agent SAV'}</span></span></button>
  <p class="id-meta">Espace : <b>${esc(cur.name)}</b></p>
  <p class="id-meta">Propriétaire : <b>${esc(cur.owner||'—')}</b></p>
  <label class="ws-lab" for="wsSel">Espace de travail</label>
  <select id="wsSel" class="ws-sel" data-c="workspace">${opts}</select>
 </div>`;
}

// Cadre de l’application : menu fixe sur ordinateur, tiroir sur tablette et téléphone.
function shell(body){
 const adm=isOwner();
 const nav=NAV.filter(n=>adm||!n[2]).map(([v,l])=>`<button class="${S.view===v||(S.view==='ticket'&&v==='tickets')?'on':''}" data-a="go" data-v="${v}">${l}</button>`).join('');
 const left=S.undo?Math.max(0,Math.ceil((S.undo.until-Date.now())/1000)):0;
 const undo=S.undo?`<div class="notice">Envoi dans <span id="undo-s">${left}</span> s… <button class="g" data-a="undo">Annuler l’envoi et modifier</button></div>`:'';
 return `<div class="app">
 <aside id="side" aria-label="Menu">
  <div class="brand">SAV · Votre espace</div>
  ${idCard()}
  <nav class="nav">${nav}</nav>
  <div class="grow"></div>
  <p class="fine">${adm?'Propriétaire (chef du service)':'Agent SAV'} · ${esc(S.sv?.name||'')}</p>
  <button class="g" data-a="logout">Se déconnecter</button>
 </aside>
 <div class="scrim" data-a="menuClose"></div>
 <div class="main">
  <header class="mobbar">
   <button class="g menu-btn" data-a="menu" aria-label="Ouvrir le menu">☰</button>
   <span class="brand">SAV · Votre espace</span>
  </header>
  <div class="top">${HIST.length?'<button class="g" data-a="back">← Retour</button>':''}<input id="gs" placeholder="Recherche globale (Ctrl+K)" value="${esc(S.q)}" data-c="gsearch"><button class="g" data-a="theme" title="Mode sombre / clair">🌓</button></div>
  <div class="wrap${S.view==='ticket'?' wide':''}">${undo}${body}</div>
 </div>
</div>`;
}

export function go(v,o={}){
 const tid=o.tid??null;
 if(!o.noPush&&(S.view!==v||S.tid!==tid))HIST.push({view:S.view,tid:S.tid});
 S.view=v;S.tid=tid;S.msg='';S.reveal=false;S.editMacro=null;S.prevOpen=false;
 if(v==='archives')S.archive='';
 return load();
}
export function back(){
 const p=HIST.pop();
 if(!p)return go(isOwner()?'dash':'tickets',{noPush:true});
 S.view=p.view;S.tid=p.tid;S.msg='';S.reveal=false;S.prevOpen=false;
 return load();
}
export function resetHistory(){HIST.length=0}

export async function load(){
 if(!S.me)return reg.toLogin();
 // Liste des espaces de travail de l’adresse, rechargée après chaque changement d’espace.
 if(!S.ws)S.ws=await api('auth?action=workspaces').catch(()=>null);
 const view=reg.views[S.view];
 if(!view){S.view=isOwner()?'dash':'tickets';return load()}
 try{draw(await view())}
 catch(e){
  if(e.status===401){S.me=null;S.ws=null;return reg.toLogin()}
  // Une seule passe de rendu : draw() ajoute le cadre, on ne le rajoute pas ici.
  draw(`<div class="card"><p class="ko">${esc(e.message)}</p></div>`);
 }
}
export async function refreshMe(){S.me=await api('auth?action=me')}

export const openModal=h=>{$('#modal').innerHTML=`<div class="overlay">${h}</div>`};
export const closeModal=()=>{$('#modal').innerHTML=''};
export function download(name,text,type='application/json'){
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;a.click();
}

// Notification éphémère : confirme une action réussie ou signale une erreur.
export function toast(text,ok=true){
 let w=document.getElementById('toasts');
 if(!w){w=document.createElement('div');w.id='toasts';w.className='toast-wrap';document.body.appendChild(w)}
 const t=document.createElement('div');
 t.className='toast'+(ok?'':' ko');t.setAttribute('role','status');t.textContent=text;
 w.appendChild(t);
 setTimeout(()=>t.remove(),ok?3500:6000);
}

// Compte à rebours de l’envoi différé : seul le chiffre est mis à jour, le texte saisi reste intact.
setInterval(()=>{
 const el=$('#undo-s');
 if(el&&S.undo)el.textContent=Math.max(0,Math.ceil((S.undo.until-Date.now())/1000));
},500);
// Quitter la page pendant un envoi en attente demande une confirmation : l’envoi serait sinon annulé.
window.addEventListener('beforeunload',e=>{if(S.undo){e.preventDefault();e.returnValue=''}});

// Tiroir du menu (tablette et téléphone) : ouverture, fermeture.
const setMenu=open=>document.querySelector('.app')?.classList.toggle('menu-open',open);

reg.act.go=el=>go(el.dataset.v);
reg.act.back=()=>back();
reg.act.menu=()=>{const app=document.querySelector('.app');if(app)app.classList.toggle('menu-open')};
reg.act.menuClose=()=>setMenu(false);
reg.act.theme=()=>{const r=document.documentElement,dark=r.dataset.theme!=='dark';r.dataset.theme=dark?'dark':'light';try{localStorage.setItem('sav-theme',r.dataset.theme)}catch{}};
reg.act.info=el=>{S.info=S.info===el.dataset.k?'':el.dataset.k;return load()};

// Changement d’espace de travail : même adresse, autre rattachement. Refusé si un envoi est en attente.
reg.chg.workspace=async el=>{
 if(S.undo){say('Un envoi est en attente : attendez la fin avant de changer d’espace.',false);return load()}
 await api('auth?action=switch',{body:{sid:el.value}});
 S.me=await api('auth?action=me');
 const t=await api('team');
 S.sv={name:t.service.name};
 S.ws=null;S.view=S.me.role==='owner'?'dash':'tickets';S.tid=null;S.q='';
 resetHistory();
 say('Espace : '+t.service.name+'.');
 return load();
};

// Chaque clic sur une action donne un retour immédiat : le bouton est occupé pendant la requête,
// puis une notification confirme le résultat ou signale l’erreur.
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
 if(e.key==='Escape'&&document.querySelector('.app.menu-open')){setMenu(false);return}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){const g=$('#gs');if(g){e.preventDefault();g.focus()}}
});
