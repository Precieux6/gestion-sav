// Brouillon hors ligne : copie locale chiffrée à chaque frappe, synchronisation avec le serveur, conflits signalés à l’agent.
// Règles : le texte n’est jamais écrit en clair sur l’appareil ; la clé AES-GCM est générée par le navigateur, non exportable,
// et rangée dans IndexedDB ; le serveur n’accepte une écriture que si la version du brouillon est celle que l’appareil connaît
// (champ base_rev) ; un conflit est présenté à l’agent, jamais résolu en silence.
import {S,api,reg,load,say,esc} from './core.js';

const DB_NAME='sav-offline',DB_VERSION=1;
const STORE='drafts',KEYS='keys',KEY_ID='draft-key';
const MAX_AGE_MS=7*24*3600*1000; // purge 7 jours après la dernière modification locale
const RETRY_MS=20000;            // nouvel essai tant qu’un brouillon attend le serveur
const NOTICE_FLAG='sav-offline-notice';

// Styles de l’encadré de conflit : ajoutés une seule fois, avec les variables du thème.
const css=document.createElement('style');
css.textContent='.off-banner{display:flex;flex-direction:column;gap:8px;margin-bottom:10px}.off-banner details{margin:0}.off-note{font-size:12px}';
document.head.appendChild(css);

// ---------- IndexedDB : chaque opération a sa propre transaction ----------
let dbP=null;
function openDb(){
 if(!dbP)dbP=new Promise((ok,ko)=>{
  if(!self.indexedDB||!self.crypto?.subtle)return ko(new Error('IndexedDB ou WebCrypto indisponible'));
  const r=indexedDB.open(DB_NAME,DB_VERSION);
  r.onupgradeneeded=()=>{const db=r.result;db.createObjectStore(STORE,{keyPath:'k'});db.createObjectStore(KEYS)};
  r.onsuccess=()=>ok(r.result);
  r.onerror=()=>ko(r.error);
 });
 return dbP;
}
async function run(store,mode,fn){
 const db=await openDb();
 return new Promise((ok,ko)=>{
  const t=db.transaction(store,mode);
  const r=fn(t.objectStore(store));
  t.oncomplete=()=>ok(r?r.result:undefined);
  t.onerror=()=>ko(t.error);
  t.onabort=()=>ko(t.error);
 });
}
const idbGet=(store,key)=>run(store,'readonly',s=>s.get(key));
const idbAll=store=>run(store,'readonly',s=>s.getAll());
const idbDelete=(store,key)=>run(store,'readwrite',s=>s.delete(key));
const idbPut=(store,v,key)=>run(store,'readwrite',s=>key===undefined?s.put(v):s.put(v,key));

// ---------- Clé et chiffrement ----------
let keyP=null;
const getKey=()=>keyP||(keyP=(async()=>{
 const k=await idbGet(KEYS,KEY_ID);
 if(k)return k;
 // extractable: false : le navigateur peut utiliser la clé, mais ne peut pas la lire ni l’exporter.
 const nk=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 await idbPut(KEYS,nk,KEY_ID);
 return nk;
})());
const te=new TextEncoder(),td=new TextDecoder();
const recKey=(uid,tid)=>`${uid}:${tid}`;
const aad=(uid,tid)=>te.encode(`${uid}|${tid}`);

// Enregistrement : les métadonnées (compte, ticket, date) restent lisibles pour la purge ; le contenu est chiffré.
async function seal(uid,tid,obj){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(uid,tid)},await getKey(),te.encode(JSON.stringify(obj)));
 return {k:recKey(uid,tid),uid,tid,saved_at:obj.saved_at,iv,ct};
}
async function open(rec){
 const pt=await crypto.subtle.decrypt({name:'AES-GCM',iv:rec.iv,additionalData:aad(rec.uid,rec.tid)},await getKey(),rec.ct);
 return JSON.parse(td.decode(pt));
}

// ---------- État en mémoire ----------
// mem : tid -> {html, base, dirty, saved_at, conflict}. Le conflit n’est jamais persisté : il se recalcule à l’ouverture.
const mem=new Map();
let loadedUid=null,loadedP=null,localOk=false;
let CURRENT=null,last={tid:null,state:'synced',at:null};
let chain=Promise.resolve();
const queued=new Set();
let retryT=null;

// Chargement unique par compte. Les brouillons d’un autre compte ou trop anciens sont supprimés.
function ensureLoaded(){
 const uid=S.me?.id;
 if(!uid)return Promise.resolve(false);
 if(loadedP&&loadedUid===uid)return loadedP;
 loadedUid=uid;mem.clear();
 loadedP=(async()=>{
  try{
   const now=Date.now();
   for(const rec of await idbAll(STORE)){
    if(rec.uid!==uid||now-rec.saved_at>MAX_AGE_MS){await idbDelete(STORE,rec.k);continue}
    try{mem.set(rec.tid,await open(rec))}
    catch{await idbDelete(STORE,rec.k)}
   }
   localOk=true;
  }catch{localOk=false}
  return localOk;
 })();
 return loadedP;
}

