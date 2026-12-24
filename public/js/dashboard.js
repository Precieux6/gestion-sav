// Tableau de bord (tous), tendance des deux dernières semaines (tous), performance et statistiques (propriétaire).
// Les six cartes sont cliquables : chaque carte ouvre une fenêtre avec les 5 derniers éléments concernés,
// présentés comme la liste des tickets (avatar unique, statut coloré, pastilles), puis un bouton qui ouvre la vue complète.
import {esc,fmtDate,ago,S,api,reg,go,isOwner,openModal,closeModal,say,load} from './core.js';
import {avatarSvg} from './avatar.js';
import {resetPages} from './tickets.js';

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

// ---------- Familles de demandes : diagramme à disque ----------
// Couleurs des parts, dans l’ordre d’affichage. Chaque famille garde la même couleur d’un rendu à l’autre.
const FAM_COLORS=['#E8702A','#2E7D32','#1565C0','#C9A227','#6A1B9A','#00838F','#B3261E','#6B4A36'];
const pctOf=(n,t)=>Math.round(n/t*100);

// Diagramme à disque en SVG, sans bibliothèque. Chaque part et chaque ligne de légende ouvre la liste de la famille.
// Les parts sont légèrement décalées du centre (effet « éclaté ») ; les étiquettes ne s’affichent qu’à partir de 5 %.
function famPie(items){
 const total=items.reduce((s,i)=>s+i.n,0);
 if(!total)return '<p class="m">Aucun ticket pour le moment.</p>';
 const cx=160,cy=150,r=118,ex=7;
 let a=-Math.PI/2;
 const slices=items.map((it,i)=>{
  const frac=it.n/total,color=FAM_COLORS[i%FAM_COLORS.length];
  const a0=a,a1=a+frac*2*Math.PI;a=a1;
  const mid=(a0+a1)/2,bx=cx+Math.cos(mid)*ex,by=cy+Math.sin(mid)*ex;
  // Une famille qui couvre tout le disque se dessine comme un cercle plein.
  const d=frac>=0.9999
   ?`M${bx-r},${by} a${r},${r} 0 1,0 ${2*r},0 a${r},${r} 0 1,0 ${-2*r},0Z`
   :`M${bx},${by} L${bx+r*Math.cos(a0)},${by+r*Math.sin(a0)} A${r},${r} 0 ${frac>0.5?1:0},1 ${bx+r*Math.cos(a1)},${by+r*Math.sin(a1)} Z`;
  const p=pctOf(it.n,total),lr=r*0.62;
  const label=p>=5
   ?`<text x="${(bx+lr*Math.cos(mid)).toFixed(1)}" y="${(by+lr*Math.sin(mid)).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" class="fam-lab">${p} %</text>`
   :'';
  return `<g class="fam-slice" data-a="famGo" data-c="${esc(it.category)}" role="button" tabindex="0" aria-label="${esc(it.category)} : ${it.n} ticket(s)">
   <title>${esc(it.category)} · ${it.n} ticket(s) (${p} %)</title>
   <path d="${d}" fill="${color}" stroke="#FFF8EE" stroke-width="2"/>${label}</g>`;
 }).join('');
 const legend=items.map((it,i)=>`<button class="fam-leg" data-a="famGo" data-c="${esc(it.category)}">
   <span class="fam-sw" style="background:${FAM_COLORS[i%FAM_COLORS.length]}"></span>
   <span class="fam-name">${esc(it.category)}</span>
   <b>${it.n}</b><span class="m">${pctOf(it.n,total)} %</span></button>`).join('');
 return `<div class="fam-wrap">
  <svg viewBox="0 0 320 300" class="fam-pie" role="img" aria-label="Répartition des familles de demandes">${slices}</svg>
  <div class="fam-legend">${legend}</div>
 </div>`;
}

// ---------- Tendance des deux dernières semaines : courbes lissées par jour ----------
// Dates ISO (AAAA-MM-JJ) affichées en JJ/MM/AAAA.
const dfr=k=>k?String(k).split('-').reverse().join('/'):'';
const DAYS_FR=['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'];

// Les données des deux semaines, gardées pour l’affichage de la valeur au clic ou au survol.
const WEEKS={};

