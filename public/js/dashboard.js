// Tableau de bord (tous), performance et statistiques (propriétaire).
// Les six cartes sont cliquables : chaque carte ouvre une fenêtre avec les 5 derniers éléments concernés,
// présentés comme la liste des tickets (avatar, statut coloré, pastilles), puis un bouton qui ouvre la vue complète.
import {esc,fmtDate,ago,S,api,reg,go,isOwner,openModal,closeModal,say,load} from './core.js';

const TITLE={
 open:'Tickets en cours',
 waiting:'En attente de vous',
 reminders:'Rappels à traiter',
 archived:'Archivés',
 delay:'Délai moyen de réponse',
 unchanged:'Envoyés sans modification'
};

// Bouton de bas de fenêtre : ouvre la vue complète correspondant à la carte.
const FULL={
 open:{label:'Ouvrir les tickets en cours',view:'tickets',filter:()=>{S.status='Tous';S.owner='';S.q='';S.tab=''}},
 waiting:{label:'Ouvrir les messages en attente de vous',view:'tickets',filter:()=>{S.status='Brouillon prêt';S.owner='';S.q='';S.tab=''}},
 reminders:{label:'Ouvrir les relances',view:'relances',filter:()=>{}},
 archived:{label:'Ouvrir les tickets archivés',view:'archives',filter:()=>{S.archive=''}},
 delay:{label:'Ouvrir les tickets répondus',view:'tickets',filter:()=>{S.status='Envoyé';S.owner='';S.q='';S.tab=''}},
 unchanged:{label:'Ouvrir les réponses envoyées',view:'tickets',filter:()=>{S.status='Envoyé';S.owner='';S.q='';S.tab=''}}
};

// Explication affichée en bas de fenêtre pour les deux indicateurs calculés.
const NOTE={
 delay:'Calcul : pour chaque ticket déjà répondu, on prend l’écart entre la réception du premier message du client et l’envoi de la première réponse. Le délai moyen de la carte est la moyenne de ces écarts sur tous les tickets répondus. Cette fenêtre montre les 5 derniers tickets répondus et leur délai.',
 unchanged:'Calcul : pour chaque ticket déjà répondu, la réponse est « sans modification » si l’agent l’a envoyée telle que le brouillon généré, sans correction. Le pourcentage de la carte est le nombre de ces réponses rapporté au nombre total de réponses envoyées. Cette fenêtre montre les 5 dernières réponses et leur statut.'
};

// Mêmes couleurs que la liste des tickets : une couleur stable par client.
const AVATAR_COLORS=['#E8702A','#2E7D32','#1565C0','#6A1B9A','#B3261E','#00838F','#AD6A00','#5D4037'];
const hashOf=s=>[...String(s||'')].reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,7);
const initialsOf=name=>{
 const parts=String(name||'?').trim().split(/\s+/).filter(Boolean);
 const a=(parts[0]||'?')[0],b=parts.length>1?parts[parts.length-1][0]:'';
 return (a+b).toUpperCase();
};
const statusClass=s=>({
 'Nouveau':'st-new','Brouillon prêt':'st-draft','Envoyé':'st-sent','Résolu':'st-done','Transmis à l’administrateur':'st-admin'
})[s]||'st-new';

// Ligne de ticket identique à la liste des tickets : avatar, nom, numéro, catégorie, aperçu, pastilles.
// « extra » : contenu supplémentaire à droite (délai, statut de réponse), placé à côté du statut.
function ticketLine(x,{preview='',status=null,meta='',extra='',action=true}={}){
 const seed=x.customer_name||x.customer_email||String(x.number);
 const hue=AVATAR_COLORS[hashOf(seed)%AVATAR_COLORS.length];
 const st=status??x.status;
 return `<div class="rt rt-static">
  <span class="rt-av" style="background:${hue}" aria-hidden="true">${esc(initialsOf(x.customer_name||x.customer_email))}</span>
  <span class="rt-body">
   <span class="rt-head">
    <span class="rt-name">${esc(x.customer_name||x.customer_email||'Client')}</span>
    <span class="rt-num">#${x.number}</span>
    ${x.category?`<span class="rt-cat">${esc(x.category)}</span>`:''}
   </span>
   ${preview?`<span class="rt-preview">${esc(preview)}</span>`:''}
   ${meta?`<span class="rt-meta">${meta}</span>`:''}
  </span>
  <span class="rt-side">
   ${extra}
   ${st?`<span class="rt-status ${statusClass(st)}">${esc(st)}</span>`:''}
   ${action?`<button class="g rt-open" data-a="dashOpen" data-id="${x.id}">Ouvrir</button>`:''}
  </span>
 </div>`;
}

// Carte « rappel » : même présentation, sans avatar de client (il s’agit d’une action).
function reminderLine(i){
 return `<div class="rt rt-static">
  <span class="rt-av rt-av-alert" aria-hidden="true">!</span>
  <span class="rt-body">
   <span class="rt-head"><span class="rt-name">${esc(i.title)}</span></span>
   <span class="rt-preview">${esc(i.ref||'')}${i.since_min?' · depuis '+ago(i.since_min):''}</span>
  </span>
  <span class="rt-side">
   ${i.ticket_id?`<button class="g rt-open" data-a="dashOpen" data-id="${i.ticket_id}">Ouvrir</button>`:''}
  </span>
 </div>`;
}

