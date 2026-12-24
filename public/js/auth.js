// Connexion, inscription, confirmation, mot de passe oublié, invitation, déconnexion.
import {$,esc,S,api,reg,say,draw,resetHistory,load} from './core.js';

// Carte d’accueil : logo, nom de la plateforme et liens légaux. Les messages passent par les notifications.
// Le lien vers la page de présentation publique est visible sur toutes les vues, pour que les moteurs de recherche et les visiteurs la trouvent.
const authCard=inner=>`<div class="auth">
 <div class="auth-brand"><img src="/img/logo.png" alt="" width="56" height="56">
  <h1>${esc(S.cfg.platform||'Espace SAV')}</h1><p>Votre service client, en un seul endroit</p></div>
 <div class="card auth-card">${inner}</div>
 <p class="auth-foot"><a href="/gestion-sav.html">Qu’est-ce que la gestion SAV ?</a> · <a href="/politique-confidentialite.html">Confidentialité</a> · <a href="/cgu.html">CGU</a></p>
</div>`;

const loginHtml=()=>authCard(`<input id="le" type="email" placeholder="Adresse e-mail" autocomplete="username"><input id="lp" type="password" placeholder="Mot de passe" autocomplete="current-password"><button data-a="login">Se connecter</button><button class="g" data-a="authTo" data-v="signup">Créer l’espace de mon équipe</button><button class="g" data-a="authTo" data-v="forgot">Mot de passe oublié</button>`);
const signupHtml=()=>authCard(`<h3>Créer l’espace de mon équipe</h3>${S.cfg.open?'':'<input id="co" placeholder="Code d’accès (donné par l’éditeur)">'}<input id="tn" placeholder="Nom de l’équipe (ex. Voyage en Soi)"><input id="sl" placeholder="Nom court pour votre adresse (ex. voyageensoi)"><p class="hint">Votre adresse de réception : <b id="pv">votre-nom@${esc(S.cfg.domain||'')}</b> · <span id="sc"></span></p><input id="n" placeholder="Votre nom"><input id="sn2" placeholder="Votre prénom (facultatif)"><input id="e2" type="email" placeholder="Votre e-mail" autocomplete="email"><input id="se" type="email" placeholder="Adresse de support actuelle de l’équipe (facultatif)"><input id="p2" type="password" placeholder="Mot de passe (10 caractères min.)" autocomplete="new-password"><button data-a="register">Créer mon espace</button><button class="g" data-a="authTo" data-v="login">Retour</button>`);
const forgotHtml=()=>authCard(`<h3>Mot de passe oublié</h3><input id="fe" type="email" placeholder="Votre e-mail" autocomplete="username"><button data-a="forgotSend">Envoyer le lien</button><button class="g" data-a="authTo" data-v="login">Retour</button>`);
const resetHtml=t=>authCard(`<h3>Nouveau mot de passe</h3><input id="rp" type="password" placeholder="10 caractères minimum" autocomplete="new-password"><button data-a="resetGo" data-t="${esc(t)}">Valider</button>`);
const inviteHtml=t=>authCard(`<h3>Rejoindre l’équipe</h3><input id="ip" type="password" placeholder="Choisissez un mot de passe (10 caractères min.)" autocomplete="new-password"><button data-a="acceptGo" data-t="${esc(t)}">Valider</button>`);
const VIEWS={login:loginHtml,signup:signupHtml,forgot:forgotHtml};

export function toLogin(){S.me=null;draw(loginHtml())}
reg.toLogin=toLogin;