// Les quatre indicateurs. Chaque couleur identifie un indicateur ; elle n’indique pas une bonne ou mauvaise valeur.
// Les couleurs sont inscrites dans le SVG, donc elles s’affichent même si la feuille de style n’est pas chargée.
const VARS=[
 {k:'received',label:'Tickets reçus',hex:'#2E7D32',cls:'cmp-c-green',volume:true,
  meaning:'Nombre de demandes arrivées ce jour-là. Plus la courbe est haute, plus il y a eu de demandes.'},
 {k:'resolved',label:'Tickets résolus',hex:'#C9A227',cls:'cmp-c-yellow',volume:true,
  meaning:'Nombre de tickets clôturés ce jour-là. Une courbe résolue qui suit la courbe reçue signale un traitement à jour.'},
 {k:'delay_h',label:'Délai moyen de première réponse',hex:'#E8702A',cls:'cmp-c-orange',volume:false,
  meaning:'Délai moyen avant la première réponse, en heures. Courbe en tirets, ramenée à son maximum : une courbe plus basse est meilleure.'},
 {k:'unchanged_pct',label:'Réponses sans modification',hex:'#6B4A36',cls:'cmp-c-brown',volume:false,
  meaning:'Part des réponses envoyées telles que proposées, sans correction. Courbe en tirets, ramenée à son maximum : une courbe plus haute est meilleure.'}
];

const fmtVal=(k,v)=>v==null?'–':k==='delay_h'?`${String(v).replace('.',',')} h`:k==='unchanged_pct'?`${v} %`:`${v}`;

// Géométrie du diagramme (unités SVG). La marge haute laisse la place au libellé « Nombre » et à l’étiquette de valeur.
const W=340,H=210,PL=38,PR=12,PT=30,PB=28,IW=W-PL-PR,IH=H-PT-PB;
const round1=x=>Number(x.toFixed(1));
const xOf=i=>PL+IW*i/6;

// Maximum « rond » de l’axe vertical : quatre graduations égales, à partir d’un pas lisible (1, 2, 5 × 10^n).
function niceMax(v){
 if(!v||v<=0)return 4;
 const raw=v/4,mag=Math.pow(10,Math.floor(Math.log10(raw)));
 const step=[1,2,5,10].map(m=>m*mag).find(s=>s>=raw);
 return step*4;
}

// Échelles communes aux deux semaines : même axe et même maximum pour la comparaison.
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

// Position verticale d’un point (unités SVG), bornée à la zone de tracé.
const clampY=y=>Math.min(PT+IH,Math.max(PT,y));
function yOf(k,v,sc){
 const frac=k in sc.q?v/sc.q[k]:v/sc.volMax;
 return clampY(PT+IH*(1-Math.min(1,Math.max(0,frac))));
}

// Tronçons continus : une valeur absente coupe la courbe au lieu de la relier à un zéro.
function runs(series,sc,k){
 const out=[];let cur=[];
 series.forEach((val,i)=>{
  if(val==null){if(cur.length)out.push(cur);cur=[];return}
  cur.push({x:xOf(i),y:yOf(k,val,sc),val,i});
 });
 if(cur.length)out.push(cur);
 return out;
}

// Courbe lissée passant par tous les points (interpolation de Catmull-Rom convertie en Bézier).
// La tension reste faible et les points de contrôle sont bornés à la zone de tracé : pas de dépassement.
function smoothPath(pts){
 if(pts.length<2)return '';
 const t=0.18;
 let d=`M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
 for(let i=0;i<pts.length-1;i++){
  const p0=pts[i-1]||pts[i],p1=pts[i],p2=pts[i+1],p3=pts[i+2]||p2;
  const c1x=p1.x+(p2.x-p0.x)*t,c1y=clampY(p1.y+(p2.y-p0.y)*t);
  const c2x=p2.x-(p3.x-p1.x)*t,c2y=clampY(p2.y-(p3.y-p1.y)*t);
  d+=` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
 }
 return d;
}