// Contenu de la fenêtre, selon la carte.
function listHtml(k,d){
 const wrap=(rows,empty)=>`<div class="rt-list">${rows.join('')||`<div class="rt-empty"><p class="m">${empty}</p></div>`}</div>`;

 if(k==='open')return wrap(d.items.map(x=>ticketLine(x,{
  preview:x.category?'':'',
  meta:`<span class="rt-when">${esc(fmtDate(x.updated_at))}</span>`
 })),'Aucun ticket en cours.');

 if(k==='waiting')return wrap(d.items.map(x=>{
  const reply=x.sensitive
   ?'<p class="rt-note">Ticket sensible : la réponse se rédige dans la fiche du ticket.</p>'
   :`<div class="rt-reply"><textarea id="dr-${x.id}" class="dl-reply" placeholder="Votre réponse au client"></textarea>
      <div class="acts"><button data-a="dashReply" data-id="${x.id}">Envoyer la réponse</button></div></div>`;
  return `<div class="rt-block">${ticketLine(x,{preview:x.preview||'',meta:`<span class="rt-when">${esc(fmtDate(x.updated_at))}</span>`})}${reply}</div>`;
 }),'Aucun message en attente de réponse.');

 if(k==='reminders')return wrap(d.items.map(reminderLine),'Rien à relancer pour le moment.');

 if(k==='archived')return wrap(d.items.map(x=>ticketLine(x,{
  status:'Résolu',
  meta:`<span class="rt-when">Résolu le ${esc(fmtDate(x.resolved_at))}</span>`
 })),'Aucun ticket archivé.');

 if(k==='delay')return wrap(d.items.map(x=>ticketLine(x,{
  status:'Envoyé',
  meta:`<span class="rt-when">Reçu le ${esc(fmtDate(x.created_at))} · répondu le ${esc(fmtDate(x.first_reply_at))}</span>`,
  extra:`<span class="rt-pill">${x.h==null?'–':x.h+' h'}</span>`
 })),'Aucun ticket répondu pour le moment.');

 if(k==='unchanged')return wrap(d.items.map(x=>ticketLine(x,{
  status:'Envoyé',
  meta:`<span class="rt-when">Répondu le ${esc(fmtDate(x.first_reply_at))}</span>`,
  extra:`<span class="rt-pill ${x.corrected?'rt-pill-warn':'rt-pill-ok'}">${x.corrected?'Corrigé':'Sans modification'}</span>`
 })),'Aucune réponse envoyée pour le moment.');

 return '<p class="m">Vue inconnue.</p>';
}

function modalHtml(k,d){
 const note=NOTE[k]?`<p class="rt-foot">${esc(NOTE[k])}</p>`:'';
 const full=FULL[k]?`<button class="dash-full" data-a="dashFull" data-k="${k}">${esc(FULL[k].label)}</button>`:'';
 return `<div class="mbox dash-modal"><div class="mbody">
<p class="dash-title">${esc(TITLE[k]||'')}</p>
${listHtml(k,d)}
${full}
${note}
</div><div class="mfoot"><button class="g" data-a="closeModal">Fermer</button></div></div>`;
}

reg.views.dash=async()=>{
 const d=await api('admin?view=dash');
 const t=isOwner()?await api('team'):null;
 const resolved=d.statuses.find(s=>s.status==='Résolu')?.count||0;
 const open=Math.max(0,d.total-resolved);
 const avg=d.avg_delay_h==null?'–':d.avg_delay_h+' h';
 const unch=d.unchanged_pct==null?'–':d.unchanged_pct+' %';
 const cards=[
  ['open','Tickets en cours',open],
  ['waiting','En attente de vous',d.waiting],
  ['reminders','Rappels à traiter',d.reminders],
  ['archived','Archivés',resolved],
  ['delay','Délai moyen',avg],
  ['unchanged','Envoyés sans modification',unch]
 ];
 const kpis=cards.map(([k,l,v])=>`<button class="dcard" data-a="dashCard" data-k="${k}"><span>${esc(l)}</span><b>${esc(v)}</b></button>`).join('');
 const fam=d.families.map(f=>{const max=Math.max(1,...d.families.map(x=>x.n));return `<div class="barrow"><span>${esc(f.category)}</span><b>${f.n}</b></div><div class="bar"><i style="width:${Math.round(f.n/max*100)}%"></i></div>`}).join('')||'<p class="m">Aucun ticket pour le moment.</p>';
 const sts=d.statuses.map(s=>`<button class="row" data-a="statusGo" data-s="${esc(s.status)}"><span>${esc(s.status)}</span><span class="tag">${s.count}</span></button>`).join('');
 const team=t?`<div class="card"><p class="sec">Équipe · vue du propriétaire</p>${t.members.map(m=>`<div class="kv"><span>${esc(m.name)}</span><span>${m.absent?'Absent':'Disponible'} · ${m.open_tickets} ticket(s) en charge</span></div>`).join('')}</div>`:'';
 return `<h1>Tableau de bord</h1>
 <div class="dcards">${kpis}</div>
 ${team}
 <div class="card"><p class="sec">Familles de demandes</p>${fam}</div>
 <div class="card"><p class="sec">Statuts</p>${sts}<p class="m">${esc(d.status_note)}</p></div>`;
};

