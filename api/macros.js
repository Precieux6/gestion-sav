import {q,tx} from '../lib/db.js';
import {session} from '../lib/actor.js';

// Jeu de macros de départ, repris de la maquette. Appelé à la création d’un espace (api/auth.js).
export const DEFAULT_MACROS=[
 {name:'Accès : codes non reçus ou mot de passe perdu',body:'Bonjour {p}, ne vous inquiétez pas, je viens de faire le nécessaire. Vous allez recevoir vos accès par e-mail dans quelques instants. Pensez à regarder dans vos spams.'},
 {name:'Facture',body:'Bonjour {p}, votre facture vous a été envoyée par e-mail quelques minutes après votre achat. Pensez à regarder dans vos spams.'},
 {name:'Replay d’un webinaire',body:'Bonjour {p}, merci pour votre message et pardon pour ce contretemps. Voici le lien pour regarder le replay : [lien testé].'},
 {name:'Désinscription des e-mails',body:'Bonjour {p}, c’est fait : votre adresse est retirée de nos envois.'},
 {name:'Question avant achat',body:'Bonjour {p}, la page de la formation présente son programme, sa durée et son prix : [lien].'},
 {name:'Remboursement dans les 14 jours',body:'Bonjour {p}, je viens de vous rembourser [montant] €. La somme apparaîtra sur votre compte sous quelques jours.'},
 {name:'Message personnel (sensible)',body:'Bonjour {p}, merci pour votre message et pour votre confiance. Nous vous souhaitons beaucoup de courage.'},
 {name:'Promotion terminée',body:'Bonjour {p}, la promotion s’est terminée et le code n’est plus actif. Vous pouvez vous inscrire au tarif habituel : [lien].'},
 {name:'Relance sans réponse',body:'Bonjour {p}, je reviens vers vous au sujet de votre demande. Avez-vous pu vérifier ce point ? Je reste disponible pour vous aider.'}
];

// Le champ kind garde le nom d’origine : il identifie la macro même si le propriétaire la renomme.
export async function seedMacros(sid,run=q){
 for(const m of DEFAULT_MACROS)await run('insert into macros(service_id,name,body,kind) values($1,$2,$3,$4)',[sid,m.name,m.body,m.name]);
}

const clip=(s,n)=>String(s??'').trim().slice(0,n);
const fail=(res,c,error)=>res.status(c).json({error});

export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 const id=req.query.id?Number(req.query.id):null;
 const b=req.body||{};
 try{
  if(req.method==='GET'){
   const macros=(await q('select id,name,body,active,created_at from macros where service_id=$1 order by id',[sv.id])).rows;
   return res.json({macros,can_edit:me.role==='owner'});
  }
  if(me.role!=='owner')return fail(res,403,'Réservé au propriétaire.');

  if(req.method==='POST'){
   const name=clip(b.name,80),body=clip(b.body,5000);
   if(!name||!body)return fail(res,400,'Le nom et le texte sont obligatoires.');
   const r=(await q('insert into macros(service_id,name,body,active) values($1,$2,$3,true) returning id',[sv.id,name,body])).rows[0];
   return res.json({ok:true,id:r.id});
  }

  if(!Number.isInteger(id)||id<=0)return fail(res,400,'Macro invalide.');
  const m=(await q('select * from macros where id=$1 and service_id=$2',[id,sv.id])).rows[0];
  if(!m)return fail(res,404,'Macro introuvable.');

  if(req.method==='PATCH'){
   const name=b.name!==undefined?clip(b.name,80):m.name;
   const body=b.body!==undefined?clip(b.body,5000):m.body;
   if(!name||!body)return fail(res,400,'Le nom et le texte sont obligatoires.');
   const active=b.active!==undefined?!!b.active:m.active;
   await q('update macros set name=$2,body=$3,active=$4 where id=$1',[id,name,body,active]);
   return res.json({ok:true});
  }

  if(req.method==='DELETE'){
   await tx(async c=>{
    await c.query('update tickets set macro_id=null where service_id=$1 and macro_id=$2',[sv.id,id]);
    await c.query('delete from macros where id=$1',[id]);
   });
   return res.json({ok:true});
  }

  return res.status(405).end();
 }catch(e){console.error(e);res.status(500).json({error:'Erreur serveur'})}
}