// Un diagramme en courbes lissées : quatre indicateurs sur sept jours, de lundi à dimanche.
// Une aire douce est tracée sous les tickets reçus. Chaque point porte une zone de survol et de clic.
function lineChart(week,sc,title,which){
 const base=PT+IH;
 const areaId=`cmp-area-${which}`;
 const grid=[0,1,2,3,4].map(t=>{
  const y=PT+IH*(1-t/4);
  return `<line class="cmp-grid${t===0?' cmp-grid-base':''}" x1="${PL}" x2="${W-PR}" y1="${y}" y2="${y}"/>`+
   `<text class="cmp-axis-lab" x="${PL-6}" y="${y+3}" text-anchor="end">${round1(sc.volMax*t/4)}</text>`;
 }).join('');
 // Libellé de l’axe : aligné à gauche, au-dessus de l’axe, pour ne jamais sortir du cadre.
 const axisName=`<text class="cmp-axis-name" x="0" y="${PT-14}" text-anchor="start">Nombre</text>`;
 const xs=DAYS_FR.map((d,i)=>`<text class="cmp-x-lab" x="${xOf(i)}" y="${H-6}" text-anchor="middle">${d}</text>`).join('');
 const defs=`<defs><linearGradient id="${areaId}" x1="0" y1="0" x2="0" y2="1">`+
  `<stop offset="0%" stop-color="#2E7D32" stop-opacity=".28"/><stop offset="100%" stop-color="#2E7D32" stop-opacity="0"/></linearGradient></defs>`;
 const areas=runs(week.series.received,sc,'received').map(r=>{
  if(r.length<2)return '';
  const last=r[r.length-1],first=r[0];
  return `<path class="cmp-area" fill="url(#${areaId})" d="${smoothPath(r)} L${last.x.toFixed(1)},${base} L${first.x.toFixed(1)},${base} Z"/>`;
 }).join('');
 const lines=VARS.map(v=>{
  const rs=runs(week.series[v.k],sc,v.k);
  const dash=v.volume?'':' cmp-line-norm';
  const paths=rs.map(r=>r.length>1?`<path class="cmp-line${dash}" stroke="${v.hex}" d="${smoothPath(r)}"/>`:'').join('');
  const dots=rs.flat().map(p=>`<circle class="cmp-dot" fill="${v.hex}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3"/>`).join('');
  return paths+dots;
 }).join('');
 // Zones de survol et de clic : plus larges que les points, pour faciliter le clic et le toucher. Transparentes.
 const hits=VARS.map(v=>runs(week.series[v.k],sc,v.k).flat().map(p=>
  `<circle class="cmp-hit" fill="transparent" data-a="cmpPoint" data-w="${which}" data-i="${p.i}" data-k="${v.k}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="10"/>`
 ).join('')).join('');
 // Étiquette de valeur : une seule, placée au-dessus du point sélectionné (groupe masqué par défaut).
 const tag=`<g class="cmp-tag" hidden pointer-events="none"><rect class="cmp-tag-bg" rx="5" ry="5" height="18"/><text class="cmp-tag-txt" text-anchor="middle" dominant-baseline="middle"></text></g>`;
 return `<svg class="cmp-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}" data-which="${which}">${defs}${grid}${axisName}${xs}${areas}${lines}${hits}${tag}</svg>`;
}

// Un diagramme avec son titre, ses dates et son graphe.
function trendHist(data,sc,which){
 const wk=data[which];
 const title=which==='cur'?'Semaine en cours':'Semaine précédente';
 return `<div class="cmp-hist">
  <p class="cmp-hist-title">${title}</p>
  <p class="cmp-hist-sub">Du ${dfr(wk.days[0])} au ${dfr(wk.days[6])}</p>
  ${lineChart(wk,sc,title,which)}
 </div>`;
}

// Place l’étiquette de valeur au-dessus du point, dans le graphe lui-même.
// Le texte est « Jour · Indicateur : valeur ». L’étiquette est recadrée pour rester dans la zone du graphe.
function showTag(svg,cx,cy,text){
 const g=svg.querySelector('.cmp-tag');
 if(!g)return;
 const txt=g.querySelector('.cmp-tag-txt');
 const bg=g.querySelector('.cmp-tag-bg');
 txt.textContent=text;
 g.removeAttribute('hidden');
 // Mesure du texte pour dimensionner le fond. Le recadrage évite qu’il sorte du graphe.
 const w=Math.min(W-8,Math.max(60,txt.getComputedTextLength()+16));
 let x=cx-w/2;
 x=Math.max(4,Math.min(W-4-w,x));
 let y=cy-26;
 if(y<2)y=cy+12; // si le point est tout en haut, l’étiquette passe sous le point
 bg.setAttribute('width',w);
 bg.setAttribute('x',x);
 bg.setAttribute('y',y);
 txt.setAttribute('x',x+w/2);
 txt.setAttribute('y',y+9);
}

function hideTag(svg){
 const g=svg.querySelector('.cmp-tag');
 if(g)g.setAttribute('hidden','');
}

// Affiche la valeur d’un point. Appelé au survol (souris) et au clic (tactile ou souris).
function showPoint(hit){
 const which=hit.dataset.w,i=Number(hit.dataset.i),k=hit.dataset.k;
 const wk=WEEKS[which];
 const v=VARS.find(x=>x.k===k);
 const svg=hit.closest('svg');
 if(!wk||!v||!svg)return;
 const text=`${DAYS_FR[i]} ${dfr(wk.days[i])} · ${v.label} : ${fmtVal(k,wk.series[k][i])}`;
 showTag(svg,Number(hit.getAttribute('cx')),Number(hit.getAttribute('cy')),text);
 svg.querySelectorAll('.cmp-hit.on').forEach(h=>h.classList.remove('on'));
 hit.classList.add('on');
}

