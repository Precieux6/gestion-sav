// Tableau de bord (tous), tendance des deux dernières semaines (tous), performance et statistiques (propriétaire).
// Les six cartes sont cliquables : chaque carte ouvre une fenêtre avec les 5 derniers éléments concernés,
// présentés comme la liste des tickets (avatar unique, statut coloré, pastilles), puis un bouton qui ouvre la vue complète.
import {esc,fmtDate,ago,S,api,reg,go,isOwner,openModal,closeModal,say,load} from './core.js';
import {avatarSvg} from './avatar.js';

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

const statusClass=s=>({
 'Nouveau':'st-new','Brouillon prêt':'st-draft','Envoyé':'st-sent','Résolu':'st-done','Transmis à l’administrateur':'st-admin'
})[s]||'st-new';

// Ligne de ticket identique à la liste des tickets : avatar unique, nom, numéro, catégorie, aperçu, pastilles.
// « extra » : contenu supplémentaire à droite (délai, statut de réponse), placé à côté du statut.
function ticketLine(x,{preview='',status=null,meta='',extra='',action=true}={}){
 const st=status??x.status;
 return `<div class="rt rt-static">
  <span class="rt-av rt-av-pic" aria-hidden="true">${avatarSvg(x.customer_email,x.customer_name)}</span>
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

// ---------- Tendance des deux dernières semaines : courbes par jour ----------
// Dates ISO (AAAA-MM-JJ) affichées en JJ/MM/AAAA.
const dfr=k=>k?String(k).split('-').reverse().join('/'):'';
const DAYS_FR=['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'];

// Les quatre indicateurs. Chaque couleur identifie un indicateur ; elle n’indique pas une bonne ou mauvaise valeur.
const VARS=[
 {k:'received',label:'Tickets reçus',cls:'cmp-c-green',line:'cmp-line-green',dot:'cmp-dot-green',volume:true,
  meaning:'Nombre de demandes arrivées ce jour-là. Plus la courbe est haute, plus il y a eu de demandes.'},
 {k:'resolved',label:'Tickets résolus',cls:'cmp-c-yellow',line:'cmp-line-yellow',dot:'cmp-dot-yellow',volume:true,
  meaning:'Nombre de tickets clôturés ce jour-là. Une courbe résolue qui suit la courbe reçue signale un traitement à jour.'},
 {k:'delay_h',label:'Délai moyen de première réponse',cls:'cmp-c-orange',line:'cmp-line-orange',dot:'cmp-dot-orange',volume:false,
  meaning:'Délai moyen avant la première réponse, en heures. Courbe ramenée à son maximum de la période : une courbe plus basse est meilleure.'},
 {k:'unchanged_pct',label:'Réponses sans modification',cls:'cmp-c-brown',line:'cmp-line-brown',dot:'cmp-dot-brown',volume:false,
  meaning:'Part des réponses envoyées telles que proposées, sans correction. Courbe ramenée à son maximum de la période : une courbe plus haute est meilleure.'}
];

const fmtVal=(k,v)=>v==null?'–':k==='delay_h'?`${String(v).replace('.',',')} h`:k==='unchanged_pct'?`${v} %`:`${v}`;

// Géométrie du diagramme (viewBox en unités SVG).
const W=320,H=200,PL=34,PR=10,PT=14,PB=26,IW=W-PL-PR,IH=H-PT-PB;
const round1=x=>Number(x.toFixed(1));

// Maximum « rond » de l’axe vertical : quatre graduations égales, à partir d’un pas lisible (1, 2, 5 × 10^n).
function niceMax(v){
 if(!v||v<=0)return 4;
 const raw=v/4,mag=Math.pow(10,Math.floor(Math.log10(raw)));
 const step=[1,2,5,10].map(m=>m*mag).find(s=>s>=raw);
 return step*4;
}

// Échelles communes aux deux semaines : même axe et même maximum pour la comparaison.
// Les tickets reçus et résolus partagent l’axe des nombres. Le délai et le taux sont ramenés à leur maximum de la période.
function scales(data){
 const vols=[...data.prev.series.received,...data.prev.series.resolved,...data.cur.series.received,...data.cur.series.resolved].filter(v=>v!=null);
 const volMax=niceMax(Math.max(0,...vols));
 const q={};
 for(const k of ['delay_h','unchanged_pct']){
  const all=[...data.prev.series[k],...data.cur.series[k]].filter(v=>v!=null);
  q[k]=Math.max(0,...all)||1;
 }
 return {volMax,q};
}

// Position verticale d’un point (en unités SVG).
function yOf(k,v,sc){
 const frac=k in sc.q?v/sc.q[k]:v/sc.volMax;
 return PT+IH*(1-Math.min(1,Math.max(0,frac)));
}

// Un diagramme en courbes : quatre courbes sur sept jours, de lundi à dimanche.
// Les jours à venir (semaine en cours) ne sont pas tracés.
function lineChart(week,sc,title){
 const x=i=>PL+IW*i/6;
 const grid=[0,1,2,3,4].map(t=>{
  const y=PT+IH*(1-t/4);
  return `<line class="cmp-grid" x1="${PL}" x2="${W-PR}" y1="${y}" y2="${y}"/>`+
   `<text class="cmp-axis-lab" x="${PL-6}" y="${y+3}" text-anchor="end">${round1(sc.volMax*t/4)}</text>`;
 }).join('');
 const axisName=`<text class="cmp-axis-lab" x="2" y="${PT-4}">Nombre</text>`;
 const xs=DAYS_FR.map((d,i)=>`<text class="cmp-x-lab" x="${x(i)}" y="${H-8}" text-anchor="middle">${d}</text>`).join('');
 const lines=VARS.map(v=>{
  const pts=week.series[v.k].map((val,i)=>val==null?null:{px:x(i),py:yOf(v.k,val,sc),val,i}).filter(Boolean);
  if(!pts.length)return '';
  const path=`<polyline class="cmp-line ${v.line}" points="${pts.map(p=>`${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(' ')}"/>`;
  const dots=pts.map(p=>`<circle class="cmp-dot ${v.dot}" cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="3.2">`+
   `<title>${esc(v.label)} · ${esc(DAYS_FR[p.i])} ${dfr(week.days[p.i])} : ${esc(fmtVal(v.k,p.val))}</title></circle>`).join('');
  return path+dots;
 }).join('');
 return `<svg class="cmp-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${grid}${axisName}${xs}${lines}</svg>`;
}

