// Macros (propriétaire) : création, modification, raccourci généré, documents de référence, bibliothèque. Étiquettes (tous).
import {$,esc,S,api,reg,say,load,isOwner} from './core.js';

const DOC_MB=3;
const DOC_MAX=DOC_MB*1024*1024;
const DOC_EXT=/\.(pdf|docx|txt|md)$/i;
const STOP=new Set(['de','du','des','la','le','les','l','d','un','une','et','en','au','aux','a','dans','sur','pour','par','avec','ou','sans','ce','cette','qui','que']);
const nrm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

// Identique à lib/shortcut.js : le raccourci affiché est celui qui sera enregistré, sauf en cas de doublon.
export const baseShortcut=name=>{
 const words=nrm(name).split(/[^a-z0-9]+/).filter(w=>w&&!STOP.has(w));
 let s=words.slice(0,2).join('-')||'macro';
 if(!/^[a-z]/.test(s))s='m-'+s;
 s=s.slice(0,20).replace(/-+$/,'');
 return s.length<2?'macro':s;
};

const readB64=f=>new Promise((ok,ko)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=()=>ko(new Error('Lecture du fichier impossible.'));r.readAsDataURL(f)});
const isUrl=v=>/^https?:\/\//i.test(v);
const fmtKo=n=>n<1048576?Math.max(1,Math.round(n/1024))+' Ko':(n/1048576).toFixed(1)+' Mo';

// Champs d’une macro, dans l’ordre : nom, raccourci (en lecture seule), puis le texte en bas.
// pre = 'n' pour la création, 'e<id>' pour la modification.
function macroFields(pre,m){
 const isNew=pre==='n';
 const name=m?m.name:'';
 const sc=m&&!isNew?(m.shortcut||''):'';
 const body=m?m.body:'';
 const scHelp=isNew
  ?'Généré automatiquement à partir du nom. Tapez ce raccourci précédé de / dans une réponse.'
  :'Généré à la création, il reste fixe pour ne pas casser vos habitudes. Tapez-le précédé de / dans une réponse.';
 return `<div class="form-stack">
  <div class="macro-row">
   <div class="field"><label class="field-label" for="${pre}-name">Nom de la macro</label><p class="field-help">Un titre court pour la retrouver dans la liste, par exemple « Remboursement dans les 14 jours ».</p><input id="${pre}-name" data-pre="${pre}" data-c="macroName" value="${esc(name)}"></div>
   <div class="field"><span class="field-label">Raccourci</span><p class="field-help">${scHelp}</p><input id="${pre}-sc" class="sc-input" readonly value="${esc(sc)}"></div>
  </div>
  <div class="field"><label class="field-label" for="${pre}-body">Texte de la macro</label><p class="field-help">Le modèle de réponse. {p} remplace le nom du client. [nom] remplace un élément de la bibliothèque, par exemple [lien formation].</p><textarea id="${pre}-body">${esc(body)}</textarea></div>
 </div>`;
}

// Documents de référence d’une macro : liste, retrait, ajout. Visible dans la modification.
function docsBlock(m,docs){
 const rows=docs.map(x=>`<div class="row static"><div class="grow0"><p class="t">${esc(x.filename)}</p><p class="m">${x.pages?x.pages+' page(s) · ':''}${fmtKo(x.size)}</p></div><button class="g" data-a="docDel" data-id="${x.id}">Retirer</button></div>`).join('')
  ||'<p class="m">Aucun document de référence.</p>';
 return `<p class="sec doc-title">Documents de référence</p>
  <p class="field-help">Facultatif. PDF, Word, TXT ou MD : ${DOC_MB} Mo maximum, 20 pages maximum par document. Le texte sert de source à la clé Anthropic lorsqu’elle rédige les brouillons. Les images ne sont pas reprises.</p>
  ${rows}
  <div class="acts doc-up"><input type="file" id="docf-${m.id}" accept=".pdf,.docx,.txt,.md"><button data-a="docUp" data-id="${m.id}">Ajouter le document</button></div>`;
}

function macroCard(m,d){
 const docs=d.docs.filter(x=>Number(x.macro_id)===Number(m.id));
 const open=S.editMacro===m.id;
 return `<div class="card">
  <div class="row static"><div class="grow0"><p class="t">${esc(m.name)}${m.active?'':' · désactivée'}</p><p class="m">${m.shortcut?`Raccourci : /${esc(m.shortcut)}`:'Sans raccourci'} · ${docs.length} document(s) de référence</p></div>
  <div class="tags"><button class="g" data-a="editM" data-id="${m.id}">${open?'Fermer':'Modifier'}</button><button class="g" data-a="toggleM" data-id="${m.id}" data-on="${m.active?0:1}">${m.active?'Désactiver':'Réactiver'}</button><button class="g" data-a="delM" data-id="${m.id}">Supprimer</button></div></div>
  ${open?`${macroFields('e'+m.id,m)}<div class="acts"><button data-a="saveM" data-id="${m.id}">Enregistrer les modifications</button><button class="g" data-a="editM" data-id="${m.id}">Annuler</button></div>${docsBlock(m,docs)}`:''}
 </div>`;
}

