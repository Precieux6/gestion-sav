// Rafraîchissement discret : compteurs du menu et du tableau de bord, libellés d’accusé de lecture.
// Seuls des textes et des attributs d’état sont mis à jour. La vue n’est jamais reconstruite :
// une saisie en cours (champ, éditeur, fenêtre) reporte la mise à jour au passage suivant.
import {S,api} from './core.js';

// Intervalle entre deux passages : 15 secondes. Compromis entre réactivité et charge sur la base.
const EVERY=15000;
// Nombre maximal de messages suivis à chaque passage, pour borner la taille de la requête.
const MAX_RCPT=60;
let timer=null,busy=false;

// Éléments de compteur : une étiquette « data-cnt » par compteur (open, waiting, reminders).
const KEYS=['open','waiting','reminders'];

// Vrai si l’utilisateur est en train d’écrire ou si une fenêtre est ouverte : on ne touche à rien.
function userBusy(){
 const a=document.activeElement;
 if(a&&(a.isContentEditable||a.tagName==='INPUT'||a.tagName==='TEXTAREA'||a.tagName==='SELECT'))return true;
 if(document.querySelector('#modal .overlay'))return true;
 if(document.getElementById('palette')&&!document.getElementById('palette').hidden)return true;
 return false;
}

// Met à jour les nombres affichés dans le menu et le tableau de bord.
function paintCounts(c){
 for(const k of KEYS){
  const v=c?.[k];
  if(v==null)continue;
  document.querySelectorAll(`[data-cnt="${k}"]`).forEach(el=>{
   if(el.textContent!==String(v))el.textContent=String(v);
  });
 }
}

// Éléments d’accusé présents dans la vue : une étiquette par message envoyé ou note interne.
function receiptNodes(){
 return [...document.querySelectorAll('[data-rcpt]')];
}

// Met à jour le texte et l’état (sent, delivered, seen, bounced) de chaque accusé affiché.
function paintReceipts(map){
 for(const el of receiptNodes()){
  const r=map[el.dataset.rcpt];
  if(!r)continue;
  if(el.dataset.state!==r.state)el.dataset.state=r.state;
  if(el.textContent!==r.text)el.textContent=r.text;
 }
}

// Un passage : compteurs, puis libellés d’accusé. Les erreurs sont ignorées (nouvel essai au passage suivant).
// Un passage n’est pas lancé si le précédent n’a pas encore répondu, ni pendant un envoi programmé.
export async function tick(){
 if(!S.me||busy||document.hidden||S.undo||userBusy())return;
 busy=true;
 try{
  const c=await api('admin?view=counts');
  paintCounts(c);
  const ids=[...new Set(receiptNodes().map(el=>el.dataset.rcpt))].slice(0,MAX_RCPT);
  if(ids.length){
   const r=await api('admin?view=receipts&ids='+ids.join(','));
   paintReceipts(r.labels||{});
  }
 }catch{}
 finally{busy=false}
}

// Démarrage : passage régulier, reprise immédiate au retour sur l’onglet.
export function start(){
 if(timer)return;
 timer=setInterval(tick,EVERY);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()});
}
export function stop(){
 clearInterval(timer);timer=null;
}

start();
