// Disponibilité : sous-onglets « Demander » (calendrier, raison, envoi), « Mes demandes » (suivi des décisions)
// et, pour le propriétaire, « À traiter » (décisions, équipe, urgences). Remplace la vue de team.js.
import {esc,fmtDate,S,api,reg,say,load,isOwner,openModal,closeModal} from './core.js';
import {AvailabilityPicker} from './availability-picker.js';
import {richHtml,richRead,richFiles,richReset} from './richfield.js';

const ACCEPT='.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.txt,.csv,.png,.jpg,.jpeg,.gif,.webp';
const STATUS={
 pending:{label:'En attente de décision',cls:'abs-st-pending'},
 accepted:{label:'Acceptée',cls:'abs-st-ok'},
 refused:{label:'Refusée',cls:'abs-st-ko'}
};
const KIND={agent:'Agent',admin:'Administrateur'};

// État conservé d’un sous-onglet à l’autre : sélection du calendrier et brouillon de la raison.
let SUB='demander',PICKER=null,PSTATE=null,DRAFT='';

const frDate=s=>s?String(s).split('-').reverse().join('/'):'';
const period=r=>r.start_date===r.end_date?`le ${frDate(r.start_date)}`:`du ${frDate(r.start_date)} au ${frDate(r.end_date)}`;
const fmtSize=n=>n<1048576?Math.max(1,Math.round(n/1024))+' Ko':(n/1048576).toFixed(1)+' Mo';
const readB64=f=>new Promise((ok,ko)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=()=>ko(new Error('Lecture impossible.'));r.readAsDataURL(f)});

// Carte d’une demande. mode : 'mine' (ajout de documents si en attente), 'decide' (accepter ou refuser), 'view' (lecture).
function card(r,mode){
 const st=STATUS[r.status]||STATUS.pending;
 const own=r.user_id===S.me.id;
 const who=mode==='mine'?'':`${esc(r.requester)} · `;
 const files=r.files.length
  ?`<div class="abs-files">${r.files.map(f=>`<a class="att" href="/api/absences?file=${f.id}" target="_blank" rel="noopener">📎 ${esc(f.filename)} <span class="sz">${fmtSize(f.size)} · ${KIND[f.kind]||''}</span></a>`).join('')}</div>`
  :'';
 const decision=r.decision_html
  ?`<div class="note ${r.status==='accepted'?'abs-note-ok':'abs-note-ko'}"><small>${r.status==='accepted'?'Message du responsable':'Motif du refus'}</small><div class="rich">${r.decision_html}</div></div>`
  :'';
 let actions='';
 if(r.status==='pending'){
  if(mode==='mine')actions=`<div class="abs-up"><input type="file" id="abs-up-${r.id}" accept="${ACCEPT}"><button class="g" data-a="absUpload" data-id="${r.id}">Ajouter un document</button></div>`;
  else if(mode==='decide'&&!own)actions=`<div class="acts"><button data-a="absAccept" data-id="${r.id}">Accepter</button><button class="danger" data-a="absRefuse" data-id="${r.id}">Refuser</button></div>`;
 }
 return `<div class="abs-card">
  <div class="abs-head"><div class="grow0"><p class="t">${who}${period(r)}</p>
   <p class="m">Retour le ${frDate(r.return_date)} à ${esc(r.return_time)} · envoyée le ${fmtDate(r.created_at)}${r.decided_at?` · décidée le ${fmtDate(r.decided_at)}`:''}</p></div>
   <span class="abs-status ${st.cls}">${st.label}</span></div>
  <div class="note"><small>Raison</small><div class="rich">${r.reason_html}</div></div>
  ${files}${decision}${actions}
 </div>`;
}

function teamBlock(t,st){
 const rows=t.members.filter(m=>m.role==='agent').map(m=>`<div class="row static"><div class="grow0"><p class="t">${esc(m.name)}</p>
  <p class="m">${m.absent?'Absent'+(m.absent_msg?' · '+esc(m.absent_msg):''):'Disponible'} · ${m.open_tickets} ticket(s) en charge</p></div>
  ${m.absent&&m.open_tickets?`<button class="g" data-a="reassign" data-id="${m.id}">Reprendre ses tickets</button>`:''}</div>`).join('')||'<p class="m">Aucun agent.</p>';
 return `<div class="card"><p class="sec">Statut de l’équipe</p>${rows}</div>
 <div class="card"><p class="sec">Alerte de retard</p>
  <p class="m">Un ticket sans réponse au-delà de ce délai passe « En retard » et déclenche un e-mail au propriétaire.</p>
  <select id="ah">${st.options.alert.map(h=>`<option value="${h}" ${st.alert_hours===h?'selected':''}>${h} h</option>`).join('')}</select>
  <p class="m">Réaffectation automatique après absence :</p>
  <select id="rh">${st.options.reassign.map(h=>`<option value="${h}" ${st.reassign_hours===h?'selected':''}>${h?h+' h':'Jamais'}</option>`).join('')}</select>
  <div class="acts"><button data-a="alerts">Enregistrer</button></div></div>`;
}