reg.views.macros=async()=>{
 const d=await api('macros');
 const cards=d.macros.map(m=>macroCard(m,d)).join('');
 const lib=d.library.map(i=>`<div class="row static"><div class="grow0"><p class="t">${esc(i.label)}</p><p class="m">${isUrl(i.value)?`<a href="${esc(i.value)}" target="_blank" rel="noopener noreferrer">${esc(i.value)}</a>`:esc(i.value)}</p></div><button class="g" data-a="libDel" data-id="${i.id}">Supprimer</button></div>`).join('');

 return `<h1>Macros</h1>
 <div class="card"><p class="m">Les macros servent de base aux brouillons. Chaque macro a un raccourci, tapé dans une réponse, et peut avoir des documents de référence que la clé Anthropic consulte pour rédiger les brouillons. La macro « Relance sans réponse » doit rester présente.</p></div>

 <div class="card"><p class="sec">Nouvelle macro</p>${macroFields('n',null)}
  <div class="acts"><button data-a="addM">Ajouter la macro</button></div>
  <p class="field-help">Les documents de référence s’ajoutent après l’enregistrement, depuis la fiche de la macro.</p>
 </div>

 ${cards}

 <div class="card"><p class="sec">Bibliothèque de liens et de données</p>
  <p class="m">Téléversez un fichier (Excel, CSV, Word, PDF ou texte) avec une ligne par élément, au format « nom : valeur ». Exemple : « lien formation : https://… ». Les marqueurs [nom] de vos macros sont remplacés automatiquement à l’application de la macro. Les Google Sheets s’exportent en Excel ou CSV, les Google Docs en Word ou PDF. Taille maximale : 1,5 Mo. Un élément déjà présent est mis à jour.</p>
  <div class="acts"><input type="file" id="libf" accept=".xlsx,.csv,.docx,.pdf,.txt,.md"><button data-a="libSend">Importer</button></div>
  ${lib||'<p class="m">Aucun élément enregistré.</p>'}
 </div>`;
};

// Le raccourci de la nouvelle macro s’affiche à côté du nom dès la première lettre tapée.
document.addEventListener('input',e=>{
 const el=e.target;
 if(el.dataset?.c!=='macroName'||el.dataset.pre!=='n')return;
 const sc=document.getElementById('n-sc');
 if(sc)sc.value=el.value.trim()?baseShortcut(el.value):'';
});

reg.act.addM=async()=>{
 const name=$('#n-name').value.trim(),body=$('#n-body').value.trim();
 try{const r=await api('macros',{body:{name,body}});say(`Macro ajoutée. Raccourci : /${r.shortcut}`)}
 catch(e){say(e.message,false);return}
 return load();
};
reg.act.editM=el=>{const id=+el.dataset.id;S.editMacro=S.editMacro===id?null:id;return load()};
reg.act.saveM=async el=>{
 const id=+el.dataset.id;
 try{
  await api(`macros?id=${id}`,{method:'PATCH',body:{name:$('#e'+id+'-name').value.trim(),body:$('#e'+id+'-body').value.trim()}});
  S.editMacro=null;say('Macro modifiée.');
 }catch(e){say(e.message,false);return}
 return load();
};
reg.act.toggleM=async el=>{
 try{await api(`macros?id=${el.dataset.id}`,{method:'PATCH',body:{active:el.dataset.on==='1'}});say('Macro mise à jour.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.delM=async el=>{
 if(!confirm('Supprimer cette macro ? Les tickets qui l’utilisaient gardent leur brouillon. Ses documents de référence sont supprimés.'))return load();
 try{await api(`macros?id=${el.dataset.id}`,{method:'DELETE'});say('Macro supprimée.')}
 catch(e){say(e.message,false)}
 return load();
};

reg.act.docUp=async el=>{
 const id=+el.dataset.id;
 const f=$('#docf-'+id)?.files?.[0];
 if(!f){say('Choisissez un fichier.',false);return}
 if(!DOC_EXT.test(f.name)){say('Format : PDF, Word, TXT ou MD.',false);return}
 if(f.size>DOC_MAX){say(`Fichier trop volumineux : ${DOC_MB} Mo maximum.`,false);return}
 try{
  const data=await readB64(f);
  const r=await api('macros?action=doc-upload',{body:{id,filename:f.name,data}});
  say(`Document ajouté (${r.pages} page(s)).`);
 }catch(e){say(e.message,false);return}
 return load();
};
reg.act.docDel=async el=>{
 if(!confirm('Retirer ce document de référence ?'))return;
 try{await api('macros?action=doc-delete',{body:{id:+el.dataset.id}});say('Document retiré.')}
 catch(e){say(e.message,false)}
 return load();
};

reg.act.libSend=async()=>{
 const f=$('#libf')?.files?.[0];
 if(!f){say('Choisissez un fichier.',false);return}
 if(f.size>1.5*1024*1024){say('Fichier trop volumineux : 1,5 Mo maximum.',false);return}
 try{
  const data=await readB64(f);
  const r=await api('macros?action=library-upload',{body:{filename:f.name,data}});
  say(`${r.count} élément(s) importé(s).`);
 }catch(e){say(e.message,false);return}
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
