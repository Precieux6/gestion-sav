// Connexions (propriétaire), conservation (propriétaire). Stockage des pièces jointes et clés d’intégration.
import {$,esc,fmtDate,S,api,reg,say,load,NOTIFY,download} from './core.js';

const ck=(b,label)=>`<div class="kv"><span>${label}</span>${b?'<b class="ok">oui</b>':'<b class="ko">non</b>'}</div>`;
const mo=n=>n>=1048576?(n/1048576).toFixed(1)+' Mo':Math.max(1,Math.round(n/1024))+' Ko';

// Carte de stockage : usage propre à l’équipe, et niveau de capacité de la plateforme (sans détail interne).
function storageCard(st){
 const level=st.platform_status;
 const warn=level==='full'
  ?'<div class="notice ko">Le stockage de la plateforme est presque plein : les nouvelles pièces jointes peuvent être refusées. Prévenez l’éditeur.</div>'
  :level==='warn'
  ?'<div class="notice">Le stockage de la plateforme approche de sa limite. Prévenez l’éditeur.</div>'
  :'';
 return `<div class="card"><p class="sec">Stockage des pièces jointes</p>
  <p class="m">${st.files} fichier(s) enregistré(s) pour votre équipe.</p>
  <div class="kv"><span>Enregistrés sur la plateforme</span><span>${mo(st.db_bytes)}</span></div>
  <div class="kv"><span>Enregistrés sur Cloudflare R2</span><span>${st.r2_enabled?mo(st.r2_bytes):'R2 non activé'}</span></div>
  <p class="hint">Limites d’envoi : 2,5 Mo par fichier, 8 Mo au total par message.</p>
  ${warn}
 </div>`;
}

