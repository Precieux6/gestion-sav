// Relances, demandes de l’équipe (propriétaire), améliorations des brouillons (propriétaire).
import {esc,ago,S,api,reg,say,load,go,isOwner} from './core.js';

reg.views.relances=async()=>{
 const d=await api('admin?view=relances');
 const rows=d.items.map(i=>`<div class="row static"><div class="grow0"><p class="t">${esc(i.title)}</p><p class="m">${esc(i.ref||'')}${i.since_min?' · depuis '+ago(i.since_min):''}</p></div><button class="g" data-a="relItem" data-k="${i.kind}" data-id="${i.ticket_id||''}">${esc(i.action)}</button></div>`).join('');
 return `<h1>Relances</h1><div class="card"><p class="m">${isOwner()?'Éléments qui attendent votre décision. Traitez-les dès que vous êtes disponible.':'Vos demandes et relances en cours.'}</p></div>
 <div class="card">${rows||'<p class="m">Rien à relancer pour le moment.</p>'}</div>`;
};

reg.act.relItem=async el=>{
 const k=el.dataset.k,id=el.dataset.id;
 if(k==='invite')return go('equipe');
 if(k==='remind'){
  try{await api(`tickets?id=${id}&action=admin-remind`,{body:{}});say('Relance envoyée à l’administrateur.')}
  catch(e){say(e.message,false)}
  return load();
 }
 return go('ticket',{tid:+id});
};

reg.views.demandes=async()=>{
 const d=await api('admin?view=demandes');
 const items=d.items.map(r=>`<div class="card"><p class="t">${esc(r.customer_name||'Client')} · #${r.number}</p><p class="m">${esc(r.category)} · ${esc(r.requested_by||'')}</p>
  <div class="note"><small>Demande</small>${esc(r.situation)}</div>
  ${r.answer
   ?`<div class="note hi"><small>Réponse</small>${esc(r.answer)}</div>`
   :`<label class="fld">Votre réponse à l’agent<textarea id="ans-${r.id}" placeholder="Écrivez votre réponse ici"></textarea></label><div class="acts"><button data-a="adAns" data-r="${r.id}" data-t="${r.ticket_id}">Envoyer la réponse</button><button class="g" data-a="open" data-id="${r.ticket_id}">Ouvrir le ticket</button></div>`}
 </div>`).join('');
 return `<h1>Demandes de l’équipe</h1>${items||'<div class="card"><p class="m">Aucune demande en attente.</p></div>'}`;
};

// Une correction sensible n’affiche ni le texte ni d’action : elle sert seulement aux statistiques (comme dans la maquette).
reg.views.ameliore=async()=>{
 const d=await api('corrections');
 const rows=d.items.map(c=>c.sensitive
  ?`<div class="card"><p class="t">#${c.number} · sensible</p><p class="m">Correction comptée dans les statistiques seulement. Le texte n’est jamais repris dans les macros.</p></div>`
  :`<div class="card"><p class="t">#${c.number} · ${esc(c.macro_name||'Sans macro')}</p><p class="m">Brouillon généré</p><div class="note">${esc(c.draft_original)}</div><p class="m">Version envoyée par l’agent</p><div class="note">${esc(c.final_text)}</div>
   <div class="acts">${c.macro_id?`<button data-a="corrApply" data-id="${c.id}">Appliquer à la macro « ${esc(c.macro_name)} »</button>`:''}<button class="g" data-a="corrIgnore" data-id="${c.id}">Ignorer</button></div></div>`).join('');
 return `<h1>Améliorations</h1><div class="card"><p class="m">Chaque correction d’un agent sur un brouillon est conservée ici. Vous décidez de la reprendre ou non dans la macro. Le nom du client est remplacé par {p}.</p></div>${rows||'<div class="card"><p class="m">Aucune correction pour le moment.</p></div>'}`;
};

reg.act.corrApply=async el=>{
 try{await api('corrections?action=apply',{body:{id:+el.dataset.id}});say('Macro mise à jour.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.corrIgnore=async el=>{
 try{await api('corrections?action=ignore',{body:{id:+el.dataset.id}});say('Correction ignorée.')}
 catch(e){say(e.message,false)}
 return load();
};
