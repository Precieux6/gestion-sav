// Base de connaissances : téléversement de documents (macros extraites automatiquement, avec progression et journal),
// fiches lisibles par tous, modification réservée au propriétaire. Le texte est affiché échappé.
import {esc,S,api,reg,say,load,go,isOwner,NAV} from './core.js';

// Entrée de menu visible de tous, placée avant « Journal ». Ajoutée ici pour ne pas modifier core.js.
const at=NAV.findIndex(n=>n[0]==='journal');
if(!NAV.some(n=>n[0]==='connaissance'))NAV.splice(at<0?NAV.length:at,0,['connaissance','Base de connaissances',0]);

const FIELDS=[
 ['case_desc','Description du cas','Quand utiliser cette macro, quelle situation elle traite.'],
 ['replies','Types de réponses données','Les réponses habituelles, sans données personnelles de clients.'],
 ['senders','Apprenants et autres expéditeurs','Qui écrit (apprenants, partenaires, services) et ce qui change pour chacun.'],
 ['pitfalls','Erreurs fréquentes à éviter','Ce qui revient souvent mal fait ou mal compris.'],
 ['positioning','Consignes de positionnement','Le ton, les engagements à tenir ou à ne pas prendre.']
];
const IMPORT_ACCEPT='.pdf,.docx,.xlsx,.csv,.txt,.md';
const IMPORT_MAX=2.5*1024*1024;
const IMPORT_STATE={
 pending:['En attente','abs-st-pending'],
 processing:['En cours','abs-st-pending'],
 done:['Terminé','abs-st-ok'],
 failed:['Échec','abs-st-ko']
};

const css=document.createElement('style');
css.textContent=[
 '.kb-form textarea{min-height:110px}',
 '.kb-links{display:flex;flex-direction:column;gap:6px;margin:6px 0}',
 '.kb-sec{margin-top:10px}.kb-sec .note{margin-top:4px}',
 '.kb-imp{border-top:.5px solid var(--line);padding:12px 0}.kb-imp:first-of-type{border-top:0}',
 '.kb-prog{height:10px;background:var(--card2);border-radius:6px;overflow:hidden;margin:8px 0 6px}',
 '.kb-prog i{display:block;height:100%;width:0;background:var(--or);transition:width .4s ease}',
 '.kb-prog.ok i{background:var(--ok)}.kb-prog.fail i{background:var(--ko)}',
 '.kb-log{margin:6px 0 0;padding-left:18px;font-size:12px;color:var(--m);max-height:220px;overflow:auto}',
 '.kb-log li{margin:3px 0;overflow-wrap:anywhere}',
 '.kb-log .lg-ok{color:var(--ok)}.kb-log .lg-warn{color:#8A5A00}.kb-log .lg-error{color:var(--ko)}',
 '[data-theme=dark] .kb-log .lg-warn{color:#F4CC8A}'
].join('');
document.head.appendChild(css);

// État de la vue : fiche à faire défiler, fiche en édition ('new' pour une création), filtre, fiches dépliées.
let FOCUS=null,EDIT=null,QUERY='';
const OPEN=new Set();
let POLL=null,BUSY=false;
const txt=s=>s?esc(s).replace(/\n/g,'<br>'):'<span class="m">—</span>';
const frDT=d=>d?new Date(d).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
const hhmmss=d=>d?new Date(d).toLocaleTimeString('fr-FR'):'';
const readB64=f=>new Promise((ok,ko)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=()=>ko(new Error('Lecture impossible.'));r.readAsDataURL(f)});

// Tant qu’un document est en cours, la page se rafraîchit toutes les 3 secondes.
// Une requête à la fois, et jamais pendant une saisie.
function poll(active){
 if(active&&!POLL){
  POLL=setInterval(async()=>{
   if(S.view!=='connaissance'||document.hidden||BUSY)return;
   const a=document.activeElement;
   if(a&&(a.tagName==='INPUT'||a.tagName==='TEXTAREA'||a.isContentEditable))return;
   BUSY=true;
   try{await load()}finally{BUSY=false}
  },3000);
 }
 if(!active&&POLL){clearInterval(POLL);POLL=null}
}

