// Macros (propriétaire) et étiquettes (tous).
import {$,esc,S,api,reg,say,load,isOwner} from './core.js';

reg.views.macros=async()=>{
 const d=await api('macros');
 const rows=d.macros.map(m=>`<div class="card"><div class="row static"><div class="grow0"><p class="t">${esc(m.name)}${m.active?'':' · désactivée'}</p><p class="m">${esc(m.body.slice(0,140))}</p></div>
  <div class="tags"><button class="g" data-a="editM" data-id="${m.id}">Modifier</button><button class="g" data-a="toggleM" data-id="${m.id}" data-on="${m.active?0:1}">${m.active?'Désactiver':'Réactiver'}</button><button class="g" data-a="delM" data-id="${m.id}">Supprimer</button></div></div>
  ${S.editMacro===m.id?`<input id="mn-${m.id}" value="${esc(m.name)}"><textarea id="mb-${m.id}">${esc(m.body)}</textarea><div class="acts"><button data-a="saveM" data-id="${m.id}">Enregistrer les modifications</button><button class="g" data-a="editM" data-id="${m.id}">Annuler</button></div>`:''}</div>`).join('');
 return `<h1>Macros</h1><div class="card"><p class="m">Les macros servent de base aux brouillons. Utilisez {p} pour le nom du client. Désactivez une macro pour la retirer des propositions. La macro « Relance sans réponse » doit rester présente.</p></div>
 ${rows}
 <div class="card"><p class="sec">Nouvelle macro</p><input id="mnn" placeholder="Nom de la macro"><textarea id="mbn" placeholder="Texte. Utilisez {p} pour le nom du client."></textarea><div class="acts"><button data-a="addM">Ajouter la macro</button></div></div>`;
};

reg.act.addM=async()=>{
 try{await api('macros',{body:{name:$('#mnn').value.trim(),body:$('#mbn').value.trim()}});say('Macro ajoutée.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.editM=el=>{const id=+el.dataset.id;S.editMacro=S.editMacro===id?null:id;return load()};
reg.act.saveM=async el=>{
 const id=+el.dataset.id;
 try{
  await api(`macros?id=${id}`,{method:'PATCH',body:{name:$('#mn-'+id).value.trim(),body:$('#mb-'+id).value.trim()}});
  S.editMacro=null;say('Macro modifiée.');
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.toggleM=async el=>{
 try{await api(`macros?id=${el.dataset.id}`,{method:'PATCH',body:{active:el.dataset.on==='1'}});say('Macro mise à jour.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.delM=async el=>{
 if(!confirm('Supprimer cette macro ? Les tickets qui l’utilisaient gardent leur brouillon.'))return load();
 try{await api(`macros?id=${el.dataset.id}`,{method:'DELETE'});say('Macro supprimée.')}
 catch(e){say(e.message,false)}
 return load();
};

reg.views.etiq=async()=>{
 const d=await api('labels');
 return `<h1>Étiquettes</h1><div class="card"><p class="sec">Vos étiquettes</p>
 ${d.labels.map(l=>`<div class="row static"><span>${esc(l)}</span>${isOwner()?`<button class="g" data-a="labelDel" data-l="${esc(l)}">Supprimer</button>`:''}</div>`).join('')||'<p class="m">Aucune étiquette.</p>'}
 <div class="acts"><input id="nl" placeholder="Nouvelle étiquette"><button data-a="labelAdd">Ajouter</button></div></div>`;
};
reg.act.labelAdd=async()=>{
 try{await api('labels?action=add',{body:{label:$('#nl').value.trim()}});say('Étiquette ajoutée.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.labelDel=async el=>{
 try{await api('labels?action=remove',{body:{label:el.dataset.l}});say('Étiquette supprimée.')}
 catch(e){say(e.message,false)}
 return load();
};
