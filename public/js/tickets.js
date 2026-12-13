// Tickets : liste, fiche, réponse avec envoi différé, brouillon, macros, relances, prise en charge, transfert, vérifications, demandes.
import {$,esc,fmtDate,S,api,reg,say,load,go,isOwner,TABS,STAT,SEND_DELAY} from './core.js';

reg.views.tickets=async()=>{
 const p=new URLSearchParams();
 if(S.status!=='Tous')p.set('status',S.status);
 if(S.owner)p.set('owner',S.owner);
 if(S.tab)p.set('tab',S.tab);
 if(S.q)p.set('q',S.q);
 const [l,t]=await Promise.all([api('tickets?'+p),api('team')]);
 const tabs=TABS.map(([k,n])=>`<button class="pill ${S.tab===k?'on':''}" data-a="tab" data-k="${k}">${n} (${l.counts[k]||0})</button>`).join('');
 const owners=`<option value="">Tous les tickets</option><option value="me" ${S.owner==='me'?'selected':''}>Mes tickets</option><option value="none" ${S.owner==='none'?'selected':''}>Non assignés</option>`+
  t.members.filter(m=>m.id!==S.me.id).map(m=>`<option value="${m.id}" ${S.owner===m.id?'selected':''}>${esc(m.name)}</option>`).join('');
 const statuses=['Tous',...STAT].map(s=>`<option ${S.status===s?'selected':''}>${esc(s)}</option>`).join('');
 const rows=l.items.map(x=>`<button class="row" data-a="open" data-id="${x.id}"><div class="grow0"><p class="t">${esc(x.customer_name||'Client')} · #${x.number}</p><p class="m">${esc(x.category)} · ${x.sensitive?'Aperçu masqué':esc(x.preview||'')}</p></div><div class="tags">${x.sensitive?'<span class="tag o">Sensible</span>':''}<span class="tag">${esc(x.status)}</span>${x.urgent?'<span class="tag o">Urgent</span>':''}${x.late?'<span class="tag late">En retard</span>':''}${x.spam?'<span class="tag">Spam</span>':''}${x.owner?`<span class="tag">${esc(x.owner)}</span>`:''}${(x.labels||[]).map(lb=>`<span class="tag">${esc(lb)}</span>`).join('')}</div></button>`).join('')||'<p class="m">Aucun ticket pour ces critères.</p>';
 return `<h1>Tickets</h1><div class="tabs">${tabs}</div>
 <div class="bar2"><select data-c="owner">${owners}</select><input value="${esc(S.q)}" placeholder="Rechercher un nom, un numéro, un mot" data-c="q"><select data-c="status">${statuses}</select></div>
 <div class="card">${rows}</div>`;
};

