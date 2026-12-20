// Base de connaissances : trois sous-onglets en haut de page.
// « Téléversement » : import de documents, progression, journal, retrait des échecs.
// « Macros » : liste des macros de l’équipe, 10 par page, avec nom, raccourci, origine et texte.
// « Fiches » : fiches de connaissances liées aux macros, 10 par page, avec suivi d’enregistrement.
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
const SAVE_STEPS=['Contrôle des champs','Enregistrement de la fiche','Liaison des macros','Terminé'];
const SUBS=[['import','Téléversement'],['macros','Macros'],['fiches','Fiches']];
// Nombre d’éléments affichés par page dans les listes de macros et de fiches.
const PAGE_SIZE=10;

const css=document.createElement('style');
css.textContent=[
 '.kb-form textarea{min-height:110px}',
 '.kb-links{display:flex;flex-direction:column;gap:6px;margin:6px 0}',
 '.kb-sec{margin-top:10px}.kb-sec .note{margin-top:4px}',
 '.kb-imp{border-top:.5px solid var(--line);padding:12px 0}.kb-imp:first-of-type{border-top:0}',
 '.kb-imp-head{display:flex;align-items:flex-start;gap:10px}',
 '.kb-imp-head .grow0{min-width:0}',
 '.kb-imp-side{display:flex;align-items:center;gap:8px;flex:0 0 auto}',
 '.kb-x{width:32px;height:32px;padding:0;border-radius:50%;font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center;color:var(--ko);border:.5px solid var(--ko);background:transparent}',
 '.kb-x:hover:not(:disabled){background:var(--ko);color:#fff;transform:none;filter:none}',
 '.kb-prog{height:10px;background:var(--card2);border-radius:6px;overflow:hidden;margin:8px 0 6px}',
 '.kb-prog i{display:block;height:100%;width:0;background:var(--or);transition:width .4s ease}',
 '.kb-prog.ok i{background:var(--ok)}.kb-prog.fail i{background:var(--ko)}',
 '.kb-log{margin:6px 0 0;padding-left:18px;font-size:12px;color:var(--m);max-height:220px;overflow:auto}',
 '.kb-log li{margin:3px 0;overflow-wrap:anywhere}',
 '.kb-log .lg-info{color:var(--m)}.kb-log .lg-ok{color:var(--ok)}',
 '.kb-log .lg-warn{color:#8A5A00}.kb-log .lg-error{color:var(--ko)}',
 '[data-theme=dark] .kb-log .lg-warn{color:#F4CC8A}',
 '.kb-job{margin-bottom:14px}',
 '.kb-job .kb-close{float:right;margin-left:10px}',
 '.kb-mac-filter{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}',
 '.kb-mac-body{margin-top:8px}',
 '.kb-subtabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 14px}',
 '.kb-subtabs .pill{font-weight:600;padding:8px 14px}',
 '.kb-count{font-size:12px;color:var(--m);margin-left:4px}',
 '.kb-pager{display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap;margin:14px 0 6px}',
 '.kb-pager button{min-width:38px;height:38px;padding:0 10px;display:inline-flex;align-items:center;justify-content:center}',
 '.kb-pager .pg-num{background:transparent;color:var(--br);border:.5px solid var(--line)}',
 '.kb-pager .pg-num.on{background:var(--orb);color:#fff;border-color:var(--orb)}',
 '.kb-pager .pg-arrow{background:var(--card);color:var(--br);border:.5px solid var(--br)}',
 '.kb-pager button:disabled{opacity:.35;cursor:not-allowed}',
 '.kb-pager .pg-gap{color:var(--m);padding:0 4px}',
 '.kb-range{font-size:12px;color:var(--m);text-align:center;margin:0 0 6px}'
].join('');
document.head.appendChild(css);

// État de la vue : sous-onglet, fiche à faire défiler, fiche en édition ('new' pour une création), filtre, page.
let SUB='import',FOCUS=null,EDIT=null,QUERY='',MFILTER='tous';
let MPAGE=1,FPAGE=1;
const OPEN=new Set(),MOPEN=new Set();
let POLL=null,BUSY=false,SAVEJOB=null;

const txt=s=>s?esc(s).replace(/\n/g,'<br>'):'<span class="m">—</span>';
const frDT=d=>d?new Date(d).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
const hhmmss=d=>d?new Date(d).toLocaleTimeString('fr-FR'):'';
const readB64=f=>new Promise((ok,ko)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=()=>ko(new Error('Lecture impossible.'));r.readAsDataURL(f)});