// Un diagramme avec son titre et ses dates.
function trendHist(data,sc,which){
 const wk=data[which];
 const title=which==='cur'?'Semaine en cours':'Semaine précédente';
 return `<div class="cmp-hist">
  <p class="cmp-hist-title">${title}</p>
  <p class="cmp-hist-sub">Du ${dfr(wk.days[0])} au ${dfr(wk.days[6])}</p>
  ${lineChart(wk,sc,title)}
 </div>`;
}

// Légende : un pictogramme coloré par indicateur, avec sa signification pour un lecteur qui découvre l’outil.
const legend=`<div class="cmp-legend" role="list" aria-label="Légende des couleurs">
 ${VARS.map(v=>`<div class="cmp-key" role="listitem">
  <span class="cmp-swatch ${v.cls}" aria-hidden="true"></span>
  <span><b>${esc(v.label)}</b> : ${esc(v.meaning)}</span>
 </div>`).join('')}
</div>`;

// Petits tests de lecture : questions et réponses pour vérifier la compréhension des courbes.
const quiz=`<details class="cmp-quiz">
 <summary>Vérifier votre lecture des courbes</summary>
 <ol>
  <li>Une courbe « Délai moyen » plus haute que l’autre est-elle meilleure ? <b>Non.</b> Plus le délai est long, moins c’est bien.</li>
  <li>Deux courbes de même couleur sont-elles comparables entre les deux semaines ? <b>Oui.</b> Même couleur signifie même indicateur, et elles partagent le même axe.</li>
  <li>Le point du mardi sur la courbe « Tickets reçus » est à 10 : que veut-il dire ? <b>Dix demandes sont arrivées ce mardi-là.</b></li>
  <li>Les courbes « Délai » et « Sans modification » se lisent-elles sur les nombres de l’axe ? <b>Non.</b> Elles sont ramenées à leur maximum : survolez un point pour lire la valeur réelle.</li>
 </ol>
</details>`;

function trendCard(data){
 const sc=scales(data);
 const desc=`Semaine précédente : du ${dfr(data.prev.days[0])} au ${dfr(data.prev.days[6])}. Semaine en cours : du ${dfr(data.cur.days[0])} au ${dfr(data.cur.days[6])}, jusqu’à aujourd’hui.`;
 return `<div class="card"><p class="sec">Tendance des 2 dernières semaines</p>
 <p class="m">${desc}</p>
 <div class="cmp-hists">${trendHist(data,sc,'prev')}${trendHist(data,sc,'cur')}</div>
 ${legend}
 <div class="cmp-guide">
  <p class="hint">Lecture : les tickets reçus et résolus se lisent sur l’axe « Nombre ». Le délai et le taux sont ramenés à leur maximum de la période ; leurs valeurs réelles s’affichent au survol. Une courbe basse n’est donc pas forcément mauvaise : il faut regarder le sens de l’indicateur (voir la légende).</p>
  ${quiz}
 </div>
</div>`;
}

