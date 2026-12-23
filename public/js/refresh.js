// Rafraîchissement discret des compteurs : menu (tickets en cours, en attente, rappels) et tableau de bord.
// Seuls des nombres sont mis à jour, dans les éléments marqués data-cnt. La vue n’est jamais reconstruite :
// une saisie en cours (champ, éditeur, fenêtre) reporte la mise à jour au passage suivant.
import {S,api} from './core.js';

// Intervalle entre deux passages : 15 secondes. Compromis entre réactivité et charge sur la base.
const EVERY=15000;
let timer=null,busy=false;

// Éléments à mettre à jour : une étiquette « data-cnt » par compteur (open, waiting, reminders).
const KEYS=['open','waiting','reminders'];

// Vrai si l’utilisateur est en train d’écrire ou si une fenêtre est ouverte : on ne touche à rien.
function userBusy(){
 const a=document.activeElement;
 if(a&&(a.isContentEditable||a.tagName==='INPUT'||a.tagName==='TEXTAREA'||a.tagName==='SELECT'))return true;
 if(document.querySelector('#modal .overlay'))return true;
 if(document.getElementById('palette')&&!document.getElementById('palette').hidden)return true;
 return false;
}

// Met à jour les nombres affichés. Rien d’autre n’est modifié.
function paint(c){
 for(const k of KEYS){
  const v=c?.[k];
  if(v==null)continue;
  document.querySelectorAll(`[data-cnt="${k}"]`).forEach(el=>{
   if(el.textContent!==String(v))el.textContent=String(v);
  });
 }
}

// Un passage : lecture des compteurs, puis mise à jour. Les erreurs sont ignorées (nouvel essai au passage suivant).
// Un passage n’est pas lancé si le précédent n’a pas encore répondu, ni pendant un envoi programmé.
export async function tick(){
 if(!S.me||busy||document.hidden||S.undo||userBusy())return;
 busy=true;
 try{
  const c=await api('admin?view=counts');
  paint(c);
 }catch{}
 finally{busy=false}
}

// Démarrage : passage régulier, reprise immédiate au retour sur l’onglet, arrêt à la déconnexion.
export function start(){
 if(timer)return;
 timer=setInterval(tick,EVERY);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()});
}
export function stop(){
 clearInterval(timer);timer=null;
}

start();
