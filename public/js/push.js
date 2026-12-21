// Notifications sur mobile : activation, désactivation et liste des appareils, dans une rubrique du menu.
// Le service worker est enregistré ici, dès le chargement de l’application.
import {esc,fmtDate,S,api,reg,say,load,NAV} from './core.js';

// Entrée de menu visible de tous, placée avant « Journal ». Ajoutée ici pour ne pas modifier core.js.
const at=NAV.findIndex(n=>n[0]==='journal');
if(!NAV.some(n=>n[0]==='notifications'))NAV.splice(at<0?NAV.length:at,0,['notifications','Notifications mobiles',0]);

const supported=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;

// Enregistrement du service worker. Sans prise en charge, l’application fonctionne normalement sans notifications.
function registerSw(){
 if(!('serviceWorker' in navigator))return;
 navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(()=>{});
}
if(document.readyState==='complete')registerSw();
else window.addEventListener('load',registerSw);

// La clé publique est en base64url : conversion en octets, exigée par pushManager.subscribe.
function keyBytes(s){
 const pad='='.repeat((4-s.length%4)%4);
 const raw=atob((s+pad).replace(/-/g,'+').replace(/_/g,'/'));
 return Uint8Array.from(raw,c=>c.charCodeAt(0));
}

async function currentSub(){
 if(!supported())return null;
 const swReg=await navigator.serviceWorker.getRegistration('/');
 return swReg?swReg.pushManager.getSubscription():null;
}

// L’activation démarre par la demande d’autorisation, dès le clic : les navigateurs l’exigent (iOS en particulier).
reg.act.pushOn=async()=>{
 try{
  if(!supported())throw new Error('Ce navigateur ne prend pas en charge les notifications. Sur iPhone, ajoutez la plateforme à l’écran d’accueil (iOS 16.4 ou plus récent), puis ouvrez-la depuis cette icône.');
  const perm=await Notification.requestPermission();
  if(perm!=='granted')throw new Error('Notifications refusées. Autorisez-les dans les réglages du navigateur, puis réessayez.');
  const {key}=await api('team?module=push&action=key');
  const swReg=await navigator.serviceWorker.register('/sw.js',{scope:'/'});
  await navigator.serviceWorker.ready;
  let sub=await swReg.pushManager.getSubscription();
  if(!sub)sub=await swReg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(key)});
  await api('team?module=push&action=subscribe',{body:{subscription:sub.toJSON(),user_agent:navigator.userAgent.slice(0,200)}});
  say('Notifications activées sur cet appareil.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.act.pushOff=async()=>{
 try{
  const sub=await currentSub();
  if(sub){
   await api('team?module=push&action=unsubscribe',{body:{endpoint:sub.endpoint}});
   await sub.unsubscribe();
  }
  say('Notifications désactivées sur cet appareil.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.act.pushTest=async()=>{
 try{
  const r=await api('team?module=push&action=test',{body:{}});
  say(r.sent?'Notification de test envoyée.':'Aucun appareil actif : activez d’abord les notifications.',!!r.sent);
 }catch(e){say(e.message,false)}
 return load();
};

reg.act.pushRemove=async el=>{
 if(!confirm('Retirer cet appareil ? Il ne recevra plus de notifications.'))return load();
 try{
  await api('team?module=push&action=remove',{body:{id:Number(el.dataset.id)}});
  say('Appareil retiré.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.views.notifications=async()=>{
 const d=await api('team?module=push');
 const here=!!(await currentSub().catch(()=>null));
 const state=!supported()
  ?'Non disponible sur ce navigateur'
  :!d.enabled
  ?'Non configuré par l’éditeur de la plateforme'
  :here?'Activées sur cet appareil':'Désactivées sur cet appareil';
 const buttons=[
  d.enabled&&!here?'<button data-a="pushOn">Activer sur cet appareil</button>':'',
  here?'<button class="g" data-a="pushOff">Désactiver sur cet appareil</button>':'',
  d.enabled?'<button class="g" data-a="pushTest">Envoyer une notification de test</button>':''
 ].join('');
 const devices=d.items.map(i=>`<div class="row static">
   <div class="grow0"><p class="t">${esc(i.user_agent||'Appareil')}</p><p class="m">Activé le ${esc(fmtDate(i.created_at))}</p></div>
   <button class="g" data-a="pushRemove" data-id="${i.id}">Retirer</button>
  </div>`).join('')||'<p class="m">Aucun appareil abonné.</p>';
 return `<h1>Notifications mobiles</h1>
 <div class="card"><p class="sec">Cet appareil</p>
  <p class="m">${esc(state)}</p>
  <p class="m">Les notifications ont le même contenu que les e-mails : aucun texte de client n’y figure. Elles concernent l’espace en cours.</p>
  <div class="acts">${buttons}</div>
  <p class="hint">Sur iPhone : ouvrez la plateforme dans Safari, touchez Partager, puis « Sur l’écran d’accueil ». Ouvrez ensuite la plateforme depuis cette icône (iOS 16.4 ou plus récent) et activez les notifications.</p>
 </div>
 <div class="card"><p class="sec">Appareils abonnés (${d.items.length})</p>${devices}</div>`;
};
