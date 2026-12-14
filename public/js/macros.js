// Macros (propriétaire), raccourcis, bibliothèque de liens et de données (propriétaire), étiquettes (tous).
import {$,esc,S,api,reg,say,load,isOwner} from './core.js';

const readB64=f=>new Promise((ok,ko)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=()=>ko(new Error('Lecture du fichier impossible.'));r.readAsDataURL(f)});
const isUrl=v=>/^https?:\/\//i.test(v);

reg.views.macros=async()=>{
 const d=await api('macros');
 const rows=d.macros.map(m=>`<div class="card"><div class="row static"><div class="grow0"><p class="t">${esc(m.name)}${m.active?'':' · désactivée'}${m.shortcut?` <span class="tag">/${esc(m.shortcut)}</span>`:''}</p><p class="m">${esc(m.body.slice(0,140))}</p></div>
  <div class="tags"><button class="g" data-a="editM" data-id="${m.id}">Modifier</button><button class="g" data-a="toggleM" data-id="${m.id}" data-on="${m.active?0:1}">${m.active?'Désactiver':'Réactiver'}</button><button class="g" data-a="delM" data-id="${m.id}">Supprimer</button></div></div>
  ${S.editMacro===m.id?`<input id="mn-${m.id}" value="${esc(m.name)}"><input id="ms-${m.id}" value="${esc(m.shortcut||'')}" placeholder="Raccourci (ex. remb) : tapez /remb dans une réponse"><textarea id="mb-${m.id}">${esc(m.body)}</textarea><div class="acts"><button data-a="saveM" data-id="${m.id}">Enregistrer les modifications</button><button class="g" data-a="editM" data-id="${m.id}">Annuler</button></div>`:''}</div>`).join('');

 const lib=d.library.map(i=>`<div class="row static"><div class="grow0"><p class="t">${esc(i.label)}</p><p class="m">${isUrl(i.value)?`<a href="${esc(i.value)}" target="_blank" rel="noopener noreferrer">${esc(i.value)}</a>`:esc(i.value)}</p></div><button class="g" data-a="libDel" data-id="${i.id}">Supprimer</button></div>`).join('');

 return `<h1>Macros</h1><div class="card"><p class="m">Les macros servent de base aux brouillons. Utilisez {p} pour le nom du client. Entre crochets, [nom], vous pouvez placer un élément de la bibliothèque ci-dessous. Désactivez une macro pour la retirer des propositions. La macro « Relance sans réponse » doit rester présente.</p></div>
 ${rows}
 <div class="card"><p class="sec">Nouvelle macro</p><input id="mnn" placeholder="Nom de la macro"><input id="msn" placeholder="Raccourci (facultatif, ex. remb)"><textarea id="mbn" placeholder="Texte. Utilisez {p} pour le nom du client et [nom] pour un élément de la bibliothèque."></textarea><div class="acts"><button data-a="addM">Ajouter la macro</button></div></div>

 <div class="card"><p class="sec">Bibliothèque de liens et de données</p>
  <p class="m">Téléversez un fichier (Excel, CSV, Word, PDF ou texte) avec une ligne par élément, au format « nom : valeur ». Exemple : « lien formation : https://… ». Les marqueurs [nom] de vos macros sont remplacés automatiquement à l’application de la macro. Les Google Sheets s’exportent en Excel ou CSV, les Google Docs en Word ou PDF. Taille maximale : 1,5 Mo. Un élément déjà présent est mis à jour.</p>
  <div class="acts"><input type="file" id="libf" accept=".xlsx,.csv,.docx,.pdf,.txt,.md"><button data-a="libSend">Importer</button></div>
  ${lib||'<p class="m">Aucun élément enregistré.</p>'}
 </div>`;
};

reg.act.addM=async()=>{
 try{await api('macros',{body:{name:$('#mnn').value.trim(),body:$('#mbn').value.trim(),shortcut:$('#msn').value.trim()}});say('Macro ajoutée.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.editM=el=>{const id=+el.dataset.id;S.editMacro=S.editMacro===id?null:id;return load()};
reg.act.saveM=async el=>{
 const id=+el.dataset.id;
 try{
  await api(`macros?id=${id}`,{method:'PATCH',body:{name:$('#mn-'+id).value.trim(),body:$('#mb-'+id).value.trim(),shortcut:$('#ms-'+id).value.trim()}});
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

reg.act.libSend=async()=>{
 const f=$('#libf')?.files?.[0];
 if(!f){say('Choisissez un fichier.',false);return load()}
 if(f.size>1.5*1024*1024){say('Fichier trop volumineux : 1,5 Mo maximum.',false);return load()}
 try{
  const data=await readB64(f);
  const r=await api('macros?action=library-upload',{body:{filename:f.name,data}});
  say(`${r.count} élément(s) importé(s).`);
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.libDel=async el=>{
 if(!confirm('Supprimer cet élément de la bibliothèque ?'))return load();
 try{await api('macros?action=library-delete',{body:{id:+el.dataset.id}});say('Élément supprimé.')}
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