reg.act.authTo=el=>{say('');draw(VIEWS[el.dataset.v]())};
reg.act.login=async()=>{
 try{await api('auth?action=login',{body:{email:$('#le').value.trim(),password:$('#lp').value}});await start()}
 catch(e){say(e.message,false);draw(loginHtml())}
};
reg.act.register=async()=>{
 const v=id=>($('#'+id)?.value||'').trim();
 const email=v('e2');
 try{
  await api('auth?action=register',{body:{code:S.cfg.open?'':v('co'),teamName:v('tn'),slug:v('sl').toLowerCase(),name:v('n'),surname:v('sn2'),email,supportEmail:v('se'),password:$('#p2').value}});
  say('');
  draw(authCard(`<h3>Vérifiez votre boîte mail</h3><p>Un e-mail de confirmation a été envoyé à <b>${esc(email)}</b>. Cliquez sur le lien qu’il contient (pensez aux courriers indésirables).</p><button class="g" data-a="resend" data-e="${esc(email)}">Renvoyer l’e-mail</button>`));
 }catch(e){say(e.message,false);draw(signupHtml())}
};
reg.act.resend=async el=>{
 try{await api('auth?action=resend',{body:{email:el.dataset.e}});say('E-mail renvoyé si le compte existe.')}
 catch(e){say(e.message,false)}
 draw(loginHtml());
};
reg.act.forgotSend=async()=>{
 try{await api('auth?action=forgot',{body:{email:$('#fe').value.trim()}});say('Si ce compte existe, un lien vous a été envoyé.')}
 catch(e){say(e.message,false)}
 draw(loginHtml());
};
reg.act.resetGo=async el=>{
 try{await api('auth?action=reset',{body:{token:el.dataset.t,password:$('#rp').value}});location.hash='';say('Mot de passe modifié. Connectez-vous.');draw(loginHtml())}
 catch(e){say(e.message,false);draw(resetHtml(el.dataset.t))}
};
reg.act.acceptGo=async el=>{
 try{await api('auth?action=accept',{body:{token:el.dataset.t,password:$('#ip').value}});location.hash='';await start()}
 catch(e){say(e.message,false);draw(inviteHtml(el.dataset.t))}
};

// Déconnexion. Un envoi programmé reste sur le serveur : il part à son échéance, même sans session ouverte
// (au plus tard lors du prochain passage du contrôle automatique). Le navigateur n’annule plus rien.
reg.act.logout=async()=>{
 if(S.undo){clearTimeout(S.undo.t);S.undo=null}
 try{await api('auth?action=logout',{body:{}})}catch{}
 S.me=null;S.sv=null;resetHistory();location.hash='';
 say('Vous êtes déconnecté.');
 draw(loginHtml());
};

async function confirmView(tok){
 draw(authCard('<p>Confirmation en cours…</p>'));
 try{await api('auth?action=confirm',{body:{token:tok}});location.hash='';await start()}
 catch(e){say(e.message,false);location.hash='';draw(loginHtml())}
}

export async function start(){
 S.cfg=await api('auth?action=config').catch(()=>({}));
 const [k,tok]=location.hash.slice(1).split('=');
 if(k==='confirm'&&tok)return confirmView(tok);
 if(k==='reset'&&tok)return draw(resetHtml(tok));
 if(k==='invite'&&tok)return draw(inviteHtml(tok));
 try{
  S.me=await api('auth?action=me');
  const t=await api('team');
  S.sv={name:t.service.name};
  // Vue d’accueil : le tableau de bord, pour le propriétaire comme pour les agents.
  S.view='dash';S.tid=null;resetHistory();
  return load();
 }catch{return toLogin()}
}

// Disponibilité du nom d’adresse pendant la saisie.
let slugT;
document.addEventListener('input',e=>{
 if(e.target.id!=='sl')return;
 const s=e.target.value.trim().toLowerCase();
 const pv=$('#pv'),sc=$('#sc');
 if(pv)pv.textContent=(s||'votre-nom')+'@'+(S.cfg.domain||'');
 clearTimeout(slugT);
 if(!s){if(sc)sc.textContent='';return}
 slugT=setTimeout(async()=>{
  try{
   const r=await api('auth?action=slugcheck&slug='+encodeURIComponent(s));
   if(sc){sc.textContent=r.ok?'disponible':r.error;sc.className=r.ok?'ok':'ko'}
  }catch{}
 },350);
});
