// Macros (propriétaire) : liste et éditeur côte à côte, documents de référence, bibliothèque dans un onglet. Étiquettes (tous).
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

// Onglet affiché, et macro sélectionnée : un identifiant, 'new' pour la création, null pour la première macro.
let TAB='macros',SEL=null;
// Étiquette en cours de modification (son nom actuel), ou null.
let LABEL_EDIT=null;

function pick(macros){
 if(SEL==='new')return 'new';
 const found=macros.find(m=>m.id===SEL);
 if(found)return found.id;
 return macros.length?macros[0].id:'new';
}

// Case du raccourci : générée, en lecture seule. Vide en création, elle se remplit pendant la saisie du nom.
const scField=(sc,isNew)=>`<div class="field">
 <span class="field-label">Raccourci</span>
 <p class="field-help">${isNew?'Créé automatiquement à partir du nom.':'Créé à la création de la macro, il reste fixe si vous la renommez.'} Dans une réponse, tapez <b>/</b> suivi de ce raccourci pour insérer la macro.</p>
 <div class="sc-box"><span class="sc-slash">/</span><span class="sc-val" id="mac-scv">${esc(sc||'')}</span></div>
</div>`;

const nameField=(name,isNew)=>`<div class="field">
 <label class="field-label" for="mac-name">Nom de la macro</label>
 <p class="field-help">${isNew?'Tapez le nom d’abord : le raccourci se construit ci-contre.':'Titre affiché dans la liste.'}</p>
 <input id="mac-name" value="${esc(name||'')}" placeholder="Ex. Remboursement dans les 14 jours" autocomplete="off">
</div>`;

const bodyField=body=>`<div class="field">
 <label class="field-label" for="mac-body">Texte de la réponse</label>
 <p class="field-help"><b>{p}</b> remplace le nom du client. <b>[nom]</b> remplace un élément de la bibliothèque, par exemple [lien formation].</p>
 <textarea id="mac-body" placeholder="Bonjour {p}, …">${esc(body||'')}</textarea>
</div>`;

// Documents de référence : liste, retrait, ajout. Disponibles une fois la macro enregistrée.
function docsBlock(m,docs){
 const rows=docs.map(x=>`<div class="doc-row">
   <span class="doc-ico">${esc((x.filename.split('.').pop()||'').toUpperCase().slice(0,4))}</span>
   <div class="grow0"><p class="t">${esc(x.filename)}</p><p class="m">${x.pages?x.pages+' page(s) · ':''}${fmtKo(x.size)}</p></div>
   <button class="g" data-a="docDel" data-id="${x.id}">Retirer</button>
  </div>`).join('')||'<p class="m">Aucun document pour cette macro.</p>';
 return `<div class="mac-section">
  <p class="sec">Documents de référence</p>
  <p class="field-help">Facultatif. Le texte de ces documents sert de source à la clé Anthropic pour rédiger les brouillons. PDF, Word, TXT ou MD : ${DOC_MB} Mo et 20 pages au maximum par document, 5 documents par macro.</p>
  ${rows}
  <div class="doc-up"><input type="file" id="doc-file" accept=".pdf,.docx,.txt,.md"><button class="g" data-a="docUp" data-id="${m.id}">Ajouter le document</button></div>
 </div>`;
}

function editorNew(){
 return `<div class="mac-inner" data-mode="new">
  <div class="mac-head"><h3>Nouvelle macro</h3></div>
  <div class="mac-fields">${nameField('',true)}${scField('',true)}</div>
  ${bodyField('')}
  <div class="mac-actions"><button data-a="addM">Créer la macro</button></div>
 </div>`;
}

function editorOf(m,docs){
 return `<div class="mac-inner" data-mode="edit">
  <div class="mac-head"><h3>${esc(m.name)}</h3><span class="mac-state${m.active?'':' off'}">${m.active?'Active':'Désactivée'}</span></div>
  <div class="mac-fields">${nameField(m.name,false)}${scField(m.shortcut,false)}</div>
  ${bodyField(m.body)}
  <div class="mac-actions">
   <button data-a="saveM" data-id="${m.id}">Enregistrer les modifications</button>
   <button class="g" data-a="toggleM" data-id="${m.id}" data-on="${m.active?0:1}">${m.active?'Désactiver':'Réactiver'}</button>
   <button class="g" data-a="delM" data-id="${m.id}">Supprimer</button>
  </div>
  ${docsBlock(m,docs)}
 </div>`;
}

function listItem(m,on,docCount){
 return `<button class="mac-item${on?' on':''}${m.active?'':' off'}" data-a="macSel" data-id="${m.id}">
  <span class="mac-name">${esc(m.name)}</span>
  <span class="mac-meta"><span class="chip">${m.shortcut?'/'+esc(m.shortcut):'sans raccourci'}</span>${docCount?`<span>${docCount} doc.</span>`:''}${m.active?'':'<span>désactivée</span>'}</span>
 </button>`;
}