reg.views.ticket=async()=>{
 const me=S.me;
 const [d,mac,t,lab]=await Promise.all([
  api(`tickets?id=${S.tid}${S.reveal?'&reveal=1':''}`),
  api('macros'),
  api('team'),
  api('labels')
 ]);
 const tk=d.ticket,mine=tk.owner_id===me.id,closed=tk.closed,adm=isOwner();
 S.ticket=tk;
 const macroOpts='<option value="">Aucune</option>'+mac.macros.filter(m=>m.active||m.id===tk.macro_id)
  .map(m=>`<option value="${m.id}" ${m.id===tk.macro_id?'selected':''}>${esc(m.name)}${m.active?'':' (désactivée)'}</option>`).join('');
 const canTake=!tk.owner_id&&!closed;
 const canMove=(adm||mine)&&!closed;
 const ownerBtns=(canTake?'<button class="g" data-a="claim">Prendre en charge</button>':'')+
  (canMove?`<select id="trs"><option value="">Transférer à…</option>${t.members.filter(m=>m.id!==tk.owner_id).map(m=>`<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select><button class="g" data-a="transfer">Transférer</button>`:'');
 const tl=tk.labels||[];
 const labs=tl.map(l=>`<span class="tag">${esc(l)}${closed?'':` <a href="#" class="x" data-a="unlabel" data-l="${esc(l)}">×</a>`}</span>`).join('');
 const freeLabs=lab.labels.filter(l=>!tl.includes(l));
 const addLab=!closed&&freeLabs.length?`<select data-c="label"><option value="">+ Étiquette</option>${freeLabs.map(l=>`<option>${esc(l)}</option>`).join('')}</select>`:'';
 const checks=(tk.checks||[]).map((c,i)=>`<label class="chk"><input type="checkbox" data-c="check" data-i="${i}" ${c.done?'checked':''} ${closed?'disabled':''}> ${esc(c.label)}</label>`).join('');
 const thread=d.messages.map(m=>{
  if(m.direction==='note')return `<div class="note hi"><small>Note interne · ${esc(m.author||'')} · ${fmtDate(m.at)}</small>${esc(m.text||'')}</div>`;
  if(m.direction==='in')return `<div class="rw r"><div class="bub bc"><small>${esc(tk.customer_name||'Client')} · ${fmtDate(m.at)}</small>${m.text==null?'Message masqué dans cette vue.':esc(m.text)}</div></div>`;
  return `<div class="rw l"><div class="bub bt"><small>Support · ${fmtDate(m.at)}</small>${esc(m.text||'')}</div></div>`;
 }).join('');
 const reveal=d.masked?'<div class="acts"><button class="g" data-a="reveal">Afficher le message complet</button></div>':'';
 const reqs=d.requests.map(r=>`<div class="note"><small>Demande à l’administrateur · ${esc(r.requested_by||'')} · ${fmtDate(r.created_at)}</small>${esc(r.situation)}</div>`+
  (r.answer
   ?`<div class="note hi"><small>Réponse de l’administrateur</small>${esc(r.answer)}</div>`+(adm?'':`<div class="acts"><button data-a="useAns" data-r="${r.id}">Utiliser comme base de réponse</button></div>`)
   :adm
    ?`<label class="fld">Votre réponse à l’agent<textarea id="ans-${r.id}"></textarea></label><div class="acts"><button data-a="adAns" data-r="${r.id}" data-t="${tk.id}">Envoyer la réponse</button></div>`
    :`<div class="acts"><button class="g" data-a="remind">Relancer l’administrateur</button></div>`)).join('');
 const askForm=!adm&&!closed?`<label class="fld">Situation et décision demandée<textarea id="sit">Situation : ${esc(tk.category)} (#${tk.number}).\nDécision demandée : </textarea></label><div class="acts"><button class="g" data-a="adReq">Transmettre à l’administrateur</button></div>`:'';
 const reqCard=(reqs||askForm)?`<div class="card"><p class="sec">Demandes à l’administrateur</p>${reqs}${askForm}</div>`:'';
 const dups=d.duplicates.map(x=>`<div class="kv"><span>#${x.number} · ${esc(x.category)}</span><button class="g" data-a="merge" data-from="${x.id}">Fusionner ici</button></div>`).join('');
 const acts=closed
  ?'<div class="acts"><button class="g" data-a="reopen">Rouvrir le ticket</button></div>'
  :`<div class="acts"><button class="g" data-a="relance">Relancer</button><button class="g" data-a="urgent">${tk.urgent?'Retirer l’urgence':'Marquer urgent'}</button><a class="btn g" href="https://formation-elearning.learnybox.com/app/crm/" target="_blank" rel="noopener">Ouvrir l’administration LearnyBox</a>${tk.spam?'<button class="g" data-a="notSpam">Ce n’est pas du spam</button>':''}<button class="ok" data-a="resolve">Marquer résolu</button></div>`;
 const composer=closed?'<p class="m">Ticket résolu et fermé définitivement.</p>':`
 ${tk.owner_id&&!mine?`<p class="m"><b>${esc(tk.owner)}</b> a pris ce ticket en charge. Vous pouvez reprendre la prise en charge à l’envoi, après confirmation.</p>`:''}
 <label class="fld">Salutation<input id="gr" value="${esc(tk.greeting||'')}" placeholder="${esc(tk.customer_name||'')}" data-c="greet"></label>
 <label class="fld">Votre réponse, à partir du brouillon généré<textarea id="dr" data-c="draft" placeholder="Écrivez votre réponse…">${esc(tk.draft||'')}</textarea></label>
 <div class="foot"><label class="chk"><input type="checkbox" id="asnote"> Envoyer comme note interne (visible de l’équipe seulement)</label>${tk.sensitive?'<label class="chk"><input type="checkbox" id="lu"> J’ai relu le message complet du client</label>':''}</div>
 <p class="hint">Signature : ${esc(me.name)} ${esc(me.surname||'')} · ${esc(S.sv?.name||'')}</p>
 <div class="acts"><button class="g" data-a="prev">Aperçu</button><button data-a="send">Envoyer</button></div>
 <div id="prev" class="note" ${S.prevOpen?'':'hidden'}>${esc(tk.draft||'')}\n\n— ${esc(me.name)} ${esc(me.surname||'')} · ${esc(S.sv?.name||'')}</div>
 <p class="hint">Ctrl+Entrée pour envoyer. Le message part après ${SEND_DELAY} secondes, sauf annulation.</p>`;
 const hist=d.history.map(x=>`<button class="row" data-a="open" data-id="${x.id}"><span>#${x.number} · ${esc(x.category)}</span><span class="tag">${esc(x.status)}</span></button>`).join('')||'<p class="m">Aucun autre ticket pour ce client.</p>';
 const events=d.events.map(e=>`<div class="kv"><span>${esc(e.label)}</span><span>${esc(e.actor)} · ${fmtDate(e.created_at)}</span></div>`).join('')||'<p class="m">Aucun événement.</p>';
 return `<h1>${esc(tk.customer_name||'Client')} · #${tk.number}</h1>
 <p class="m">${esc(tk.subject)} · ${esc(tk.customer_email)}</p>
 <div class="card"><div class="facts">
  <div><span>Catégorie</span>${esc(tk.category)}</div>
  <div><span>Procédure du livret</span>${esc(tk.procedure)}</div>
  <div><span>Niveau de confiance</span>${esc(tk.confidence)}</div>
  <div><span>Pris en charge par</span>${tk.owner_id?`<b>${esc(tk.owner)}</b>`:'Non assigné'}</div>
  <div><span>Macro source</span><select data-c="macro" ${closed?'disabled':''}>${macroOpts}</select></div>
 </div>
 <div class="acts"><span class="tag">${esc(tk.status)}</span>${tk.sensitive?'<span class="tag o">Sensible</span>':''}${tk.urgent?'<span class="tag o">Urgent</span>':''}${labs}${addLab}</div>
 <div class="acts">${ownerBtns}</div></div>
 <div class="card"><p class="sec">Vérifications avant envoi</p>${checks||'<p class="m">Aucune vérification pour ce ticket.</p>'}</div>
 ${acts}
 ${dups?`<div class="card"><p class="sec">Doublons possibles</p>${dups}</div>`:''}
 ${reqCard}
 <div class="card"><p class="sec">Conversation</p>${thread}${reveal}<div class="sep"></div>${composer}</div>
 <div class="card"><p class="sec">Historique du client</p>${hist}</div>
 <div class="card"><p class="sec">Journal du ticket</p>${events}</div>`;
};

async function tact(name,body,ok,id=S.tid){
 try{await api(`tickets?id=${id}&action=${name}`,{body:body||{}});if(ok)say(ok)}
 catch(e){say(e.message,false)}
 return load();
}

// Envoi effectif, appelé à l’échéance du délai si l’envoi n’a pas été annulé.
async function doReply(id,text,note,read,takeover){
 try{
  const r=await api(`tickets?id=${id}&action=reply`,{body:{text,note,read_confirmed:read,takeover:!!takeover}});
  say(note?'Note interne ajoutée.':r.unchanged?'Message envoyé tel que proposé.':'Message envoyé.');
 }catch(e){
  if(e.code==='owner'&&!takeover&&confirm(`${e.owner} a pris ce ticket en charge. Reprendre la prise en charge pour répondre ?`))
   return doReply(id,text,note,read,true);
  say(e.message,false);
 }
 return load();
}

async function draftAct(name,body,ok){
 try{await api(`tickets?id=${S.tid}&action=${name}`,{body});say(ok)}
 catch(e){
  if(e.code==='draft_modified'){
   if(confirm(e.message)){
    try{await api(`tickets?id=${S.tid}&action=${name}`,{body:{...body,force:true}});say(ok)}
    catch(e2){say(e2.message,false)}
   }else say('Opération annulée.',false);
  }else say(e.message,false);
 }
 return load();
}

reg.act.open=el=>go('ticket',{tid:+el.dataset.id});
reg.act.tab=el=>{S.tab=el.dataset.k;S.view='tickets';S.tid=null;return load()};

// Lance l’envoi différé : le message est enregistrié comme brouillon, puis envoyé à l’échéance.
reg.act.send=async()=>{
 const text=($('#dr')?.value||'').trim();
 if(!text){say('Écrivez un message avant d’envoyer.',false);return load()}
 if(S.undo){say('Un envoi est déjà en attente.',false);return load()}
 const id=S.tid,note=!!$('#asnote')?.checked,read=!!$('#lu')?.checked;
 api(`tickets?id=${id}`,{method:'PATCH',body:{draft:text}}).catch(()=>{});
 const t=setTimeout(()=>{
  const u=S.undo;S.undo=null;
  if(u)doReply(u.id,u.text,u.note,u.read);
 },SEND_DELAY*1000);
 S.undo={t,id,text,note,read,until:Date.now()+SEND_DELAY*1000};
 say('');
 return load();
};

// Annulation : le message revient dans l’éditeur du ticket, prêt à être corrigé.
reg.act.undo=async()=>{
 const u=S.undo;
 if(!u)return load();
 clearTimeout(u.t);S.undo=null;
 try{await api(`tickets?id=${u.id}`,{method:'PATCH',body:{draft:u.text}})}catch{}
 say('Envoi annulé. Votre message est revenu dans l’éditeur pour être relu.');
 if(S.view!=='ticket'||S.tid!==u.id)return go('ticket',{tid:u.id});
 return load();
};

reg.act.prev=()=>{S.prevOpen=!S.prevOpen;return load()};
reg.act.reveal=()=>{S.reveal=true;return load()};
reg.act.relance=()=>draftAct('relance',{},'Relance préparée, à valider.');
reg.act.claim=()=>tact('claim',{},'Ticket pris en charge.');
reg.act.transfer=()=>{const to=$('#trs')?.value;if(!to){say('Choisissez un membre.',false);return load()}return tact('transfer',{to},'Ticket transféré.')};
reg.act.unlabel=el=>tact('label',{label:el.dataset.l,on:false},'Étiquette retirée.');
reg.act.urgent=()=>tact('urgent',{urgent:!S.ticket.urgent},S.ticket.urgent?'Urgence retirée.':'Ticket marqué urgent.');
reg.act.notSpam=()=>tact('not-spam',{},'Reclassé : pas du spam.');
reg.act.resolve=()=>confirm('Fermer définitivement ce ticket ? Vous ne pourrez plus envoyer de message.')?tact('resolve',{},'Ticket fermé.'):load();
reg.act.reopen=()=>tact('reopen',{},'Ticket rouvert.');
reg.act.merge=el=>confirm('Fusionner ce ticket dans celui-ci ?')?tact('merge',{from:+el.dataset.from},'Tickets fusionnés.'):load();
reg.act.adReq=()=>tact('admin-request',{situation:($('#sit')?.value||'').trim()},'Demande envoyée à l’administrateur.');
reg.act.remind=()=>tact('admin-remind',{},'Relance envoyée à l’administrateur.');
reg.act.useAns=el=>tact('use-answer',{request_id:+el.dataset.r},'Réponse copiée dans le brouillon.');
reg.act.adAns=async el=>{
 const r=el.dataset.r;
 try{
  await api(`tickets?id=${el.dataset.t}&action=admin-answer`,{body:{request_id:+r,answer:($('#ans-'+r)?.value||'').trim()}});
  say('Réponse envoyée à l’agent.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.chg.macro=el=>draftAct('macro',{macro_id:el.value===''?null:Number(el.value)},'Brouillon mis à jour avec la macro choisie.');
reg.chg.label=el=>{if(el.value)return tact('label',{label:el.value,on:true},'Étiquette ajoutée.')};
reg.chg.check=el=>tact('check',{index:+el.dataset.i,done:el.checked});
reg.chg.greet=el=>tact('greeting',{greeting:el.value});
reg.chg.draft=el=>{api(`tickets?id=${S.tid}`,{method:'PATCH',body:{draft:el.value}}).catch(()=>{})};
reg.chg.gsearch=el=>{S.q=el.value.trim();S.tab='';S.status='Tous';S.owner='';go('tickets')};
reg.chg.q=el=>{S.q=el.value.trim();return load()};
reg.chg.status=el=>{S.status=el.value;return load()};
reg.chg.owner=el=>{S.owner=el.value;return load()};