reg.views.connexions=async()=>{
 const [s,dns]=await Promise.all([api('settings'),api('dns').catch(()=>null)]);
 const setup=(s.setup_messages||[]).map(m=>`<div class="note"><small>${esc(m.from_email)} · ${esc(m.subject)}</small>${esc(m.body_text||'')}</div>`).join('');
 const dnsBlock=dns
  ?`${ck(dns.spf,'SPF · autorise le serveur d’envoi')}${ck(dns.dkim,'DKIM · signe les messages')}${ck(dns.dmarc,'DMARC · politique en cas d’échec')}<p class="hint">Domaine vérifié : ${esc(dns.domain)}</p>`
  :'<p class="m">Vérification DNS indisponible.</p>';
 return `<h1>Connexions</h1>
 <div class="card"><p class="sec">1. Réception : adresse de redirection</p>
  <p class="m">Redirigez votre adresse de support vers l’adresse ci-dessous. Dans Omnimail, créez une redirection de votre adresse de support vers cette adresse. Gmail : paramètres, « Transfert et POP/IMAP », ajoutez l’adresse, puis saisissez le code de confirmation reçu ici.</p>
  <div class="note"><b>${esc(s.address)}</b></div>
  <div class="acts"><button class="g" data-a="copy" data-t="${esc(s.address)}">Copier</button></div>
  <label class="fld">Votre adresse de support actuelle<input id="se" type="email" value="${esc(s.support_email)}" placeholder="support@votredomaine.fr"></label>
  <div class="acts"><button data-a="saveSupport">Enregistrer</button></div>
  <p>Adresse de réception joignable : ${s.reachable?'<b class="ok">oui</b>':'<b class="ko">en attente</b>'} · Tickets reçus : ${s.tickets}</p>
  <div class="acts"><button class="g" data-a="testSend">Envoyer un e-mail de test</button></div>
  ${setup?`<p class="sec">Messages de configuration reçus</p>${setup}`:''}
 </div>
 <div class="card"><p class="sec">2. Envoi des réponses</p>
  <p class="m">${s.custom_smtp?'Vos réponses partent depuis votre propre adresse (SMTP personnel).':`Vos réponses partent au nom de « ${esc(s.name)} » depuis ${esc(s.address)}. Les réponses des clients reviennent dans la plateforme.`} Aujourd’hui : ${s.sent_24h} / ${s.daily_limit} réponses sur 24 h.</p>
  <div class="card"><p class="sec">Domaine : SPF, DKIM, DMARC</p>${dnsBlock}</div>
  <details><summary>Option avancée : envoyer depuis ma propre adresse (SMTP)</summary>
   <div class="acts"><input id="sh" placeholder="Serveur SMTP"><input id="sp" placeholder="Port (587)"><input id="su" placeholder="Identifiant"><input id="sw" type="password" placeholder="Mot de passe ou clé SMTP"></div>
   <div class="acts"><button data-a="saveSmtp">Enregistrer</button>${s.custom_smtp?'<button class="g" data-a="clearSmtp">Revenir à l’envoi par la plateforme</button>':''}</div>
  </details>
 </div>
 ${storageCard(s.storage)}
 <div class="card"><p class="sec">3. Notifications par e-mail</p>${NOTIFY.map(([k,l])=>`<label class="chk"><input type="checkbox" data-c="notify" data-k="${k}" ${s.notify[k]?'checked':''}> ${l}</label>`).join('')}<p class="m">Toutes les notifications partent par e-mail.</p></div>
 <div class="card"><p class="sec">Accès aux formations</p><p class="m">Mode de réinitialisation des accès perdus. Remboursements et litiges de paiement restent toujours manuels.</p>
  <select data-c="access">${s.options.access.map(o=>`<option ${o===s.access_mode?'selected':''}>${esc(o)}</option>`).join('')}</select></div>
 <div class="card"><p class="sec">Intelligence artificielle (clé Anthropic)</p>
  <p class="m">Votre clé est chiffrée et ne s’affiche plus après l’enregistrement. Sans clé, les brouillons viennent des macros. La facturation se fait directement chez Anthropic, à l’usage.</p>
  <div class="acts"><input id="ak" type="password" placeholder="sk-ant-…"><button data-a="saveAi">Enregistrer la clé</button>${s.ai_configured?'<button class="g" data-a="testAi">Tester</button><button class="g" data-a="clearAi">Supprimer la clé</button>':''}<span class="tag">${s.ai_configured?'Configurée':'Non configurée'}</span></div></div>
 <div class="card"><p class="sec">LearnyBox</p><p class="m">Niveau d’accès. Les clés sont chiffrées ; le connecteur sera branché ultérieurement.</p>
  <select data-c="lbmode">${s.options.lb.map(o=>`<option ${o===s.lb_mode?'selected':''}>${esc(o)}</option>`).join('')}</select>
  <div class="acts"><input id="lk" placeholder="Clé API"><input id="lsec" type="password" placeholder="Clé secrète des webhooks"><button data-a="saveLb">Enregistrer</button><span class="tag">${s.lb_configured?'Configurée':'Non configurée'}</span></div></div>
 <div class="card"><p class="sec">Anti-boucle : courriers ignorés</p><p class="m">Ignorés automatiquement : réponses automatiques et absences, rapports d’échec, adresses « ne-pas-répondre », listes de diffusion, messages venant de votre propre adresse, et tout expéditeur qui écrit plus de 5 fois en 10 minutes. Ils sont conservés 30 jours avec leur motif.</p></div>`;
};