// Découpe une liste en pages. Renvoie la page demandée, bornée au nombre réel de pages.
function paginate(items,page){
 const pages=Math.max(1,Math.ceil(items.length/PAGE_SIZE));
 const p=Math.min(Math.max(1,page),pages);
 const start=(p-1)*PAGE_SIZE;
 return {slice:items.slice(start,start+PAGE_SIZE),page:p,pages,from:items.length?start+1:0,to:Math.min(start+PAGE_SIZE,items.length),total:items.length};
}

// Barre de pages : flèche gauche, numéros autour de la page courante, flèche droite.
// L’action porte le nom de la liste (macros ou fiches) et le numéro demandé.
function pager(pg,action){
 if(pg.pages<=1)return '';
 const nums=[];
 for(let i=1;i<=pg.pages;i++){
  if(i===1||i===pg.pages||Math.abs(i-pg.page)<=2)nums.push(i);
  else if(nums[nums.length-1]!=='…')nums.push('…');
 }
 const btns=nums.map(n=>n==='…'
  ?'<span class="pg-gap">…</span>'
  :`<button class="pg-num${n===pg.page?' on':''}" data-a="${action}" data-p="${n}"${n===pg.page?' disabled':''}>${n}</button>`).join('');
 return `<nav class="kb-pager" aria-label="Pages">
  <button class="pg-arrow" data-a="${action}" data-p="${pg.page-1}"${pg.page<=1?' disabled':''} aria-label="Page précédente">←</button>
  ${btns}
  <button class="pg-arrow" data-a="${action}" data-p="${pg.page+1}"${pg.page>=pg.pages?' disabled':''} aria-label="Page suivante">→</button>
 </nav>
 <p class="kb-range">Éléments ${pg.from} à ${pg.to} sur ${pg.total}</p>`;
}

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

// Un téléversement : nom, état, barre de progression, étape, journal horodaté, « × » s’il a échoué.
const importRow=i=>{
 const [label,cls]=IMPORT_STATE[i.status]||IMPORT_STATE.pending;
 const pct=Math.max(0,Math.min(100,Number(i.progress)||0));
 const barCls=i.status==='failed'?' fail':i.status==='done'?' ok':'';
 const summary=i.status==='done'
  ?`${i.result_count} macro(s) créée(s) ou mise(s) à jour · méthode : ${esc(i.method||'')}`
  :(i.status==='failed'?esc(i.error||'Erreur'):esc(i.stage||'En attente de traitement'));
 const log=(i.log||[]).slice(-80).map(e=>`<li class="lg-${esc(e.level)}"><b>${hhmmss(e.t)}</b> · ${esc(e.stage)} · ${esc(e.msg)}</li>`).join('');
 const x=i.status==='failed'&&i.can_delete
  ?`<button class="kb-x" data-a="impDel" data-id="${i.id}" title="Retirer ce téléversement échoué" aria-label="Retirer ce téléversement">×</button>`
  :'';
 return `<div class="kb-imp">
  <div class="kb-imp-head">
   <div class="grow0"><p class="t">${esc(i.filename)}</p>
    <p class="m">Ajouté le ${frDT(i.created_at)} par ${esc(i.uploader||'un membre')}${i.finished_at?' · terminé le '+frDT(i.finished_at):''}</p></div>
   <div class="kb-imp-side"><span class="abs-status ${cls}">${label} · ${pct} %</span>${x}</div>
  </div>
  <div class="kb-prog${barCls}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
  <p class="m"><b>${esc(i.stage||'')}</b> — ${summary}</p>
  ${log?`<details ${i.status==='done'?'':'open'}><summary>Journal de l’extraction (${(i.log||[]).length} étape(s))</summary><ol class="kb-log">${log}</ol></details>`:''}
 </div>`;
};

