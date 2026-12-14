// Profil : nom, prénom, photo, mot de passe, sortie de l’espace ou suppression du compte (mot de passe exigé).
import {$,esc,fmtDate,S,api,reg,say,load,refreshMe,openModal,closeModal,isOwner} from './core.js';

// La date de suppression vient de S.me, renseignée par auth?action=me : elle survit au rechargement.
function profileHtml(){
 if(!S.delCode)S.delCode=Math.random().toString(36).slice(2,8).toUpperCase();
 const delAt=S.me.delete_at;
 // Avec plusieurs espaces, la suppression ne concerne que l’espace en cours.
 const multi=(S.ws?.items?.length||0)>1;
 return `<div class="mbox"><div class="mbody">
  <p class="sec">Informations</p>
  <input id="pn" value="${esc(S.me.name)}" placeholder="Nom">
  <input id="pp" value="${esc(S.me.surname||'')}" placeholder="Prénom">
  <input id="pf" type="file" accept="image/*" data-c="photo">
  <div class="acts"><button data-a="saveProfile">Enregistrer le profil</button></div>
  <p class="hint">Nom, prénom et photo sont communs à tous vos espaces.</p>
  <p class="sec">Changer le mot de passe</p>
  <input id="pc" type="password" placeholder="Mot de passe actuel" autocomplete="current-password">
  <input id="pw" type="password" placeholder="Nouveau mot de passe (10 caractères min.)" autocomplete="new-password">
  <input id="pw2" type="password" placeholder="Confirmer le nouveau mot de passe" autocomplete="new-password">
  <div class="acts"><button data-a="savePw">Changer le mot de passe</button></div>
  <p class="hint">Le mot de passe est commun à tous vos espaces.</p>
  <p class="sec">${multi?'Quitter cet espace':'Supprimer le compte'}</p>
  ${delAt
    ?`<p class="m">Suppression programmée le ${fmtDate(delAt)}.</p><button class="g" data-a="cancelDel">Annuler la suppression</button>`
    :`<p class="m">${multi
        ?'Vous quittez cet espace seulement : votre accès aux autres espaces reste actif. La suppression intervient au bout de 15 jours.'
        :'Le compte est supprimé au bout de 15 jours.'} Pour confirmer, recopiez le code, saisissez votre mot de passe actuel.</p>
      <div class="acts"><span class="tag">${S.delCode}</span><input id="dc" placeholder="Recopiez le code"></div>
      <input id="dpw" type="password" placeholder="Votre mot de passe actuel" autocomplete="current-password">
      ${isOwner()?'<label class="chk"><input type="checkbox" id="dis"> Si je suis le seul propriétaire, je confirme la dissolution de l’équipe.</label><p class="hint">Sans dissolution, transférez d’abord votre rôle depuis Équipe.</p>':''}
      <button class="danger" data-a="deleteAcc">${multi?'Quitter cet espace':'Supprimer mon compte'}</button>`}
 </div><div class="mfoot"><button class="g" data-a="closeModal">Fermer</button></div></div>`;
}

reg.act.profile=()=>{S.photo=null;openModal(profileHtml())};
reg.act.closeModal=()=>{closeModal();return load()};

reg.act.saveProfile=async()=>{
 try{
  await api('auth?action=profile',{body:{name:$('#pn').value.trim(),surname:$('#pp').value.trim(),photo:S.photo||undefined}});
  await refreshMe();S.photo=null;closeModal();say('Profil enregistré.');
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.savePw=async()=>{
 try{
  await api('auth?action=password',{body:{current:$('#pc').value,password:$('#pw').value,confirm:$('#pw2').value}});
  closeModal();say('Mot de passe modifié.');
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.deleteAcc=async()=>{
 const typed=($('#dc')?.value||'').trim().toUpperCase();
 if(typed!==S.delCode){say('Le code ne correspond pas.',false);return load()}
 try{
  const r=await api('auth?action=delete-account',{body:{
   code:typed,
   expected:S.delCode,
   password:$('#dpw')?.value||'',
   dissolve:!!$('#dis')?.checked
  }});
  S.me.delete_at=r.delete_at;
  closeModal();say('Suppression programmée le '+fmtDate(r.delete_at)+'.');
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.cancelDel=async()=>{
 try{
  await api('auth?action=cancel-delete',{body:{}});
  S.me.delete_at=null;closeModal();say('Suppression annulée.');
 }catch(e){say(e.message,false)}
 return load();
};

// La photo est réduite à 256 px avant envoi.
reg.chg.photo=el=>{
 const f=el.files[0];if(!f)return;
 const img=new Image();
 img.onload=()=>{
  const k=Math.min(1,256/Math.max(img.width,img.height,1));
  const c=document.createElement('canvas');
  c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);
  c.getContext('2d').drawImage(img,0,0,c.width,c.height);
  S.photo=c.toDataURL('image/jpeg',0.85);
 };
 img.src=URL.createObjectURL(f);
};