// Écriture locale, sérialisée. Plusieurs frappes rapprochées donnent une seule écriture, toujours avec l’état le plus récent.
function persist(tid){
 if(!localOk||queued.has(tid))return;
 queued.add(tid);
 chain=chain.then(async()=>{
  queued.delete(tid);
  const uid=loadedUid,e=mem.get(tid);
  if(!uid)return;
  if(!e)return idbDelete(STORE,recKey(uid,tid));
  const {html,base,dirty,saved_at}=e;
  await idbPut(STORE,await seal(uid,tid,{html,base,dirty,saved_at}));
 }).catch(()=>{localOk=false;paint()});
}

// ---------- Indicateur d’état ----------
function label(state,at,ok){
 const h=new Date(at||Date.now()).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
 switch(state){
  case 'local':return ok?`Enregistré sur cet appareil à ${h} · envoi en cours`:'Envoi en cours · non conservé sur cet appareil : gardez cette page ouverte';
  case 'pending':return ok?`En attente de connexion · enregistré sur cet appareil à ${h}`:'En attente de connexion · non conservé sur cet appareil : gardez cette page ouverte';
  case 'retry':return ok?`Envoi en attente, nouvel essai automatique · enregistré sur cet appareil à ${h}`:'Envoi en attente, nouvel essai automatique · non conservé sur cet appareil';
  case 'synced':return `Synchronisé à ${h} · visible par vous seul`;
  case 'conflict':return 'Conflit : une autre version existe. Choisissez ci-dessus.';
  default:return 'Brouillon enregistré automatiquement · visible par vous seul';
 }
}
function paint(){
 const el=document.getElementById('saved');
 if(!el||last.tid!==CURRENT)return;
 el.dataset.state=last.state;
 el.textContent=label(last.state,last.at,localOk);
}
function setState(tid,state,at){
 last={tid,state,at:at||Date.now()};
 if(tid===CURRENT)paint();
}

// Indicateur placé dans la zone de réponse. La première fois, un avertissement sur la perte possible du profil.
export function indicator(local){
 let notice='';
 try{
  if(local.localOk&&local.state!=='synced'&&!localStorage.getItem(NOTICE_FLAG)){
   notice='<p class="hint off-note">Ce brouillon est conservé chiffré sur cet appareil. Si vous effacez les données du navigateur, la version synchronisée reste sur le serveur, mais une version non synchronisée est perdue.</p>';
   localStorage.setItem(NOTICE_FLAG,'1');
  }
 }catch{}
 return `<p class="hint" id="saved" data-state="${esc(local.state)}">${esc(label(local.state,local.at,local.localOk))}</p>${notice}`;
}

// Encadré de conflit : le texte local reste visible, rien n’est remplacé sans choix explicite.
export function conflictBox(local){
 if(!local.conflict)return '';
 return `<div class="notice ko off-banner" role="alert">
  <div><b>Ce brouillon a été modifié ailleurs</b> (autre appareil ou collègue). Votre texte est conservé ci-dessous : rien n’a été remplacé.</div>
  <details><summary>Voir la version enregistrée sur le serveur</summary><div class="note rich">${local.conflict.serverHtml||''}</div></details>
  <p class="hint">Garder votre version remplacera la version du serveur, qui ne sera pas conservée.</p>
  <div class="acts"><button data-a="offKeep" data-id="${local.id}">Garder ma version</button><button class="g" data-a="offTake" data-id="${local.id}">Reprendre la version du serveur</button></div>
 </div>`;
}

// ---------- Écriture locale à chaque frappe ----------
export async function saveLocal(tid,html,baseRev){
 await ensureLoaded();
 const e=mem.get(tid);
 // La version de base est celle de la dernière synchronisation connue de cet appareil.
 const base=e?e.base:(Number.isInteger(baseRev)?baseRev:0);
 mem.set(tid,{html:String(html),base,dirty:true,saved_at:Date.now(),conflict:e?.conflict||null});
 persist(tid);
 setState(tid,navigator.onLine?'local':'pending');
}

// Retire le brouillon local après un envoi réussi (le serveur ne le contient plus).
export async function clear(tid){
 await ensureLoaded();
 mem.delete(tid);
 persist(tid);
}

// ---------- Synchronisation ----------
function scheduleRetry(){
 if(retryT)return;
 retryT=setTimeout(()=>{retryT=null;syncAll()},RETRY_MS);
}

// Une seule synchronisation à la fois par ticket : deux envois simultanés ne peuvent pas se doubler.
const pushing=new Map();
export function pushDraft(tid){
 const prev=pushing.get(tid)||Promise.resolve();
 const next=prev.then(()=>doPush(tid)).catch(()=>{});
 pushing.set(tid,next);
 return next;
}