reg.act.copy=el=>{navigator.clipboard?.writeText(el.dataset.t);say('Adresse copiée.');return load()};
reg.act.saveSupport=async()=>{
 try{await api('settings',{body:{support_email:$('#se').value.trim()}});say('Enregistré.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.testSend=async()=>{
 try{const r=await api('settings?action=test-send',{body:{}});say(r.ok)}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.saveSmtp=async()=>{
 try{await api('settings',{body:{smtp:{host:$('#sh').value.trim(),port:$('#sp').value.trim(),user:$('#su').value.trim(),pass:$('#sw').value}}});say('SMTP personnel enregistré.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.clearSmtp=async()=>{
 try{await api('settings',{body:{clearSmtp:true}});say('Envoi par la plateforme rétabli.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.chg.notify=async()=>{
 const n={};
 document.querySelectorAll('[data-c="notify"]').forEach(c=>{n[c.dataset.k]=c.checked});
 try{await api('settings?action=notify',{body:{notify:n}});say('Notifications enregistrées.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.chg.access=async el=>{
 try{await api('settings?action=access',{body:{mode:el.value}});say('Mode d’accès enregistré.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.saveAi=async()=>{
 try{await api('settings?action=ai-key',{body:{key:$('#ak').value.trim()}});say('Clé enregistrée.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.testAi=async()=>{
 try{const r=await api('settings?action=ai-test',{body:{}});say(r.ok)}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.clearAi=async()=>{
 if(!confirm('Supprimer la clé ? Les brouillons reviendront aux macros.'))return load();
 try{await api('settings?action=ai-key',{body:{key:''}});say('Clé supprimée.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.chg.lbmode=async el=>{
 try{await api('settings?action=lb-mode',{body:{mode:el.value}});say('Niveau LearnyBox enregistré.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.saveLb=async()=>{
 try{await api('settings?action=lb-key',{body:{key:$('#lk').value.trim(),secret:$('#lsec').value.trim()}});say('Clés LearnyBox enregistrées.')}
 catch(e){say(e.message,false)}
 return load();
};

reg.views.retention=async()=>{
 const r=await api('admin?view=retention');
 return `<h1>Conservation des données</h1>
 <div class="card"><p class="sec">Durée de conservation des tickets clôturés</p><p class="m">Au terme de ce délai, les tickets clôturés et leurs pièces jointes sont supprimés automatiquement.</p>
 <div class="acts"><select id="rm">${r.options.map(o=>`<option value="${o}" ${o===r.months?'selected':''}>${o} mois</option>`).join('')}</select><button data-a="retSave">Enregistrer la durée</button></div><p class="m">Durée actuelle : ${r.months} mois</p></div>
 <div class="card"><p class="sec">Export des données d’un client</p><p class="m">Sur demande du client, exportez ses tickets et messages.</p><div class="acts"><input id="exE" type="email" placeholder="Adresse e-mail du client"><button data-a="exportC">Exporter</button></div></div>
 <div class="card"><p class="sec">Suppression sur demande</p><p class="m">Supprime définitivement les données d’un client, y compris ses pièces jointes. Action irréversible : recopiez l’adresse pour confirmer.</p>
 <div class="acts"><input id="puE" type="email" placeholder="Adresse e-mail du client"><input id="puC" type="email" placeholder="Recopiez l’adresse"><button class="danger" data-a="purgeC">Supprimer les données</button></div></div>`;
};
reg.act.retSave=async()=>{
 try{await api('admin?action=retention',{body:{months:+$('#rm').value}});say('Durée enregistrée.')}
 catch(e){say(e.message,false)}
 return load();
};
reg.act.exportC=async()=>{
 const em=$('#exE').value.trim();
 if(!em){say('Saisissez l’adresse du client.',false);return load()}
 try{
  const j=await api('admin?view=export&email='+encodeURIComponent(em));
  download(`export-${em}.json`,JSON.stringify(j,null,2));
  say('Export prêt.');
 }catch(e){say(e.message,false)}
 return load();
};
reg.act.purgeC=async()=>{
 const em=$('#puE').value.trim(),cf=$('#puC').value.trim();
 if(!confirm('Supprimer définitivement toutes les données de ce client ? Action irréversible.'))return load();
 try{const r=await api('admin?action=purge',{body:{email:em,confirm:cf}});say(`${r.tickets} ticket(s) supprimé(s).`)}
 catch(e){say(e.message,false)}
 return load();
};

reg.views.journal=async()=>{
 const d=await api('admin?view=journal');
 return `<h1>Journal</h1><div class="acts"><a class="btn" href="/api/admin?view=journal&format=csv">Exporter le journal (CSV)</a></div>
 <div class="card">${d.events.map(e=>`<div class="kv"><span>${e.number?'#'+e.number+' · ':''}${esc(e.label)}</span><span>${esc(e.actor)} · ${fmtDate(e.created_at)}</span></div>`).join('')||'<p class="m">Aucun événement.</p>'}</div>`;
};
