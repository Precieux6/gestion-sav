import {q,tx} from '../lib/db.js';
import {session} from '../lib/actor.js';

// Améliorations : corrections des agents sur les brouillons. Seul le propriétaire les applique aux macros.
// Un ticket sensible n’entre jamais dans une macro : sa correction ne compte que dans les statistiques.
export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 if(me.role!=='owner')return res.status(403).json({error:'Réservé au propriétaire.'});
 try{
  if(req.method==='GET'){
   const rows=(await q(`select c.id,c.ticket_id,c.macro_id,c.draft_original,c.final_text,c.sensitive,c.created_at,
     t.number,m.name macro_name
    from corrections c left join tickets t on t.id=c.ticket_id left join macros m on m.id=c.macro_id
    where c.service_id=$1 and c.applied=false and c.ignored=false order by c.created_at desc limit 200`,[sv.id])).rows;
   return res.json({items:rows.map(r=>({id:r.id,ticket_id:r.ticket_id,number:r.number,macro_id:r.macro_id,macro_name:r.macro_name,
    sensitive:r.sensitive,draft_original:r.sensitive?null:r.draft_original,final_text:r.sensitive?null:r.final_text,created_at:r.created_at}))});
  }
  if(req.method!=='POST')return res.status(405).end();
  const act=String(req.query.action||''),id=Number(req.body?.id);
  if(!Number.isInteger(id))return res.status(400).json({error:'Correction invalide.'});
  const c=(await q(`select c.*,t.customer_name from corrections c left join tickets t on t.id=c.ticket_id
   where c.id=$1 and c.service_id=$2`,[id,sv.id])).rows[0];
  if(!c)return res.status(404).json({error:'Correction introuvable.'});

  if(act==='ignore'){
   await q('update corrections set ignored=true where id=$1',[c.id]);
   return res.json({ok:true});
  }
  if(act==='apply'){
   if(c.sensitive)return res.status(400).json({error:'Une correction de ticket sensible ne peut pas entrer dans une macro.'});
   if(!c.macro_id)return res.status(400).json({error:'Cette correction n’est liée à aucune macro.'});
   const name=(c.customer_name||'').trim();
   const body=(name?c.final_text.split(name).join('{p}'):c.final_text).slice(0,5000);
   await tx(async cl=>{
    await cl.query('update macros set body=$2 where id=$1 and service_id=$3',[c.macro_id,body,sv.id]);
    await cl.query('update corrections set applied=true where id=$1',[c.id]);
   });
   return res.json({ok:true});
  }
  return res.status(400).json({error:'Action inconnue.'});
 }catch(e){console.error(e);res.status(500).json({error:'Erreur serveur'})}
}
