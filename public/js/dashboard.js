// Tableau de bord (tous), performance et statistiques (propriétaire).
import {esc,S,api,reg,go,kc,isOwner} from './core.js';

reg.views.dash=async()=>{
 const d=await api('admin?view=dash');
 const t=isOwner()?await api('team'):null;
 const resolved=d.statuses.find(s=>s.status==='Résolu')?.count||0;
 const open=Math.max(0,d.total-resolved);
 const info={
  delai:`Délai moyen : ${d.avg_delay_h==null?'–':d.avg_delay_h+' h'}, calculé entre la réception du message et l’envoi de la réponse, sur les tickets déjà répondus.`,
  unch:`${d.unchanged_pct==null?'–':d.unchanged_pct+' %'} des réponses envoyées sont parties telles que le brouillon généré, sans correction.`
 };
 const max=Math.max(1,...d.families.map(f=>f.n));
 const fam=d.families.map(f=>`<div class="barrow"><span>${esc(f.category)}</span><b>${f.n}</b></div><div class="bar"><i style="width:${Math.round(f.n/max*100)}%"></i></div>`).join('')||'<p class="m">Aucun ticket pour le moment.</p>';
 const sts=d.statuses.map(s=>`<button class="row" data-a="statusGo" data-s="${esc(s.status)}"><span>${esc(s.status)}</span><span class="tag">${s.count}</span></button>`).join('');
 const team=t?`<div class="card"><p class="sec">Équipe · vue du propriétaire</p>${t.members.map(m=>`<div class="kv"><span>${esc(m.name)}</span><span>${m.absent?'Absent':'Disponible'} · ${m.open_tickets} ticket(s) en charge</span></div>`).join('')}</div>`:'';
 return `<h1>Tableau de bord</h1>
 <div class="card"><div class="kpi">
  ${kc('go','data-v="tickets"','Tickets en cours',open)}
  ${kc('statusGo','data-s="Brouillon prêt"','En attente de vous',d.waiting)}
  ${kc('go','data-v="relances"','Rappels à traiter',d.reminders)}
  ${kc('go','data-v="archives"','Archivés',resolved)}
  ${kc('info','data-k="delai"','Délai moyen',d.avg_delay_h==null?'–':d.avg_delay_h+' h')}
  ${kc('info','data-k="unch"','Envoyés sans modification',d.unchanged_pct==null?'–':d.unchanged_pct+' %')}
 </div>${S.info&&info[S.info]?`<div class="info">${esc(info[S.info])}</div>`:''}</div>
 ${team}
 <div class="card"><p class="sec">Familles de demandes</p>${fam}</div>
 <div class="card"><p class="sec">Statuts</p>${sts}<p class="m">${esc(d.status_note)}</p></div>`;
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
