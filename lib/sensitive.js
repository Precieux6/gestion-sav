import {q,tx} from './db.js';
import {session,fullName} from './actor.js';

// Marquage d’un ticket comme sensible depuis la fiche. Tous les membres peuvent marquer ;
// seul le propriétaire peut retirer la marque. Même effet que le classement automatique :
// lecture masquée, brouillon retiré, relecture obligatoire avant tout envoi. Action journalisée.
export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 if(req.method!=='POST')return res.status(405).end();
 try{
  const id=Number(req.body?.id),on=!!req.body?.on;
  if(!Number.isInteger(id)||id<=0)return res.status(400).json({error:'Ticket invalide.'});
  if(!on&&me.role!=='owner')return res.status(403).json({error:'Seul le propriétaire peut retirer la marque sensible.'});
  const t=(await q('select id,status from tickets where id=$1 and service_id=$2',[id,sv.id])).rows[0];
  if(!t)return res.status(404).json({error:'Ticket introuvable.'});
  if(t.status==='Résolu')return res.status(409).json({error:'Ticket résolu : rouvrez-le avant de modifier sa marque.'});
  const actor=fullName(me);

  if(on){
   if((await q('select 1 from pending_sends where ticket_id=$1',[id])).rowCount)
    return res.status(409).json({error:'Un envoi est en attente pour ce ticket. Attendez la fin de l’envoi.'});
   await tx(async c=>{
    await c.query(
     `update tickets set sensitive=true,
        tabs=case when 'sensible'=any(tabs) then tabs else array_append(tabs,'sensible') end,
        draft=null,draft_html=null,draft_base=null,macro_id=null,
        status=case when status='Brouillon prêt' then 'Nouveau' else status end,
        updated_at=now()
      where id=$1`,[id]);
    await c.query('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',
     [sv.id,id,actor,'Marqué sensible : brouillon retiré, lecture masquée, relecture obligatoire avant envoi']);
   });
  }else{
   await tx(async c=>{
    await c.query(
     `update tickets set sensitive=false,
        tabs=case when cardinality(array_remove(tabs,'sensible'))=0 then array['ordinaire'] else array_remove(tabs,'sensible') end,
        updated_at=now()
      where id=$1`,[id]);
    await c.query('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',
     [sv.id,id,actor,'Marque sensible retirée']);
   });
  }
  return res.json({ok:true});
 }catch(e){
  console.error('sensible',e);
  res.status(500).json({error:'Erreur serveur'});
 }
}
