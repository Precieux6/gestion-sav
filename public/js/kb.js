// Base de connaissances liée aux macros : fiches lisibles par tous les membres, modifiables par le propriétaire.
// Chaque fiche décrit un cas, les types de réponses, les expéditeurs, les erreurs à éviter et la consigne de positionnement.
// Le texte est affiché échappé, sans HTML. Aucune donnée de client n’est demandée ni affichée ici.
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

// Styles des formulaires et des sections : ajoutés une seule fois.
const css=document.createElement('style');
css.textContent='.kb-form textarea{min-height:110px}.kb-links{display:flex;flex-direction:column;gap:6px;margin:6px 0}.kb-sec{margin-top:10px}.kb-sec .note{margin-top:4px}';
document.head.appendChild(css);

// État de la vue : fiche à faire défiler, fiche en édition ('new' pour une création), filtre, fiches dépliées.
let FOCUS=null,EDIT=null,QUERY='';
const OPEN=new Set();
// Texte affiché tel quel : échappé, retours à la ligne conservés.
const txt=s=>s?esc(s).replace(/\n/g,'<br>'):'<span class="m">—</span>';

const formHtml=(e,macros)=>{
 const linked=new Set(e?e.macro_ids.map(Number):[]);
 // Macros proposées : les actives, plus celles déjà liées à cette fiche même si elles sont désactivées.
 const opts=[...macros.values()].filter(m=>m.active||linked.has(Number(m.id)));
 return `<div class="card kb-form"${e?` id="kb-${e.id}"`:''}>
  <p class="sec">${e?'Modifier la fiche':'Nouvelle fiche'}</p>
  <label class="fld">Titre<input id="kb-title" maxlength="120" value="${esc(e?.title||'')}" placeholder="Ex. Remboursement dans les 14 jours"></label>
  ${FIELDS.map(([k,l,h])=>`<label class="fld">${l}<span class="hint">${h}</span><textarea id="kb-${k}" maxlength="4000">${esc(e?.[k]||'')}</textarea></label>`).join('')}
  <p class="sec">Macros liées</p>
  <div class="kb-links">${opts.map(m=>`<label class="chk"><input type="checkbox" class="kb-mac" value="${m.id}" ${linked.has(Number(m.id))?'checked':''}> ${esc(m.name)}</label>`).join('')||'<p class="m">Aucune macro. Créez-en dans Macros.</p>'}</div>
  <div class="acts"><button data-a="kbSave" data-id="${e?e.id:''}">Enregistrer la fiche</button><button class="g" data-a="kbCancel">Annuler</button>${e?`<button class="danger" data-a="kbDel" data-id="${e.id}">Supprimer</button>`:''}</div>
 </div>`;
};

// Vue : liste des fiches, recherche, détail déplié. Le propriétaire voit en plus les boutons de modification.
reg.views.connaissance=async()=>{
 const [kb,mac]=await Promise.all([api('macros?view=kb'),api('macros')]);
 const macros=new Map(mac.macros.map(m=>[Number(m.id),m]));
 const owner=isOwner();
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
  :(owner?'Aucune fiche pour le moment. Créez-en une pour les macros qui demandent des précisions.':'La base est vide pour le moment.');

 return `<h1>Base de connaissances</h1>
 <div class="card">
  <p class="m">Chaque macro est un modèle de réponse. Une fiche explique dans quel cas l’utiliser, comment l’adapter et ce qu’il faut éviter. Toute l’équipe peut la consulter.</p>
  ${owner?'<p class="hint">Ne notez ici aucune donnée personnelle de client : ni nom, ni adresse, ni message reçu.</p>':''}
  <div class="bar2"><input value="${esc(QUERY)}" placeholder="Rechercher dans la base" data-c="kbq">${owner&&EDIT!=='new'?'<button data-a="kbNew">+ Nouvelle fiche</button>':''}</div>
 </div>
 ${owner&&EDIT==='new'?formHtml(null,macros):''}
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
