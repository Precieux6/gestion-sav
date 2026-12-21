import {q,tx} from '../lib/db.js';
import {session} from '../lib/actor.js';

// Étiquettes de l’espace : lecture et gestion par tous les membres, comme dans la maquette.
// Renommer une étiquette la met aussi à jour sur tous les tickets qui la portent. Les doublons sont évités.
const clip=(s,n)=>String(s??'').trim().slice(0,n);

export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {sv}=s;
 const act=String(req.query.action||'');
 try{
  if(req.method==='GET')return res.json({labels:sv.labels||[]});
  if(req.method!=='POST')return res.status(405).end();
  const l=clip(req.body?.label,20);
  if(act==='add'){
   if(!l)return res.status(400).json({error:'Étiquette vide.'});
   await q('update services set labels=array_append(labels,$2) where id=$1 and not ($2 = any(labels))',[sv.id,l]);
   return res.json({ok:true});
  }
  if(act==='remove'){
   await tx(async c=>{
    await c.query('update services set labels=array_remove(labels,$2) where id=$1',[sv.id,l]);
    await c.query('update tickets set labels=array_remove(labels,$2) where service_id=$1',[sv.id,l]);
   });
   return res.json({ok:true});
  }
  if(act==='rename'){
   const nw=clip(req.body?.to,20);
   if(!l)return res.status(400).json({error:'Étiquette vide.'});
   if(!nw)return res.status(400).json({error:'Le nouveau nom est vide.'});
   const current=sv.labels||[];
   if(!current.includes(l))return res.status(404).json({error:'Étiquette introuvable.'});
   if(nw!==l&&current.includes(nw))return res.status(409).json({error:'Cette étiquette existe déjà.'});
   await tx(async c=>{
    await c.query(
     'update services set labels=array(select distinct case when x=$2 then $3 else x end from unnest(labels) x) where id=$1',
     [sv.id,l,nw]);
    await c.query(
     'update tickets set labels=array(select distinct case when x=$2 then $3 else x end from unnest(labels) x) where service_id=$1 and $2 = any(labels)',
     [sv.id,l,nw]);
   });
   return res.json({ok:true});
  }
  return res.status(400).json({error:'Action inconnue.'});
 }catch(e){console.error(e);res.status(500).json({error:'Erreur serveur'})}
}