// Onglet Bibliothèque : étapes d’import, puis liste des éléments sous forme de tableau.
function libraryView(lib){
 const rows=lib.map(i=>`<div class="lib-row">
   <span class="lib-key">${esc(i.label)}</span>
   <span class="lib-val">${isUrl(i.value)?`<a href="${esc(i.value)}" target="_blank" rel="noopener noreferrer">${esc(i.value)}</a>`:esc(i.value)}</span>
   <button class="g" data-a="libDel" data-id="${i.id}">Supprimer</button>
  </div>`).join('');
 return `<div class="card">
  <p class="sec">Importer des éléments</p>
  <ol class="how">
   <li>Préparez un fichier avec une ligne par élément, au format « nom : valeur ».</li>
   <li>Importez-le ici. Les éléments déjà présents sont mis à jour.</li>
   <li>Dans une macro, écrivez le nom entre crochets, par exemple [lien formation].</li>
  </ol>
  <p class="field-help">Formats acceptés : Excel, CSV, Word, PDF, TXT, MD. Taille maximale : 1,5 Mo. Un Google Sheet s’exporte en Excel ou CSV, un Google Doc en Word ou PDF.</p>
  <div class="doc-up"><input type="file" id="libf" accept=".xlsx,.csv,.docx,.pdf,.txt,.md"><button data-a="libSend">Importer</button></div>
 </div>
 <div class="card">
  <p class="sec">Éléments enregistrés (${lib.length})</p>
  ${lib.length?`<div class="lib-head"><span>Nom</span><span>Valeur</span><span></span></div>${rows}`:'<p class="m">Aucun élément pour le moment.</p>'}
 </div>`;
}

reg.views.macros=async()=>{
 const d=await api('macros');
 const tabs=`<div class="tabs">
  <button class="pill ${TAB==='macros'?'on':''}" data-a="macTab" data-k="macros">Macros (${d.macros.length})</button>
  <button class="pill ${TAB==='library'?'on':''}" data-a="macTab" data-k="library">Bibliothèque (${d.library.length})</button>
 </div>`;
 if(TAB==='library')return `<h1>Macros</h1>${tabs}${libraryView(d.library)}`;

 const cur=pick(d.macros);
 const docCount=id=>d.docs.filter(x=>Number(x.macro_id)===Number(id)).length;
 const list=d.macros.map(m=>listItem(m,m.id===cur,docCount(m.id))).join('');
 const editor=cur==='new'
  ?editorNew()
  :editorOf(d.macros.find(x=>x.id===cur),d.docs.filter(x=>Number(x.macro_id)===Number(cur)));

 return `<h1>Macros</h1>${tabs}
 <p class="m intro">Une macro est un modèle de réponse. Elle sert de base aux brouillons, s’insère avec son raccourci, et peut être enrichie de documents de référence. La macro « Relance sans réponse » doit rester présente.</p>
 <div class="mac-layout">
  <div class="card mac-list">
   <button class="g mac-new${cur==='new'?' on':''}" data-a="macSel" data-id="new">+ Nouvelle macro</button>
   ${list}
  </div>
  <div class="card mac-editor">${editor}</div>
 </div>`;
};

// Le raccourci se met à jour pendant la saisie du nom, uniquement en création.
document.addEventListener('input',e=>{
 const el=e.target;
 if(el.id!=='mac-name'||!el.closest('[data-mode="new"]'))return;
 const out=document.getElementById('mac-scv');
 if(out)out.textContent=el.value.trim()?baseShortcut(el.value):'';
});

// Dans une étiquette en cours de modification : Entrée enregistre, Échap annule.
document.addEventListener('keydown',e=>{
 const el=e.target;
 if(!el.matches||!el.matches('input[data-edit]'))return;
 if(e.key==='Enter'){
  e.preventDefault();
  document.querySelector(`[data-a="labelSave"][data-i="${el.dataset.edit}"]`)?.click();
 }else if(e.key==='Escape'){
  e.preventDefault();
  document.querySelector('[data-a="labelCancel"]')?.click();
 }
});

reg.act.macTab=el=>{TAB=el.dataset.k;return load()};
reg.act.macSel=el=>{SEL=el.dataset.id==='new'?'new':Number(el.dataset.id);return load()};

