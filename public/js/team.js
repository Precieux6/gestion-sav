// Équipe (propriétaire), disponibilité (tous) et signature personnelle (tous).
import {$,esc,S,api,reg,say,load,refreshMe,resetHistory,isOwner} from './core.js';

reg.views.equipe=async()=>{
 const t=await api('team');
 const adm=isOwner();
 const mem=t.members.map(m=>{
  const me=m.id===S.me.id;
  const actions=adm&&!me&&m.role==='agent'
   ?`<div class="tags"><button class="g" data-a="transferOwn" data-id="${m.id}" data-n="${esc(m.name)}">Transférer le rôle de propriétaire</button><button class="g" data-a="removeM" data-id="${m.id}" data-n="${esc(m.name)}">Retirer de l’équipe</button></div>`
   :'<span class="tag">'+(me?'Vous':'')+'</span>';
  return `<div class="row static"><div class="grow0"><p class="t">${esc(m.name)}${me?' (vous)':''}</p><p class="m">${esc(m.email)} · ${m.role==='owner'?'Propriétaire (chef du service)':'Agent SAV'} · ${m.open_tickets} ticket(s) en charge</p></div>${actions}</div>`;
 }).join('');
 const inv=t.invites.map(i=>`<div class="row static"><div class="grow0"><p class="t">${esc(i.email)}</p><p class="m">Agent SAV · invitation envoyée</p></div>${adm?`<button class="g" data-a="revokeInv" data-e="${esc(i.email)}">Révoquer</button>`:''}</div>`).join('');
 return `<h1>Équipe</h1>
 <div class="card"><p class="sec">Nom du service</p><div class="acts"><input id="sn" value="${esc(t.service.name)}" ${adm?'':'disabled'}>${adm?'<button data-a="svcName">Enregistrer</button>':''}</div><p class="m">Ce nom s’affiche dans l’interface de tous les membres du service.</p></div>
 <div class="card"><p class="sec">Membres</p>${mem}${inv}</div>
 ${adm?`<div class="card"><p class="sec">Inviter un agent SAV</p><div class="acts"><input id="ie" type="email" placeholder="Adresse e-mail"><input id="in" placeholder="Nom (facultatif)"><button data-a="invite">Envoyer l’invitation</button></div><p class="m">L’agent reçoit un lien pour créer son mot de passe. Le propriétaire ne peut pas être retiré : il transfère d’abord son rôle.</p></div>`:''}`;
};

reg.views.dispo=async()=>{
 const adm=isOwner();
 const [t,st,all]=await Promise.all([api('team'),adm?api('settings'):null,api('tickets?')]);
 const me=t.me;
 let html=`<h1>Disponibilité</h1><div class="card"><p class="sec">Votre statut</p><p class="m">${me.absent?'Vous êtes absent'+(me.absent_msg?' : '+esc(me.absent_msg):'')+'.':'Vous êtes disponible.'}</p>
 <div class="acts"><input id="am" placeholder="Message (ex. absent jusqu’au 5 décembre)" value="${esc(me.absent_msg||'')}"><button data-a="absence" data-on="${me.absent?0:1}">${me.absent?'Me déclarer disponible':'Me déclarer absent'}</button></div></div>`;
 if(adm){
  const agents=t.members.filter(m=>m.role==='agent');
  html+=`<div class="card"><p class="sec">Statut de l’équipe</p>${agents.map(m=>`<div class="row static"><div class="grow0"><p class="t">${esc(m.name)}</p><p class="m">${m.absent?'Absent'+(m.absent_msg?' · '+esc(m.absent_msg):''):'Disponible'} · ${m.open_tickets} ticket(s) en charge</p></div>${m.absent&&m.open_tickets?`<button class="g" data-a="reassign" data-id="${m.id}">Reprendre ses tickets</button>`:''}</div>`).join('')||'<p class="m">Aucun agent.</p>'}</div>
  <div class="card"><p class="sec">Alerte de retard</p><p class="m">Un ticket sans réponse au-delà de ce délai passe « En retard » et déclenche un e-mail au propriétaire.</p>
  <select id="ah">${st.options.alert.map(h=>`<option value="${h}" ${st.alert_hours===h?'selected':''}>${h} h</option>`).join('')}</select>
  <p class="m">Réaffectation automatique après absence :</p>
  <select id="rh">${st.options.reassign.map(h=>`<option value="${h}" ${st.reassign_hours===h?'selected':''}>${h?h+' h':'Jamais'}</option>`).join('')}</select>
  <div class="acts"><button data-a="alerts">Enregistrer</button></div></div>`;
 }
 const urgent=all.items.filter(x=>x.urgent&&x.status!=='Résolu');
 html+=`<div class="card"><p class="sec">Demandes urgentes</p><p class="m">Elles restent visibles pour toute l’équipe, même pendant une absence.</p>${urgent.map(x=>`<button class="row" data-a="open" data-id="${x.id}"><span>#${x.number} · ${esc(x.customer_name||'Client')}</span><span class="tag">${esc(x.status)}</span></button>`).join('')||'<p class="m">Aucune demande urgente.</p>'}</div>`;
 return html;
};