// Carte de suivi d’un enregistrement de fiche : pourcentage, étape, journal.
function jobHtml(j){
 const cls=j.state==='error'?' fail':j.state==='done'?' ok':'';
 const status=j.state==='error'?'Échec':j.state==='done'?'Terminé':'En cours';
 return `<div class="card kb-job">
  <button class="g kb-close" data-a="jobClose" title="Masquer ce suivi">Masquer</button>
  <p class="sec">${esc(j.title)} · ${status}</p>
  <div class="kb-prog${cls}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${j.pct}"><i style="width:${j.pct}%"></i></div>
  <p class="m"><b>${j.pct} %</b> · ${esc(j.stage)}</p>
  <ol class="kb-log">${j.log.map(l=>`<li class="lg-${esc(l.level)}"><b>${hhmmss(l.t)}</b> · ${esc(l.msg)}</li>`).join('')}</ol>
 </div>`;
}
function paintJob(){
 const zone=document.getElementById('job-zone');
 if(zone)zone.innerHTML=SAVEJOB?jobHtml(SAVEJOB):'';
}
function jobStep(pct,stage,msg){
 if(!SAVEJOB)return;
 SAVEJOB.pct=pct;SAVEJOB.stage=stage;
 SAVEJOB.log.push({t:new Date().toISOString(),level:'info',msg});
 paintJob();
}
function jobNote(level,msg){
 if(!SAVEJOB)return;
 SAVEJOB.log.push({t:new Date().toISOString(),level,msg});
 paintJob();
}

const formHtml=(e,macros)=>{
 const linked=new Set(e?e.macro_ids.map(Number):[]);
 const opts=[...macros.values()].filter(m=>m.active||linked.has(Number(m.id)));
 return `<div class="card kb-form"${e?` id="kb-${e.id}"`:''}>
  <p class="sec">${e?'Modifier la fiche':'Nouvelle fiche'}</p>
  <label class="fld">Titre<input id="kb-title" maxlength="120" value="${esc(e?.title||'')}" placeholder="Ex. Remboursement dans les 14 jours"></label>
  ${FIELDS.map(([k,l,h])=>`<label class="fld">${l}<span class="hint">${h}</span><textarea id="kb-${k}" maxlength="4000">${esc(e?.[k]||'')}</textarea></label>`).join('')}
  <p class="sec">Macros liées</p>
  <div class="kb-links">${opts.map(m=>`<label class="chk"><input type="checkbox" class="kb-mac" value="${m.id}" ${linked.has(Number(m.id))?'checked':''}> ${esc(m.name)}</label>`).join('')||'<p class="m">Aucune macro. Importez un document ou créez-en une dans l’onglet Macros.</p>'}</div>
  <div class="acts"><button data-a="kbSave" data-id="${e?e.id:''}">Enregistrer la fiche</button><button class="g" data-a="kbCancel">Annuler</button>${e?`<button class="danger" data-a="kbDel" data-id="${e.id}">Supprimer</button>`:''}</div>
 </div>`;
};

// Une macro : nom, raccourci, origine, et le texte complet lorsqu’on déplie la carte.
function macroCard(m,owner){
 const open=MOPEN.has(m.id);
 const src=m.source_filename?`Issue du document « ${esc(m.source_filename)} »`:'Saisie à la main';
 return `<div class="kb-imp">
  <div class="kb-imp-head">
   <div class="grow0"><p class="t">${esc(m.name)}</p>
    <p class="m">${m.shortcut?`<span class="chip">/${esc(m.shortcut)}</span> `:''}${src}${m.active?'':' · désactivée'}</p></div>
   <div class="kb-imp-side"><button class="g" data-a="macToggle" data-id="${m.id}" aria-expanded="${open}">${open?'Replier':'Lire'}</button>${owner?'<button class="g" data-a="kbGoMacros">Modifier</button>':''}</div>
  </div>
  ${open?`<div class="note kb-mac-body"><small>Texte de la macro</small>${txt(m.body)}</div>`:''}
 </div>`;
}

// Sous-onglet Macros : filtres, recherche, puis 10 macros par page.
function macrosView(items,owner){
 const term=QUERY.toLowerCase();
 const filtered=items.filter(m=>{
  if(MFILTER==='doc'&&!m.source_filename)return false;
  if(MFILTER==='manu'&&m.source_filename)return false;
  return !term||[m.name,m.body,m.shortcut].some(v=>String(v||'').toLowerCase().includes(term));
 });
 const pg=paginate(filtered,MPAGE);
 MPAGE=pg.page;
 const chip=(k,l)=>`<button class="pill ${MFILTER===k?'on':''}" data-a="kbMFilter" data-k="${k}">${l}</button>`;
 return `<div class="card">
  <p class="sec">Macros de l’équipe <span class="kb-count">(${items.length})</span></p>
  <p class="m">Chaque macro est listée avec son nom et son raccourci. Dépliez-la pour lire son texte complet. La modification se fait dans l’onglet Macros de la rubrique Macros.</p>
  <div class="kb-mac-filter">${chip('tous','Toutes')}${chip('doc','Issues d’un document')}${chip('manu','Saisies à la main')}</div>
 </div>
 <div class="bar2"><input value="${esc(QUERY)}" placeholder="Rechercher une macro, un raccourci ou un mot" data-c="kbq"></div>
 <div class="card">${pg.slice.map(m=>macroCard(m,owner)).join('')||'<p class="m">Aucune macro ne correspond. Téléversez un document dans l’onglet Téléversement, ou créez une macro dans l’onglet Macros.</p>'}</div>
 ${pager(pg,'macPage')}`;
}