function tabsHtml(owner){
 const t=[['demander','Demander une indisponibilité'],['mes','Mes demandes']];
 if(owner)t.push(['traiter','À traiter']);
 return `<div class="tabs">${t.map(([k,l])=>`<button class="pill ${SUB===k?'on':''}" data-a="absTab" data-k="${k}">${l}</button>`).join('')}</div>`;
}

// Calendrier et raison : restaurés si l’agent a changé de sous-onglet entre-temps.
function mountCal(){
 const host=document.getElementById('abs-cal');
 if(!host){PICKER=null;return}
 PICKER=new AvailabilityPicker(host,PSTATE?{initialValue:PSTATE}:{});
 if(DRAFT){const el=document.getElementById('rf-abs-reason');if(el)el.innerHTML=DRAFT}
}

reg.views.dispo=async()=>{
 const owner=isOwner();
 if(!owner&&SUB==='traiter')SUB='demander';
 const [t,mine,all,st,tickets]=await Promise.all([
  api('team'),
  api('absences'),
  owner?api('absences?view=all'):null,
  owner?api('settings'):null,
  owner?api('tickets?'):null
 ]);
 const me=t.me;
 const hasPending=mine.items.some(r=>r.status==='pending');
 let body='';

 if(SUB==='demander'){
  const statusCard=`<div class="card"><p class="sec">Votre statut</p>
   <p class="m">${me.absent?`Vous êtes absent${me.absent_msg?' · '+esc(me.absent_msg):''}.`:'Vous êtes disponible.'}</p>
   ${me.absent?'<div class="acts"><button class="g" data-a="absBack">Me déclarer disponible</button></div>':''}</div>`;
  const formCard=hasPending
   ?`<div class="card"><p class="sec">Demande en cours</p>
      <p class="m">Une demande est déjà en attente de décision. Consultez l’onglet « Mes demandes » ; vous pourrez en envoyer une nouvelle après la réponse.</p></div>`
   :`<div class="card"><p class="sec">Demander une indisponibilité</p>
      <p class="m">Choisissez un jour ou une période, indiquez le jour et l’heure de votre retour, puis expliquez la raison. Vous pouvez joindre un document.</p>
      <div id="abs-cal"></div>
      <p class="sec abs-sec">Raison</p>
      ${richHtml('abs-reason','Ex. congé familial, formation, déplacement…')}
      <div class="acts"><button data-a="absSend">Envoyer la demande</button></div>
      <p class="hint">Votre demande part au responsable de l’équipe. Sa décision apparaîtra dans « Mes demandes » et vous sera envoyée par e-mail.</p></div>`;
  body=statusCard+formCard;
  setTimeout(mountCal,0);
 }

 if(SUB==='mes'){
  body=`<div class="card"><p class="sec">Mes demandes</p>
   <p class="m">Chaque demande affiche la décision du responsable et son message. Vous pouvez ajouter un document tant qu’elle est en attente.</p>
   ${mine.items.map(r=>card(r,'mine')).join('')||'<p class="m">Vous n’avez encore envoyé aucune demande.</p>'}</div>`;
 }

 if(SUB==='traiter'&&owner){
  const toDo=all.items.filter(r=>r.status==='pending');
  const done=all.items.filter(r=>r.status!=='pending');
  const urgent=tickets.items.filter(x=>x.urgent&&x.status!=='Résolu');
  body=`<div class="card"><p class="sec">Demandes à traiter · ${toDo.length}</p>
    ${toDo.map(r=>card(r,'decide')).join('')||'<p class="m">Aucune demande en attente.</p>'}</div>
   <div class="card"><p class="sec">Décisions passées</p>
    ${done.map(r=>card(r,'view')).join('')||'<p class="m">Aucune décision pour le moment.</p>'}</div>
   ${teamBlock(t,st)}
   <div class="card"><p class="sec">Demandes urgentes</p>
    <p class="m">Elles restent visibles pour toute l’équipe, même pendant une absence.</p>
    ${urgent.map(x=>`<button class="row" data-a="open" data-id="${x.id}"><span>#${x.number} · ${esc(x.customer_name||'Client')}</span><span class="tag">${esc(x.status)}</span></button>`).join('')||'<p class="m">Aucune demande urgente.</p>'}</div>`;
 }

 return `<h1>Disponibilité</h1>${tabsHtml(owner)}${body}`;
};