// Signature personnelle : propre à chaque membre, figée sur chaque réponse au moment de l’envoi.
reg.views.signature=async()=>{
 const t=await api('team');
 const cur=t.me.signature||'';
 return `<h1>Ma signature</h1>
 <div class="card"><p class="sec">Signature de vos réponses</p>
 <p class="m">Cette signature apparaît sous chaque message que vous envoyez au client. Elle est propre à votre compte. Si le champ est vide, la signature par défaut (votre nom · nom du service) est utilisée.</p>
 <label class="fld">Votre signature (500 caractères maximum)
  <textarea id="msig" maxlength="500" placeholder="Frédéric Barbey&#10;Conseiller SAV · Précieux">${esc(cur)}</textarea>
 </label>
 <div class="acts"><button data-a="saveSig">Enregistrer ma signature</button></div>
 <p class="hint">Les sauts de ligne sont conservés. Les messages déjà envoyés ne sont pas modifiés.</p></div>`;
};

reg.act.saveSig=async()=>{
 try{await api('team?action=signature',{body:{signature:$('#msig').value}});say('Signature enregistrée.')}
 catch(e){say(e.message,false)}
 return load();
};

reg.act.absence=async el=>{
 const on=el.dataset.on==='1';
 try{await api('team?action=absence',{body:{absent:on,msg:($('#am')?.value||'').trim()}});say(on?'Statut : absent.':'Statut : disponible.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.reassign=async el=>{
 if(!confirm('Reprendre les tickets ouverts de ce membre ?'))return load();
 try{const r=await api('team?action=reassign',{body:{from:el.dataset.id}});say(`${r.count} ticket(s) repris.`)}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.alerts=async()=>{
 try{await api('settings?action=alerts',{body:{alert_hours:+$('#ah').value,reassign_hours:+$('#rh').value}});say('Délais enregistrés.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.svcName=async()=>{
 try{await api('team?action=service-name',{body:{name:$('#sn').value.trim()}});S.sv={name:$('#sn').value.trim()};say('Nom du service enregistré.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.invite=async()=>{
 try{
  const r=await api('auth?action=invite',{body:{email:$('#ie').value.trim(),name:$('#in').value.trim()}});
  say(r.mailed?'Invitation envoyée par e-mail.':'Copiez ce lien et envoyez-le : '+r.link);
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.revokeInv=async el=>{
 if(!confirm('Révoquer cette invitation ?'))return load();
 try{await api('team?action=revoke-invite',{body:{email:el.dataset.e}});say('Invitation révoquée.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.transferOwn=async el=>{
 if(!confirm(`Transférer le rôle de propriétaire à ${el.dataset.n} ? Vous deviendrez agent SAV.`))return load();
 try{
  await api('team?action=transfer-ownership',{body:{member:el.dataset.id}});
  await refreshMe();resetHistory();S.view='tickets';S.tid=null;
  say('Rôle de propriétaire transféré.');
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.removeM=async el=>{
 if(!confirm(`Retirer ${el.dataset.n} de l’équipe ? Ses tickets ouverts reviennent au propriétaire.`))return load();
 try{await api('team?action=remove',{body:{member:el.dataset.id}});say('Membre retiré de l’équipe.')}
 catch(e){say(e.message,false)}
 return load();
};
