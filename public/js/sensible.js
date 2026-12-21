// Protection du contenu d’un ticket : marquage manuel comme sensible, depuis la fiche.
// Décore la fiche existante : le bloc apparaît au-dessus du journal du ticket.
import {S,api,reg,say,load,isOwner} from './core.js';

const base=reg.views.ticket;

reg.views.ticket=async()=>{
 const html=await base();
 const tk=S.ticket;
 if(!tk||tk.closed)return html;

 const action=tk.sensitive
  ?(isOwner()
    ?`<button class="g" data-a="markSensitive" data-on="0" data-id="${tk.id}">Retirer la marque sensible</button>`
    :'<p class="hint">Seul le propriétaire peut retirer la marque sensible.</p>')
  :`<button class="g" data-a="markSensitive" data-on="1" data-id="${tk.id}">Marquer comme sensible</button>`;

 const text=tk.sensitive
  ?'Ce ticket est marqué sensible : son contenu est masqué, aucun brouillon automatique n’est généré, et une relecture est exigée avant chaque envoi.'
  :'Si ce message contient une information personnelle ou difficile, marquez le ticket comme sensible. Le contenu sera masqué pour toute l’équipe, et le brouillon automatique sera retiré.';

 const card=`<div class="card"><p class="sec">Protection du contenu</p>
  <p class="m">${text}</p>
  <div class="acts">${action}</div>
 </div>`;

 const anchor='<div class="card"><p class="sec">Journal du ticket</p>';
 return html.includes(anchor)?html.replace(anchor,()=>card+anchor):html;
};

reg.act.markSensitive=async el=>{
 const on=el.dataset.on==='1',id=Number(el.dataset.id);
 const question=on
  ?'Marquer ce ticket comme sensible ? Le contenu sera masqué pour toute l’équipe et le brouillon automatique sera retiré. L’action est journalisée.'
  :'Retirer la marque sensible ? Le contenu redeviendra visible pour toute l’équipe.';
 if(!confirm(question))return load();
 try{
  await api('team?module=sensible',{body:{id,on}});
  say(on?'Ticket marqué sensible.':'Marque sensible retirée.');
 }catch(e){say(e.message,false)}
 return load();
};
