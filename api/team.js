import {q,tx} from '../lib/db.js';
import {session,fullName} from '../lib/actor.js';
import {themeInfo} from '../lib/theme.js';
import {paletteSearch} from '../lib/palette.js';

// Requêtes jusqu’à 4 Mo : nécessaire pour les documents joints (demandes, macros).
export const config={api:{bodyParser:{sizeLimit:'4mb'}}};

// Modules servis par cette fonction (limite de 12 fonctions serverless sur le plan Hobby).
// Chargés seulement à la demande : une erreur dans un module ne fait pas tomber la route équipe, donc la connexion.
// « read » et « brevo » sont appelés sans session : ils sont traités avant session(), comme les autres modules.
const MODULES={
 'absences':()=>import('../lib/absences.js'),
 'kb-import':()=>import('../lib/kb-import.js'),
 'transfert':()=>import('../lib/transfer.js'),
 'push':()=>import('../lib/push-api.js'),
 'sensible':()=>import('../lib/sensitive.js'),
 'read':()=>import('../lib/read-api.js'),
 'brevo':()=>import('../lib/brevo-api.js')
};

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clip=(s,n)=>String(s??'').trim().slice(0,n);
const fail=(res,c,error)=>res.status(c).json({error});

async function overview(sv,me){
 const members=(await q(`select u.id,u.name,u.surname,u.email,u.role,u.absent,u.absent_msg,
   (select count(*)::int from tickets t where t.owner_id=u.id and t.status<>'Résolu') open_tickets
  from users u where u.service_id=$1 and u.verified=true and u.removed_at is null
  order by (u.role='owner') desc, u.created_at`,[sv.id])).rows;
 const invites=(await q('select email,name,expires_at from invites where service_id=$1 and expires_at>now() order by expires_at',[sv.id])).rows;
 const mine=(await q('select signature from users where id=$1',[me.id])).rows[0];
 // Logo : seulement son type et une empreinte courte (pour le cache du navigateur), jamais son contenu.
 const lg=(await q('select mime,md5(data) v from team_logos where service_id=$1',[sv.id])).rows[0];
 return {
  service:{name:sv.name},
  theme:themeInfo(sv),
  logo:lg?{mime:lg.mime,v:lg.v.slice(0,12)}:null,
  me:{id:me.id,name:fullName(me),role:me.role,absent:me.absent,absent_msg:me.absent_msg,signature:mine?.signature||''},
  members:members.map(m=>({id:m.id,name:fullName(m),email:m.email,role:m.role,absent:m.absent,absent_msg:m.absent_msg,open_tickets:m.open_tickets})),
  invites
 };
}

// Performance par agent. Le taux « sans modification » compte comme envoyé tel quel un ticket sans correction enregistrée.
async function perf(sv){
 const rows=(await q(`select u.id,u.name,u.surname,
   (select count(*)::int from tickets t where t.service_id=$1 and t.owner_id=u.id and t.first_reply_at is not null) replied,
   (select round(avg(extract(epoch from (t.first_reply_at-t.created_at))/3600)::numeric,1) from tickets t
     where t.service_id=$1 and t.owner_id=u.id and t.first_reply_at is not null) delay_h,
   (select count(*)::int from tickets t where t.service_id=$1 and t.owner_id=u.id and t.first_reply_at is not null
     and not exists(select 1 from corrections c where c.ticket_id=t.id)) unchanged
  from users u where u.service_id=$1 and u.role='agent' and u.verified=true and u.removed_at is null order by u.created_at`,[sv.id])).rows;
 return rows.map(r=>({id:r.id,name:fullName(r),handled:r.replied,delay_h:r.delay_h==null?null:Number(r.delay_h),
  unchanged_pct:r.replied?Math.round(r.unchanged/r.replied*100):null}));
}

async function member(sid,id){
 return (await q('select id,name,surname,role,absent from users where id=$1 and service_id=$2 and verified=true and removed_at is null',[id,sid])).rows[0];
}

// Réaffecte les tickets ouverts d’un membre vers un autre et journalise chaque transfert.
async function moveOpen(c,sid,fromId,to,text){
 const r=(await c.query("update tickets set owner_id=$3,updated_at=now() where service_id=$1 and owner_id=$2 and status<>'Résolu' returning id",[sid,fromId,to.id])).rows;
 for(const t of r)await c.query('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',[sid,t.id,to.name,text]);
 return r.length;
}