// Survol (ordinateur) : la valeur s’affiche au passage de la souris sur un point.
document.addEventListener('mouseover',e=>{
 const hit=e.target.closest?.('.cmp-hit');
 if(hit&&hit.closest('svg').dataset.locked!=='1')showPoint(hit);
});
// Sortie du graphe : l’étiquette disparaît, sauf si un point a été cliqué.
document.addEventListener('mouseout',e=>{
 const svg=e.target.closest?.('.cmp-svg');
 if(!svg||svg.dataset.locked==='1')return;
 if(e.relatedTarget&&svg.contains(e.relatedTarget))return;
 hideTag(svg);
 svg.querySelectorAll('.cmp-hit.on').forEach(h=>h.classList.remove('on'));
});

// Clic (souris ou tactile) : la valeur reste affichée jusqu’au clic suivant sur le même point.
reg.act.cmpPoint=el=>{
 const svg=el.closest('svg');
 if(!svg)return;
 if(svg.dataset.locked==='1'&&el.classList.contains('on')){
  svg.dataset.locked='0';
  hideTag(svg);
  el.classList.remove('on');
  return;
 }
 svg.dataset.locked='1';
 showPoint(el);
};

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
  <li>Les courbes en tirets se lisent-elles sur les nombres de l’axe ? <b>Non.</b> Elles sont ramenées à leur maximum : touchez ou survolez un point pour lire la valeur réelle.</li>
 </ol>
</details>`;

function trendCard(data){
 WEEKS.prev=data.prev;
 WEEKS.cur=data.cur;
 const sc=scales(data);
 const desc=`Semaine précédente : du ${dfr(data.prev.days[0])} au ${dfr(data.prev.days[6])}. Semaine en cours : du ${dfr(data.cur.days[0])} au ${dfr(data.cur.days[6])}, jusqu’à aujourd’hui.`;
 return `<div class="card"><p class="sec">Tendance des 2 dernières semaines</p>
 <p class="m">${desc}</p>
 <div class="cmp-hists">${trendHist(data,sc,'prev')}${trendHist(data,sc,'cur')}</div>
 ${legend}
 <div class="cmp-guide">
  <p class="hint">Lecture : les tickets reçus et résolus se lisent sur l’axe « Nombre ». Le délai et le taux, en tirets, sont ramenés à leur maximum de la période. Touchez ou survolez un point pour lire sa valeur directement sur le graphe.</p>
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
 const famCard=`<div class="card"><p class="sec">Familles de demandes</p>${famPie(d.families)}</div>`;
 const sts=d.statuses.map(s=>`<button class="row" data-a="statusGo" data-s="${esc(s.status)}"><span>${esc(s.status)}</span><span class="tag">${s.count}</span></button>`).join('');
 const team=t?`<div class="card"><p class="sec">Équipe · vue du propriétaire</p>${t.members.map(m=>`<div class="kv"><span>${esc(m.name)}</span><span>${m.absent?'Absent':'Disponible'} · ${m.open_tickets} ticket(s) en charge</span></div>`).join('')}</div>`:'';
 const trend=daily?trendCard(daily):'<div class="card"><p class="m">La tendance n’est pas disponible pour le moment.</p></div>';
 return `<h1>Tableau de bord</h1>
 <div class="dcards">${kpis}</div>
 ${trend}
 ${team}
 ${famCard}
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

// Ouvre la vue complète correspondant à la carte, avec son filtre. Le filtre famille est remis à zéro.
reg.act.dashFull=el=>{
 const k=el.dataset.k,cfg=FULL[k];
 if(!cfg)return;
 closeModal();
 S.category='';
 cfg.filter();
 return go(cfg.view);
};

// Clic sur une famille (part du diagramme ou ligne de légende) : liste des tickets de cette famille, tous statuts confondus.
reg.act.famGo=el=>{
 S.category=el.dataset.c;S.status='Tous';S.owner='';S.q='';S.tab='';
 resetPages();
 return go('tickets');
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

// Clic sur un statut : même principe, le filtre famille est remis à zéro.
reg.act.statusGo=el=>{S.category='';S.status=el.dataset.s;S.owner='';S.q='';S.tab='';go('tickets')};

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