async function doPush(tid){
 await ensureLoaded();
 const e=mem.get(tid);
 if(!e||!e.dirty||e.conflict)return;
 if(!navigator.onLine){setState(tid,'pending');return}
 const sent=e.html;
 let r;
 try{
  r=await api(`tickets?id=${tid}`,{method:'PATCH',body:{draft_html:sent,base_rev:e.base}});
 }catch(err){
  if(err.code==='rev_conflict'){await markConflict(tid);return}
  // Coupure réseau ou erreur serveur : la copie locale reste, nouvel essai plus tard.
  setState(tid,navigator.onLine?'retry':'pending');
  scheduleRetry();
  return;
 }
 const cur=mem.get(tid);
 if(!cur)return; // brouillon retiré entre-temps (envoi)
 cur.base=r.draft_rev;
 // Si l’agent a continué d’écrire pendant l’envoi, le texte reste marqué modifié : il sera envoyé à son tour.
 if(cur.html===sent)cur.dirty=false;
 persist(tid);
 setState(tid,cur.dirty?'local':'synced');
}

// Le serveur a une version plus récente : on récupère sa version pour l’afficher à côté de la nôtre.
async function markConflict(tid){
 let d;
 try{d=await api(`tickets?id=${tid}`)}
 catch{setState(tid,'retry');scheduleRetry();return}
 const cur=mem.get(tid);
 if(!cur)return;
 cur.conflict={serverRev:d.ticket.draft_rev,serverHtml:d.ticket.draft_html||''};
 setState(tid,'conflict');
}

// Appelé à l’ouverture de la fiche : décide quelle version afficher, sans jamais perdre le texte local non synchronisé.
export async function reconcile(t){
 // t : { id, draft_rev, serverHtml } — version et contenu actuels du serveur
 CURRENT=t.id;
 await ensureLoaded();
 const e=mem.get(t.id);
 if(!e||!e.dirty){
  if(e){mem.delete(t.id);persist(t.id)}
  return view(t.id,{html:t.serverHtml,state:'synced',at:e?.saved_at,conflict:null,push:false});
 }
 if(e.base===t.draft_rev){
  e.conflict=null;
  return view(t.id,{html:e.html,state:navigator.onLine?'local':'pending',at:e.saved_at,conflict:null,push:true});
 }
 // Version différente : l’autre appareil ou un collègue a modifié le brouillon. Signalé, jamais résolu seul.
 e.conflict={serverRev:t.draft_rev,serverHtml:t.serverHtml};
 return view(t.id,{html:e.html,state:'conflict',at:e.saved_at,conflict:e.conflict,push:false});
}
function view(tid,r){
 last={tid,state:r.state,at:r.at||Date.now()};
 return {...r,id:tid,localOk};
}

// Envoie tous les brouillons modifiés (au retour de la connexion, et entre deux essais).
export async function syncAll(){
 if(!(await ensureLoaded()))return;
 for(const [tid,e] of [...mem])if(e.dirty&&!e.conflict)pushDraft(tid);
}

// Choix de l’agent : garder sa version (écrase la version du serveur, après confirmation).
reg.act.offKeep=async el=>{
 const tid=Number(el.dataset.id),e=mem.get(tid);
 if(!e?.conflict)return load();
 if(!confirm('Votre version remplacera celle enregistrée sur le serveur. La version du serveur ne sera pas conservée. Continuer ?'))return load();
 e.base=e.conflict.serverRev;e.conflict=null;e.dirty=true;
 persist(tid);
 await pushDraft(tid);
 const cur=mem.get(tid);
 if(cur?.conflict)say('Une nouvelle modification est arrivée entre-temps. Vérifiez à nouveau.',false);
 else if(cur?.dirty)say('Votre version reste sur cet appareil : envoi en attente.',false);
 else say('Votre version a été enregistrée.');
 return load();
};
// Choix de l’agent : reprendre la version du serveur (supprime la copie locale, après confirmation).
reg.act.offTake=async el=>{
 const tid=Number(el.dataset.id);
 if(!confirm('Reprendre la version du serveur ? Votre texte non synchronisé sera supprimé de cet appareil. Copiez-le d’abord si vous le gardez.'))return load();
 await clear(tid);
 say('Version du serveur reprise.');
 return load();
};

// ---------- Hors ligne, retour de connexion, déconnexion ----------
export const hasUnsynced=()=>[...mem.values()].some(e=>e.dirty);

window.addEventListener('online',()=>{syncAll()});
window.addEventListener('offline',()=>{
 const e=CURRENT!=null?mem.get(CURRENT):null;
 if(e?.dirty)setState(CURRENT,'pending');
});

// Purge complète : brouillons et clé de chiffrement. Appelée à la déconnexion.
export async function purgeAll(){
 mem.clear();loadedP=null;loadedUid=null;keyP=null;
 chain=chain.then(async()=>{
  try{await run(STORE,'readwrite',s=>s.clear());await run(KEYS,'readwrite',s=>s.clear())}
  catch{}
 });
 await chain;
}

// Déconnexion : si un brouillon n’est pas encore synchronisé, l’agent doit confirmer avant la purge.
// Écoute en phase de capture pour pouvoir arrêter le clic avant le gestionnaire de déconnexion.
document.addEventListener('click',e=>{
 const el=e.target.closest?.('[data-a="logout"]');
 if(!el)return;
 if(hasUnsynced()&&!confirm('Un brouillon n’est pas encore synchronisé. Il sera supprimé de cet appareil à la déconnexion. Continuer ?')){
  e.preventDefault();e.stopImmediatePropagation();return;
 }
 purgeAll();
},true);