// Ouvre la fenêtre de la carte cliquée, avec les 5 derniers éléments.
reg.act.dashCard=async el=>{
 const k=el.dataset.k;
 const d=k==='reminders'
  ?await api('admin?view=relances')
  :await api(`admin?view=dash-list&kind=${encodeURIComponent(k)}`);
 openModal(modalHtml(k,d));
};

// Ouvre la fiche du ticket, la fenêtre se ferme.
reg.act.dashOpen=el=>{closeModal();return go('ticket',{tid:+el.dataset.id})};

// Ouvre la vue complète correspondant à la carte, avec son filtre.
reg.act.dashFull=el=>{
 const k=el.dataset.k,cfg=FULL[k];
 if(!cfg)return;
 closeModal();
 cfg.filter();
 return go(cfg.view);
};

// Réponse depuis la fenêtre : même file d’envoi que la fiche (60 secondes, annulable).
reg.act.dashReply=async el=>{
 const id=el.dataset.id;
 const text=(document.getElementById('dr-'+id)?.value||'').trim();
 if(!text){say('Écrivez votre réponse avant de l’envoyer.',false);return}
 try{
  await api(`tickets?id=${id}&action=queue`,{body:{text}});
 }catch(e){
  if(e.code!=='owner')throw e;
  if(!confirm(`${e.owner} a pris ce ticket en charge. Reprendre la prise en charge pour répondre ?`))return;
  await api(`tickets?id=${id}&action=queue`,{body:{text,takeover:true}});
 }
 closeModal();
 say('Réponse programmée : elle partira dans 60 secondes, annulable depuis la fiche du ticket.');
 return load();
};

reg.act.statusGo=el=>{S.status=el.dataset.s;S.owner='';S.q='';S.tab='';go('tickets')};

reg.views.perf=async()=>{
 const d=await api('team?view=perf');
 return `<h1>Performance par agent</h1><div class="card"><p class="m">Indicateurs par membre de l’équipe, sans données personnelles des clients.</p>
 ${d.agents.map(a=>`<div class="kv"><span>${esc(a.name)}</span><span>${a.handled} ticket(s) traités · délai ${a.delay_h??'–'} h · sans modification ${a.unchanged_pct??'–'} %</span></div>`).join('')||'<p class="m">Aucun agent dans l’équipe.</p>'}</div>`;
};

// Libellé de jour à partir de la date ISO (AAAA-MM-JJ), sans décalage de fuseau.
const dayLabel=iso=>{
 const [y,m,dd]=String(iso).split('-').map(Number);
 return new Date(Date.UTC(y,m-1,dd)).toLocaleDateString('fr-FR',{weekday:'short',day:'2-digit',timeZone:'UTC'});
};

reg.views.stats=async()=>{
 const d=await api('admin?view=stats');
 const days=Array.isArray(d.days)?d.days:[];
 const total=days.reduce((n,x)=>n+(x.n||0),0);
 const max=Math.max(1,...days.map(x=>x.n||0));
 const warn=d.warning?`<div class="notice ko">${esc(d.warning)}</div>`:'';
 const bars=days.map(x=>`<div class="barrow"><span>${dayLabel(x.day)}</span><b>${x.n||0}</b></div><div class="bar"><i style="width:${Math.round((x.n||0)/max*100)}%"></i></div>`).join('');
 const motifs=(d.motifs||[]).map(m=>`<div class="kv"><span>${esc(m.category)}</span><span>${m.n} demandes · à clarifier dans la FAQ</span></div>`).join('')||'<p class="m">Aucun motif ne se répète encore.</p>';
 // L’enquête de satisfaction n’est pas encore branchée (ni envoi, ni collecte) : le réglage est désactivé pour ne pas tromper.
 return `<h1>Statistiques</h1>
 ${warn}
 <div class="card"><p class="sec">Tickets reçus sur 7 jours · ${total} au total</p>${bars}</div>
 <div class="card"><p class="sec">Motifs fréquents</p>${motifs}<p class="m">Un motif récurrent signale une page ou une FAQ à clarifier.</p></div>
 <div class="card"><p class="sec">Satisfaction client</p><p class="m">Pas encore de réponses à l’enquête.</p>
 <label class="chk"><input type="checkbox" disabled> Envoyer une enquête à la clôture de chaque ticket</label>
 <p class="hint">Bientôt disponible : l’envoi et la collecte des réponses ne sont pas encore en place.</p></div>`;
};