// Un document : nom, état, barre de progression, étape en cours, journal horodaté.
const importRow=i=>{
 const [label,cls]=IMPORT_STATE[i.status]||IMPORT_STATE.pending;
 const pct=Math.max(0,Math.min(100,Number(i.progress)||0));
 const barCls=i.status==='failed'?' fail':i.status==='done'?' ok':'';
 const summary=i.status==='done'
  ?`${i.result_count} macro(s) créée(s) ou mise(s) à jour · méthode : ${esc(i.method||'')}`
  :(i.status==='failed'?esc(i.error||'Erreur'):esc(i.stage||'En attente de traitement'));
 const log=(i.log||[]).slice(-80).map(e=>`<li class="lg-${esc(e.level)}"><b>${hhmmss(e.t)}</b> · ${esc(e.stage)} · ${esc(e.msg)}</li>`).join('');
 return `<div class="kb-imp">
  <div class="row static"><div class="grow0"><p class="t">${esc(i.filename)}</p>
   <p class="m">Ajouté le ${frDT(i.created_at)} par ${esc(i.uploader||'un membre')}${i.finished_at?' · terminé le '+frDT(i.finished_at):''}</p></div>
   <span class="abs-status ${cls}">${label} · ${pct} %</span></div>
  <div class="kb-prog${barCls}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
  <p class="m"><b>${esc(i.stage||'')}</b> — ${summary}</p>
  ${log?`<details ${i.status==='done'?'':'open'}><summary>Journal de l’extraction (${(i.log||[]).length} étape(s))</summary><ol class="kb-log">${log}</ol></details>`:''}
 </div>`;
};

const formHtml=(e,macros)=>{
 const linked=new Set(e?e.macro_ids.map(Number):[]);
 const opts=[...macros.values()].filter(m=>m.active||linked.has(Number(m.id)));
 return `<div class="card kb-form"${e?` id="kb-${e.id}"`:''}>
  <p class="sec">${e?'Modifier la fiche':'Nouvelle fiche'}</p>
  <label class="fld">Titre<input id="kb-title" maxlength="120" value="${esc(e?.title||'')}" placeholder="Ex. Remboursement dans les 14 jours"></label>
  ${FIELDS.map(([k,l,h])=>`<label class="fld">${l}<span class="hint">${h}</span><textarea id="kb-${k}" maxlength="4000">${esc(e?.[k]||'')}</textarea></label>`).join('')}
  <p class="sec">Macros liées</p>
  <div class="kb-links">${opts.map(m=>`<label class="chk"><input type="checkbox" class="kb-mac" value="${m.id}" ${linked.has(Number(m.id))?'checked':''}> ${esc(m.name)}</label>`).join('')||'<p class="m">Aucune macro. Importez un document ou créez-en une dans Macros.</p>'}</div>
  <div class="acts"><button data-a="kbSave" data-id="${e?e.id:''}">Enregistrer la fiche</button><button class="g" data-a="kbCancel">Annuler</button>${e?`<button class="danger" data-a="kbDel" data-id="${e.id}">Supprimer</button>`:''}</div>
 </div>`;
};

reg.views.connaissance=async()=>{
 const [kb,mac,imp]=await Promise.all([
  api('macros?view=kb'),
  api('macros'),
  api('team?module=kb-import&view=imports')
 ]);
 const macros=new Map(mac.macros.map(m=>[Number(m.id),m]));
 const owner=isOwner();
 poll(imp.pending);

 // Fiche demandée depuis un ticket : dépliée, puis amenée à l’écran après le rendu.
 const scrollTo=FOCUS;
 if(FOCUS!=null){OPEN.add(FOCUS);FOCUS=null}
 if(scrollTo!=null){
  const behavior=matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth';
  setTimeout(()=>document.getElementById('kb-'+scrollTo)?.scrollIntoView({block:'start',behavior}),0);
 }

 const term=QUERY.toLowerCase();
 const match=e=>!term||[e.title,...FIELDS.map(([k])=>e[k])].some(v=>String(v||'').toLowerCase().includes(term));
 const list=kb.entries.filter(match);

 const card=e=>{
  if(owner&&EDIT===e.id)return formHtml(e,macros);
  const linked=e.macro_ids.map(id=>macros.get(Number(id))).filter(Boolean);
  const open=OPEN.has(e.id);
  return `<div class="card kb-card" id="kb-${e.id}">
   <div class="row static"><div class="grow0"><p class="t">${esc(e.title)}</p><p class="m">${linked.length?linked.map(m=>`<span class="chip">${esc(m.name)}</span>`).join(' '):'Aucune macro liée'}</p></div>
   <div class="tags"><button class="g" data-a="kbToggle" data-id="${e.id}" aria-expanded="${open}">${open?'Replier':'Ouvrir'}</button>${owner?`<button class="g" data-a="kbEdit" data-id="${e.id}">Modifier</button>`:''}</div></div>
   ${open?FIELDS.map(([k,l])=>`<div class="kb-sec"><p class="sec">${l}</p><div class="note">${txt(e[k])}</div></div>`).join(''):''}
  </div>`;
 };

 const empty=kb.entries.length
  ?'Aucune fiche ne correspond à la recherche.'
  :'Aucune fiche pour le moment. Téléversez un document de macros ci-dessus.';

 return `<h1>Base de connaissances</h1>
 <div class="card">
  <p class="m">Chaque macro est un modèle de réponse. Une fiche explique dans quel cas l’utiliser, comment l’adapter et ce qu’il faut éviter. Toute l’équipe peut la consulter.</p>
 </div>

 <div class="card">
  <p class="sec">Importer des macros depuis un document</p>
  <p class="m">Déposez un document qui contient vos modèles de réponse. Le système ne retient que les macros, même si le document contient d’autres informations, puis les crée ou les met à jour. Suivez l’avancement ci-dessous.</p>
  <div class="abs-up"><input type="file" id="kb-file" accept="${IMPORT_ACCEPT}"><button data-a="kbImport">Téléverser le document</button></div>
  <p class="hint">PDF (texte sélectionnable), Word .docx, Excel .xlsx, CSV, TXT ou MD. 2,5 Mo maximum. Avec une clé Anthropic (Connexions), l’analyse porte sur le sens du document. Sans clé, écrivez chaque macro sous la forme « Nom : … » puis « Texte : … ». Un ancien .doc ou .xls doit être enregistré au format récent.</p>
  ${imp.items.length?`<p class="sec abs-sec">Documents téléversés</p>${imp.items.map(importRow).join('')}`:''}
 </div>

 ${owner&&EDIT==='new'?formHtml(null,macros):''}
 <div class="bar2"><input value="${esc(QUERY)}" placeholder="Rechercher dans la base" data-c="kbq">${owner&&EDIT!=='new'?'<button data-a="kbNew">+ Nouvelle fiche</button>':''}</div>
 ${list.map(card).join('')||`<div class="card"><p class="m">${empty}</p></div>`}`;
};