// Sous-onglet Téléversement : zone de dépôt, progression et journal des documents.
function importView(imp){
 return `<div class="card">
  <p class="sec">Téléverser un document de macros</p>
  <p class="m">Déposez un document qui contient vos modèles de réponse. Le système ne retient que les macros, même si le document contient d’autres informations, puis les crée ou les met à jour. Suivez l’avancement ci-dessous.</p>
  <div class="abs-up"><input type="file" id="kb-file" accept="${IMPORT_ACCEPT}"><button data-a="kbImport">Téléverser le document</button></div>
  <p class="hint">PDF (texte sélectionnable), Word .docx, Excel .xlsx, CSV, TXT ou MD. 2,5 Mo maximum. Avec une clé Anthropic (Connexions), l’analyse porte sur le sens du document. Sans clé, écrivez chaque macro sous la forme « Nom : … » puis « Texte : … ». Un ancien .doc ou .xls doit être enregistré au format récent.</p>
 </div>
 <div class="card">
  <p class="sec">Documents téléversés <span class="kb-count">(${imp.items.length})</span></p>
  ${imp.items.length?imp.items.map(importRow).join(''):'<p class="m">Aucun document téléversé pour le moment.</p>'}
 </div>`;
}

// Sous-onglet Fiches : recherche, formulaire, puis 10 fiches par page.
function fichesView(kb,macros,owner){
 const term=QUERY.toLowerCase();
 const match=e=>!term||[e.title,...FIELDS.map(([k])=>e[k])].some(v=>String(v||'').toLowerCase().includes(term));
 const filtered=kb.entries.filter(match);
 const pg=paginate(filtered,FPAGE);
 FPAGE=pg.page;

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
  :'Aucune fiche pour le moment. Créez-en une, ou importez un document de macros.';

 // Le formulaire de création reste en haut, hors pagination.
 return `${owner&&EDIT==='new'?formHtml(null,macros):''}
 <div class="bar2"><input value="${esc(QUERY)}" placeholder="Rechercher dans les fiches" data-c="kbq">${owner&&EDIT!=='new'?'<button data-a="kbNew">+ Nouvelle fiche</button>':''}</div>
 ${pg.slice.map(card).join('')||`<div class="card"><p class="m">${empty}</p></div>`}
 ${pager(pg,'fichePage')}`;
}