reg.act.absTab=el=>{
 // Avant de changer d’onglet, on garde le calendrier et la raison en cours de rédaction.
 if(SUB==='demander'){
  const r=document.getElementById('rf-abs-reason');
  if(r)DRAFT=r.innerHTML;
  if(PICKER)PSTATE=PICKER.getValue();
 }
 SUB=el.dataset.k;
 return load();
};

reg.act.absBack=async()=>{
 try{await api('team?action=absence',{body:{absent:false,msg:''}});say('Statut : disponible.')}
 catch(e){say(e.message,false)}
 return load();
};

// Envoi : la demande est créée, puis chaque document est joint. En cas d’échec d’un document, la demande reste créée.
reg.act.absSend=async()=>{
 if(!PICKER){say('Le calendrier n’est pas prêt. Rechargez la page.',false);return}
 const v=PICKER.getValue();
 const reason=richRead('abs-reason');
 if(!reason.text){say('Expliquez la raison de votre indisponibilité.',false);return}
 const files=richFiles('abs-reason');
 let created;
 try{
  created=await api('absences?action=create',{body:{mode:v.mode,start_date:v.startDate,end_date:v.endDate,
   return_date:v.returnDate,return_time:v.returnTime,reason_html:reason.html}});
 }catch(e){say(e.message,false);return}
 let warn='';
 try{for(const f of files)await api('absences?action=upload',{body:{id:created.id,filename:f.filename,mime:f.mime,data:f.data}})}
 catch(e){warn=e.message}
 richReset('abs-reason');
 DRAFT='';PSTATE=null;SUB='mes';
 if(warn)say('Demande envoyée, mais un document n’a pas pu être joint : '+warn,false);
 else say('Demande envoyée au responsable.');
 return load();
};

reg.act.absUpload=async el=>{
 const id=Number(el.dataset.id),f=document.getElementById('abs-up-'+id)?.files?.[0];
 if(!f){say('Choisissez un document.',false);return}
 if(f.size>2*1024*1024){say('Fichier trop volumineux : 2 Mo maximum.',false);return}
 try{
  const data=await readB64(f);
  await api('absences?action=upload',{body:{id,filename:f.name,mime:f.type||'application/octet-stream',data}});
  say('Document ajouté à votre demande.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.act.absAccept=async el=>{
 try{
  await api('absences?action=decide',{body:{id:Number(el.dataset.id),decision:'accept'}});
  say('Demande acceptée. L’agent a été prévenu.');
 }catch(e){say(e.message,false)}
 return load();
};

// Refus : fenêtre avec motif obligatoire, mise en forme et documents.
reg.act.absRefuse=el=>{
 richReset('abs-refuse');
 openModal(`<div class="mbox"><div class="mbody">
  <p class="t">Refuser la demande</p>
  <p class="m">Expliquez les raisons du refus. Vous pouvez demander à l’agent des précisions ou des documents, et joindre vous-même un fichier.</p>
  ${richHtml('abs-refuse','Ex. merci de nous transmettre le justificatif…')}
 </div><div class="mfoot">
  <button class="g" data-a="closeModal">Annuler</button>
  <button class="danger" data-a="absRefuseGo" data-id="${el.dataset.id}">Refuser la demande</button>
 </div></div>`);
};

reg.act.absRefuseGo=async el=>{
 const id=Number(el.dataset.id);
 const msg=richRead('abs-refuse');
 if(!msg.text){say('Expliquez la raison du refus.',false);return}
 const files=richFiles('abs-refuse');
 try{await api('absences?action=decide',{body:{id,decision:'refuse',message_html:msg.html}})}
 catch(e){say(e.message,false);return}
 let warn='';
 try{for(const f of files)await api('absences?action=upload',{body:{id,filename:f.filename,mime:f.mime,data:f.data}})}
 catch(e){warn=e.message}
 richReset('abs-refuse');
 closeModal();
 if(warn)say('Refus enregistré, mais un document n’a pas pu être joint : '+warn,false);
 else say('Demande refusée. L’agent a été prévenu.');
 return load();
};