// Fiche de la macro d’un ticket : bloc inséré dans la fiche, avec un bouton par fiche liée.
export async function kbCardFor(macroId){
 if(!macroId)return '';
 const d=await api('macros?view=kb').catch(()=>null);
 const list=(d?.entries||[]).filter(e=>e.macro_ids.includes(Number(macroId)));
 if(!list.length)return '';
 return `<div class="card"><p class="sec">Base de connaissances de cette macro</p>${list.map(e=>`<div class="kv"><span>${esc(e.title)}</span><button class="g" data-a="kbOpen" data-id="${e.id}">Ouvrir la fiche</button></div>`).join('')}</div>`;
}

// La fiche d’un ticket enrichie du bloc de connaissances. Le repère d’insertion est la ligne du journal du ticket.
const baseTicket=reg.views.ticket;
reg.views.ticket=async()=>{
 const html=await baseTicket();
 const card=await kbCardFor(S.ticket?.macro_id);
 const anchor='<div class="card"><p class="sec">Journal du ticket</p>';
 // Fonction de remplacement : un « $ » dans un titre de fiche ne doit pas être interprété.
 return card&&html.includes(anchor)?html.replace(anchor,()=>card+anchor):html;
};

reg.act.kbImport=async()=>{
 const f=document.getElementById('kb-file')?.files?.[0];
 if(!f){say('Choisissez un document.',false);return}
 if(f.size>IMPORT_MAX){say('Fichier trop volumineux : 2,5 Mo maximum.',false);return}
 try{
  const data=await readB64(f);
  await api('team?module=kb-import&action=upload',{body:{filename:f.name,data}});
  say('Document reçu. Le traitement commence : suivez la progression ci-dessous.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.act.kbOpen=el=>{FOCUS=Number(el.dataset.id);EDIT=null;return go('connaissance')};
reg.act.kbToggle=el=>{
 const id=Number(el.dataset.id);
 OPEN.has(id)?OPEN.delete(id):OPEN.add(id);
 return load();
};
reg.act.kbNew=()=>{EDIT='new';return load()};
reg.act.kbEdit=el=>{EDIT=Number(el.dataset.id);OPEN.add(EDIT);return load()};
reg.act.kbCancel=()=>{EDIT=null;return load()};

reg.act.kbSave=async el=>{
 const v=k=>document.getElementById('kb-'+k)?.value??'';
 const title=v('title').trim();
 if(!title){say('Le titre est obligatoire.',false);return load()}
 const id=el.dataset.id?Number(el.dataset.id):null;
 const body={id,title};
 for(const [k] of FIELDS)body[k]=v(k);
 try{
  const r=await api('macros?action=kb-save',{body});
  const macro_ids=[...document.querySelectorAll('.kb-mac:checked')].map(i=>Number(i.value));
  await api('macros?action=kb-link',{body:{id:r.id,macro_ids}});
  EDIT=null;OPEN.add(r.id);
  say('Fiche enregistrée.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.act.kbDel=async el=>{
 if(!confirm('Supprimer cette fiche ? Les macros ne sont pas modifiées.'))return load();
 try{await api('macros?action=kb-delete',{body:{id:Number(el.dataset.id)}});EDIT=null;say('Fiche supprimée.')}
 catch(e){say(e.message,false)}
 return load();
};

reg.chg.kbq=el=>{QUERY=el.value.trim();return load()};