reg.views.connaissance=async()=>{
 const [kb,mac,imp,mm]=await Promise.all([
  api('macros?view=kb'),
  api('macros'),
  api('team?module=kb-import&view=imports'),
  api('team?module=kb-import&view=macros')
 ]);
 const macros=new Map(mac.macros.map(m=>[Number(m.id),m]));
 const owner=isOwner();
 poll(imp.pending);

 // Fiche demandée depuis un ticket : on ouvre l’onglet Fiches, la fiche est dépliée puis amenée à l’écran.
 const scrollTo=FOCUS;
 if(FOCUS!=null){OPEN.add(FOCUS);FOCUS=null;SUB='fiches'}
 if(scrollTo!=null){
  const behavior=matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth';
  setTimeout(()=>document.getElementById('kb-'+scrollTo)?.scrollIntoView({block:'start',behavior}),0);
 }

 // Sous-onglets placés en haut, juste sous le titre.
 const counts={import:imp.items.length,macros:mm.items.length,fiches:kb.entries.length};
 const tabs=`<div class="kb-subtabs" role="tablist">${SUBS.map(([k,l])=>
  `<button class="pill ${SUB===k?'on':''}" role="tab" aria-selected="${SUB===k}" data-a="kbTab" data-k="${k}">${l} (${counts[k]})</button>`).join('')}</div>`;

 let body='';
 if(SUB==='import'){
  body=`<div id="job-zone">${SAVEJOB?jobHtml(SAVEJOB):''}</div>${importView(imp)}`;
 }else if(SUB==='macros'){
  body=macrosView(mm.items,owner);
 }else{
  body=fichesView(kb,macros,owner);
 }

 return `<h1>Base de connaissances</h1>${tabs}${body}`;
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

// Changer de sous-onglet, de filtre ou de recherche remet la liste à la première page.
reg.act.kbTab=el=>{SUB=el.dataset.k;QUERY='';MPAGE=1;FPAGE=1;return load()};
reg.act.kbMFilter=el=>{MFILTER=el.dataset.k;MPAGE=1;return load()};
reg.act.macPage=el=>{MPAGE=Number(el.dataset.p)||1;return load()};
reg.act.fichePage=el=>{FPAGE=Number(el.dataset.p)||1;return load()};
reg.act.macToggle=el=>{const id=Number(el.dataset.id);MOPEN.has(id)?MOPEN.delete(id):MOPEN.add(id);return load()};
reg.act.kbGoMacros=()=>go('macros');
reg.act.jobClose=()=>{SAVEJOB=null;return load()};

// Retrait d’un téléversement échoué : la ligne disparaît. Les macros déjà créées restent.
reg.act.impDel=async el=>{
 try{
  await api('team?module=kb-import&action=delete',{body:{id:Number(el.dataset.id)}});
  say('Téléversement retiré.');
 }catch(e){say(e.message,false)}
 return load();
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

reg.act.kbOpen=el=>{FOCUS=Number(el.dataset.id);EDIT=null;SUB='fiches';return go('connaissance')};
reg.act.kbToggle=el=>{
 const id=Number(el.dataset.id);
 OPEN.has(id)?OPEN.delete(id):OPEN.add(id);
 return load();
};
reg.act.kbNew=()=>{EDIT='new';return load()};
reg.act.kbEdit=el=>{EDIT=Number(el.dataset.id);OPEN.add(EDIT);return load()};
reg.act.kbCancel=()=>{EDIT=null;return load()};

// Enregistrement d’une fiche avec suivi : chaque étape est affichée au fur et à mesure.
// En cas d’échec, le formulaire n’est pas réinitialisé : rien de ce qui a été saisi n’est perdu.
reg.act.kbSave=async el=>{
 const v=k=>document.getElementById('kb-'+k)?.value??'';
 const title=v('title').trim();
 if(!title){say('Le titre est obligatoire.',false);return}
 const id=el.dataset.id?Number(el.dataset.id):null;
 const body={id,title};
 for(const [k] of FIELDS)body[k]=v(k);
 const macro_ids=[...document.querySelectorAll('.kb-mac:checked')].map(i=>Number(i.value));

 SAVEJOB={title:`Enregistrement de la fiche « ${title} »`,state:'run',pct:0,stage:SAVE_STEPS[0],log:[]};
 SUB='fiches';
 jobStep(15,SAVE_STEPS[0],`Champs lus : titre, cinq consignes, ${macro_ids.length} macro(s) cochée(s).`);
 try{
  jobStep(35,SAVE_STEPS[1],'Envoi de la fiche au serveur…');
  const r=await api('macros?action=kb-save',{body});
  jobNote('ok',`Fiche enregistrée (n° ${r.id}).`);
  jobStep(65,SAVE_STEPS[2],`Liaison de ${macro_ids.length} macro(s)…`);
  await api('macros?action=kb-link',{body:{id:r.id,macro_ids}});
  jobNote('ok',`${macro_ids.length} macro(s) liée(s).`);
  SAVEJOB.pct=100;SAVEJOB.stage=SAVE_STEPS[3];SAVEJOB.state='done';
  jobNote('ok','Terminé.');
  EDIT=null;OPEN.add(r.id);
  say('Fiche enregistrée.');
  return load();
 }catch(e){
  SAVEJOB.state='error';
  jobNote('error',`Échec pendant « ${SAVEJOB.stage} » : ${e.message}`);
  say(e.message,false);
 }
};

reg.act.kbDel=async el=>{
 if(!confirm('Supprimer cette fiche ? Les macros ne sont pas modifiées.'))return load();
 try{await api('macros?action=kb-delete',{body:{id:Number(el.dataset.id)}});EDIT=null;say('Fiche supprimée.')}
 catch(e){say(e.message,false)}
 return load();
};

// La recherche remet aussi la pagination à zéro.
reg.chg.kbq=el=>{QUERY=el.value.trim();MPAGE=1;FPAGE=1;return load()};