export default async function h(req,res){
 const load=MODULES[req.query.module];
 if(load){
  try{
   const {default:run}=await load();
   return await run(req,res);
  }catch(e){
   console.error('module',req.query.module,e);
   return res.status(500).json({error:'Module indisponible.'});
  }
 }

 try{
  const s=await session(req,res);if(!s)return;
  const {me,sv}=s;
  const act=String(req.query.action||''),b=req.body||{},owner=me.role==='owner';

  if(req.method==='GET'){
   // Logo de l’équipe : image servie à tous les membres, avec le type enregistré (jamais celui annoncé par le client).
   if(req.query.view==='logo'){
    const l=(await q('select mime,data from team_logos where service_id=$1',[sv.id])).rows[0];
    if(!l)return fail(res,404,'Aucun logo.');
    res.setHeader('Content-Type',l.mime);
    res.setHeader('Cache-Control','private, max-age=86400');
    res.setHeader('X-Content-Type-Options','nosniff');
    return res.send(Buffer.from(l.data,'base64'));
   }
   // Recherche rapide (Ctrl+K) : tickets, clients et macros. Accessible à tous, sans contenu de message.
   if(req.query.view==='palette')return res.json(await paletteSearch(sv,req.query.q));
   if(req.query.view==='perf'){
    if(!owner)return fail(res,403,'Réservé au propriétaire.');
    return res.json({agents:await perf(sv)});
   }
   return res.json(await overview(sv,me));
  }
  if(req.method!=='POST')return res.status(405).end();

  switch(act){

  case 'absence':{
   const absent=!!b.absent;
   await q('update users set absent=$2,absent_msg=$3,absent_since=$4,absent_alerted=false where id=$1',
    [me.id,absent,absent?clip(b.msg,200):'',absent?new Date():null]);
   return res.json({ok:true});
  }

  // Signature personnelle : propre au compte, accessible à tous les membres. Texte brut, 500 caractères maximum.
  case 'signature':{
   const sig=String(b.signature??'').replace(/\r/g,'').trim().slice(0,500);
   await q('update users set signature=$2 where id=$1',[me.id,sig]);
   return res.json({ok:true});
  }

  case 'service-name':{
   if(!owner)return fail(res,403,'Réservé au propriétaire.');
   const name=clip(b.name,120);
   if(!name)return fail(res,400,'Le nom du service est obligatoire.');
   await q('update services set name=$2 where id=$1',[sv.id,name]);
   return res.json({ok:true});
  }

  case 'revoke-invite':{
   if(!owner)return fail(res,403,'Réservé au propriétaire.');
   const r=await q('delete from invites where service_id=$1 and email=$2',[sv.id,clip(b.email,200).toLowerCase()]);
   if(!r.rowCount)return fail(res,404,'Invitation introuvable.');
   return res.json({ok:true});
  }

  case 'reassign':{
   // Reprise des tickets d’un membre absent par le propriétaire.
   if(!owner)return fail(res,403,'Réservé au propriétaire.');
   if(!UUID.test(String(b.from||'')))return fail(res,400,'Membre introuvable.');
   const from=await member(sv.id,b.from);
   if(!from)return fail(res,400,'Membre introuvable.');
   if(from.id===me.id)return fail(res,400,'Choisissez un autre membre.');
   if(!from.absent)return fail(res,400,'Ce membre n’est pas absent.');
   const n=await tx(c=>moveOpen(c,sv.id,from.id,{id:me.id,name:fullName(me)},`Réaffecté depuis ${fullName(from)}`));
   return res.json({ok:true,count:n});
  }

  case 'transfer-ownership':{
   // Le propriétaire passe le rôle à un membre ; il redevient agent. Préalable à la suppression de son compte.
   if(!owner)return fail(res,403,'Réservé au propriétaire.');
   if(!UUID.test(String(b.member||'')))return fail(res,400,'Membre introuvable.');
   const target=await member(sv.id,b.member);
   if(!target)return fail(res,400,'Membre introuvable.');
   if(target.id===me.id)return fail(res,400,'Choisissez un autre membre.');
   await tx(async c=>{
    await c.query("update users set role='owner' where id=$1",[target.id]);
    await c.query("update users set role='agent' where id=$1",[me.id]);
    await c.query('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',
     [sv.id,fullName(me),`Rôle de propriétaire transféré à ${fullName(target)}`]);
   });
   return res.json({ok:true});
  }

  case 'remove':{
   if(!owner)return fail(res,403,'Réservé au propriétaire.');
   if(!UUID.test(String(b.member||'')))return fail(res,400,'Membre introuvable.');
   const target=await member(sv.id,b.member);
   if(!target)return fail(res,400,'Membre introuvable.');
   if(target.id===me.id||target.role==='owner')return fail(res,400,'Le propriétaire ne peut pas être retiré.');
   await tx(async c=>{
    await c.query('update users set removed_at=now(),absent=false where id=$1',[target.id]);
    await moveOpen(c,sv.id,target.id,{id:me.id,name:fullName(me)},`Réaffecté depuis ${fullName(target)} (membre retiré)`);
   });
   return res.json({ok:true});
  }

  default:
   return fail(res,400,'Action inconnue.');
  }
 }catch(e){console.error(e);res.status(500).json({error:'Erreur serveur'})}
}