reg.act.addM=async()=>{
 const name=$('#mac-name')?.value.trim()||'',body=$('#mac-body')?.value.trim()||'';
 try{
  const r=await api('macros',{body:{name,body}});
  SEL=r.id;say(`Macro créée. Raccourci : /${r.shortcut}`);
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.saveM=async el=>{
 const id=Number(el.dataset.id);
 try{
  await api(`macros?id=${id}`,{method:'PATCH',body:{name:$('#mac-name').value.trim(),body:$('#mac-body').value.trim()}});
  say('Macro enregistrée.');
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.toggleM=async el=>{
 try{await api(`macros?id=${el.dataset.id}`,{method:'PATCH',body:{active:el.dataset.on==='1'}});say('Macro mise à jour.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.delM=async el=>{
 if(!confirm('Supprimer cette macro ? Les tickets qui l’utilisaient gardent leur brouillon. Ses documents de référence sont supprimés.'))return load();
 try{await api(`macros?id=${el.dataset.id}`,{method:'DELETE'});SEL=null;say('Macro supprimée.')}
 catch(e){say(e.message,false)}
 return load();
};

reg.act.docUp=async el=>{
 const id=Number(el.dataset.id);
 const f=$('#doc-file')?.files?.[0];
 if(!f){say('Choisissez un fichier.',false);return load()}
 if(!DOC_EXT.test(f.name)){say('Format : PDF, Word, TXT ou MD.',false);return load()}
 if(f.size>DOC_MAX){say(`Fichier trop volumineux : ${DOC_MB} Mo maximum.`,false);return load()}
 try{
  const data=await readB64(f);
  const r=await api('macros?action=doc-upload',{body:{id,filename:f.name,data}});
  say(`Document ajouté (${r.pages} page(s)).`);
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.docDel=async el=>{
 if(!confirm('Retirer ce document de référence ?'))return load();
 try{await api('macros?action=doc-delete',{body:{id:Number(el.dataset.id)}});say('Document retiré.')}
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
 try{await api('macros?action=library-delete',{body:{id:Number(el.dataset.id)}});say('Élément supprimé.')}
 catch(e){say(e.message,false)}
 return load();
};

// ---------- Étiquettes : ajout, modification sur place, suppression ----------
reg.views.etiq=async()=>{
 const d=await api('labels');
 const rows=d.labels.map((l,i)=>LABEL_EDIT===l
  ?`<div class="row static">
    <div class="grow0"><input id="le-${i}" data-edit="${i}" value="${esc(l)}" maxlength="20" aria-label="Nouveau nom de l’étiquette"></div>
    <div class="tags">
     <button data-a="labelSave" data-i="${i}" data-l="${esc(l)}">Enregistrer</button>
     <button class="g" data-a="labelCancel">Annuler</button>
    </div>
   </div>`
  :`<div class="row static">
    <span>${esc(l)}</span>
    <div class="tags">
     <button class="g" data-a="labelEdit" data-l="${esc(l)}">Modifier</button>
     <button class="g" data-a="labelDel" data-l="${esc(l)}">Supprimer</button>
    </div>
   </div>`).join('')||'<p class="m">Aucune étiquette.</p>';

 // Après l’affichage du champ de modification, le curseur se place dedans.
 if(LABEL_EDIT!==null)setTimeout(()=>{const f=document.querySelector('input[data-edit]');if(f){f.focus();f.select()}},0);

 return `<h1>Étiquettes</h1><div class="card"><p class="sec">Vos étiquettes</p>
 ${rows}
 <div class="acts"><input id="nl" placeholder="Nouvelle étiquette" maxlength="20"><button data-a="labelAdd">Ajouter</button></div></div>`;
};

reg.act.labelAdd=async()=>{
 const v=($('#nl')?.value||'').trim();
 if(!v){say('Saisissez un nom d’étiquette.',false);return load()}
 try{await api('labels?action=add',{body:{label:v}});say('Étiquette ajoutée.')}
 catch(e){say(e.message,false)}
 return load();
};

reg.act.labelEdit=el=>{LABEL_EDIT=el.dataset.l;return load()};
reg.act.labelCancel=()=>{LABEL_EDIT=null;return load()};

reg.act.labelSave=async el=>{
 const old=el.dataset.l;
 const nw=(document.getElementById('le-'+el.dataset.i)?.value||'').trim();
 if(!nw){say('Le nom ne peut pas être vide.',false);return load()}
 if(nw===old){LABEL_EDIT=null;return load()}
 try{
  await api('labels?action=rename',{body:{label:old,to:nw}});
  LABEL_EDIT=null;
  say('Étiquette modifiée sur tous les tickets.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.act.labelDel=async el=>{
 if(!confirm(`Supprimer l’étiquette « ${el.dataset.l} » ? Elle sera retirée de tous les tickets qui la portent.`))return load();
 try{await api('labels?action=remove',{body:{label:el.dataset.l}});say('Étiquette supprimée.')}
 catch(e){say(e.message,false)}
 return load();
};
