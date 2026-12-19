// Liste de suppression : adresses qui ne reçoivent plus d’enquête de satisfaction.
// Ajout ouvert à l’équipe ; retrait réservé au propriétaire. Aucun contenu de message n’est affiché ici.
import {esc,api,reg,say,load,NAV,isOwner,fmtDate} from './core.js';

// Entrée de menu visible de tous, placée avant « Journal ». Ajoutée ici pour ne pas modifier core.js.
const at=NAV.findIndex(n=>n[0]==='journal');
if(!NAV.some(n=>n[0]==='desabonn'))NAV.splice(at<0?NAV.length:at,0,['desabonn','Liste de suppression',0]);

reg.views.desabonn=async()=>{
 const d=await api('admin?view=unsubs');
 const rows=d.items.map(i=>`<div class="row static">
   <div class="grow0"><p class="t">${esc(i.email)}</p><p class="m">Ajoutée le ${esc(fmtDate(i.created_at))}${i.added_by?' par '+esc(i.added_by):''}</p></div>
   ${isOwner()?`<button class="g" data-a="unsubDel" data-e="${esc(i.email)}">Retirer</button>`:''}
  </div>`).join('');
 return `<h1>Liste de suppression</h1>
 <div class="card">
  <p class="m">Les adresses de cette liste ne reçoivent plus aucune enquête de satisfaction. L’ajout doit être confirmé par un membre de l’équipe : la catégorie « Désinscription » ne l’ajoute jamais automatiquement.</p>
  <div class="acts"><input id="us-email" type="email" placeholder="Adresse e-mail du client"><button data-a="unsubAdd">Ajouter à la liste</button></div>
 </div>
 <div class="card"><p class="sec">Adresses (${d.items.length})</p>${rows||'<p class="m">Aucune adresse dans la liste.</p>'}</div>`;
};

reg.act.unsubAdd=async()=>{
 const email=(document.getElementById('us-email')?.value||'').trim();
 if(!email){say('Saisissez une adresse e-mail.',false);return load()}
 try{
  await api('admin?action=unsub-add',{body:{email}});
  say('Adresse ajoutée à la liste de suppression.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.act.unsubDel=async el=>{
 if(!confirm('Retirer cette adresse de la liste ? Elle recevra de nouveau les enquêtes.'))return load();
 try{
  await api('admin?action=unsub-remove',{body:{email:el.dataset.e}});
  say('Adresse retirée de la liste.');
 }catch(e){say(e.message,false)}
 return load();
};