reg.views.dash=async()=>{
 const [d,t,daily]=await Promise.all([
  api('admin?view=dash'),
  isOwner()?api('team'):Promise.resolve(null),
  api('admin?view=daily').catch(()=>null)
 ]);
 const resolved=d.statuses.find(s=>s.status==='Résolu')?.count||0;
 const open=Math.max(0,d.total-resolved);
 const avg=d.avg_delay_h==null?'–':d.avg_delay_h+' h';
 const unch=d.unchanged_pct==null?'–':d.unchanged_pct+' %';

 // Chaque carte porte un libellé et une valeur. La valeur est déjà du HTML sûr pour les trois compteurs
 // marqués data-cnt (nombres entiers, mis à jour par refresh.js) ; les autres valeurs sont échappées.
 const cards=[
  {k:'open',l:'Tickets en cours',v:`<span data-cnt="open">${open}</span>`},
  {k:'waiting',l:'En attente de vous',v:`<span data-cnt="waiting">${d.waiting}</span>`},
  {k:'reminders',l:'Rappels à traiter',v:`<span data-cnt="reminders">${d.reminders}</span>`},
  {k:'archived',l:'Archivés',v:esc(resolved)},
  {k:'delay',l:'Délai moyen',v:esc(avg)},
  {k:'unchanged',l:'Envoyés sans modification',v:esc(unch)}
 ];
 const kpis=cards.map(c=>`<button class="dcard" data-a="dashCard" data-k="${c.k}"><span>${esc(c.l)}</span><b>${c.v}</b></button>`).join('');
 const fam=d.families.map(f=>{const max=Math.max(1,...d.families.map(x=>x.n));return `<div class="barrow"><span>${esc(f.category)}</span><b>${f.n}</b></div><div class="bar"><i style="width:${Math.round(f.n/max*100)}%"></i></div>`}).join('')||'<p class="m">Aucun ticket pour le moment.</p>';
 const sts=d.statuses.map(s=>`<button class="row" data-a="statusGo" data-s="${esc(s.status)}"><span>${esc(s.status)}</span><span class="tag">${s.count}</span></button>`).join('');
 const team=t?`<div class="card"><p class="sec">Équipe · vue du propriétaire</p>${t.members.map(m=>`<div class="kv"><span>${esc(m.name)}</span><span>${m.absent?'Absent':'Disponible'} · ${m.open_tickets} ticket(s) en charge</span></div>`).join('')}</div>`:'';
 const trend=daily?trendCard(daily):'<div class="card"><p class="m">La tendance n’est pas disponible pour le moment.</p></div>';
 return `<h1>Tableau de bord</h1>
 <div class="dcards">${kpis}</div>
 ${trend}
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

// Carte de satisfaction : note moyenne, réponses, activation, derniers commentaires (visibles de l’équipe seulement).
function csatCard(c){
 const avg=c.average==null?'–':`${String(c.average).replace('.',',')} / 5`;
 const comments=(c.comments||[]).map(x=>`<div class="note"><small>${x.rating}/5 · ${esc(fmtDate(x.answered_at))}</small>${esc(x.comment)}</div>`).join('')
  ||'<p class="m">Aucun commentaire pour le moment.</p>';
 return `<div class="card"><p class="sec">Satisfaction client</p>
 <div class="kv"><span>Note moyenne</span><b>${avg}</b></div>
 <div class="kv"><span>Réponses</span><span>${c.responses} sur ${c.sent} enquête(s) envoyée(s)</span></div>
 <label class="chk"><input type="checkbox" data-c="csat" ${c.enabled?'checked':''}> Envoyer une enquête à la clôture de chaque ticket</label>
 <p class="hint">L’enquête part au plus 5 minutes après la clôture, seulement si une réponse a été envoyée au client. Les adresses de la liste de suppression ne la reçoivent jamais. Les commentaires ne sont visibles que par l’équipe.</p>
 <p class="sec">Derniers commentaires</p>${comments}
</div>`;
}

reg.views.stats=async()=>{
 const d=await api('admin?view=stats');
 const days=Array.isArray(d.days)?d.days:[];
 const total=days.reduce((n,x)=>n+(x.n||0),0);
 const max=Math.max(1,...days.map(x=>x.n||0));
 const warn=d.warning?`<div class="notice ko">${esc(d.warning)}</div>`:'';
 const bars=days.map(x=>`<div class="barrow"><span>${dayLabel(x.day)}</span><b>${x.n||0}</b></div><div class="bar"><i style="width:${Math.round((x.n||0)/max*100)}%"></i></div>`).join('');
 const motifs=(d.motifs||[]).map(m=>`<div class="kv"><span>${esc(m.category)}</span><span>${m.n} demandes · à clarifier dans la FAQ</span></div>`).join('')||'<p class="m">Aucun motif ne se répète encore.</p>';
 return `<h1>Statistiques</h1>
 ${warn}
 <div class="card"><p class="sec">Tickets reçus sur 7 jours · ${total} au total</p>${bars}</div>
 <div class="card"><p class="sec">Motifs fréquents</p>${motifs}<p class="m">Un motif récurrent signale une page ou une FAQ à clarifier.</p></div>
 ${csatCard(d.csat||{enabled:false,sent:0,responses:0,average:null,comments:[]})}`;
};

// Activation de l’enquête : enregistrée aussitôt. Seuls les tickets résolus après cette activation sont concernés.
reg.chg.csat=async el=>{
 try{
  await api('admin?action=csat',{body:{enabled:el.checked}});
  say(el.checked?'Enquête activée. Elle concerne les tickets clos à partir de maintenant.':'Enquête désactivée.');
 }catch(e){say(e.message,false)}
 return load();
};
