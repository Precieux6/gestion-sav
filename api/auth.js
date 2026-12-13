import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import {q,tx} from '../lib/db.js';
import {sign,setCookie,user,need} from '../lib/auth.js';
import {sha,same} from '../lib/crypto.js';
import {sendSystem} from '../lib/mail.js';
import {cleanSlug,slugError} from '../lib/slug.js';
import {seedMacros} from './macros.js';

const bad=(res,c,m)=>res.status(c).json({error:m});
const APP=()=>process.env.APP_URL;
const link=(k,t)=>`${APP()}/#${k}=${t}`;
const okPw=p=>String(p||'').length>=10;
const clip=(s,n)=>String(s??'').trim().slice(0,n);

// Compte vérifié en base (et non dans le jeton, qui reste valable 7 jours même après un retrait de l’équipe).
async function activeUser(req,res){
 const j=need(req,res);if(!j)return null;
 const u=(await q('select id,service_id,role,pass_hash from users where id=$1 and verified=true and removed_at is null',[j.id])).rows[0];
 if(!u){bad(res,401,'Compte retiré ou introuvable.');return null}
 return u;
}

// Vérifie le rôle propriétaire en base (et non dans le jeton, qui reste valable 7 jours après un transfert).
async function ownerFromDb(req,res){
 const u=await activeUser(req,res);if(!u)return null;
 if(u.role!=='owner'){bad(res,403,'Réservé au propriétaire.');return null}
 return u;
}

async function newToken(uid,kind,hours){
 const t=crypto.randomBytes(24).toString('hex');
 await q("insert into email_tokens(token_hash,user_id,kind,expires_at) values($1,$2,$3,now()+($4||' hours')::interval)",[sha(t),uid,kind,String(hours)]);
 return t;
}
const sendConfirm=(email,name,t)=>sendSystem(email,'Confirmez votre adresse e-mail',
 `Bonjour ${name},\n\nPour activer l’espace de votre équipe, confirmez votre adresse e-mail (lien valable 48 h) :\n${link('confirm',t)}\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez ce message.\n`);

export default async function h(req,res){
 const a=req.query.action,b=req.body||{},post=req.method==='POST';
 try{
  if(a==='config')return res.json({open:process.env.SIGNUP_MODE==='open',domain:process.env.INBOUND_DOMAIN,platform:process.env.PLATFORM_NAME||'Plateforme SAV'});

  if(a==='slugcheck'){
   const s=cleanSlug(req.query.slug),e=slugError(s);
   if(e)return res.json({ok:false,error:e});
   return res.json((await q('select 1 from services where slug=$1',[s])).rowCount?{ok:false,error:'Cette adresse est déjà prise.'}:{ok:true});
  }

  if(post&&a==='register'){
   if(process.env.SIGNUP_MODE==='open'){
    const ip=String(req.headers['x-forwarded-for']||'').split(',')[0].trim()||'?';
    const r=(await q("select count(*)::int n,count(*) filter (where ip=$1)::int m from signup_log where at>now()-interval '24 hours'",[ip])).rows[0];
    if(r.m>=3||r.n>=(+process.env.MAX_SIGNUPS_PER_DAY||10))return bad(res,429,'Trop de créations d’espace aujourd’hui. Réessayez demain ou contactez l’éditeur.');
    await q('insert into signup_log(ip) values($1)',[ip]);
   }else{
    const codes=String(process.env.PARTNER_CODES||'').split(',').map(x=>x.trim()).filter(Boolean);
    if(!codes.some(c=>same(c,String(b.code||'').trim())))return bad(res,403,'Code d’accès invalide.');
   }
   const slug=cleanSlug(b.slug),se=slugError(slug);if(se)return bad(res,400,se);
   const email=String(b.email||'').trim().toLowerCase();
   if(!b.teamName||!b.name||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||!okPw(b.password))
    return bad(res,400,'Champs manquants, e-mail invalide ou mot de passe trop court (10 caractères minimum).');
   const hash=await bcrypt.hash(b.password,12);
   let u,sid;
   try{
    await tx(async c=>{
     sid=(await c.query('insert into services(name,slug,support_email) values($1,$2,$3) returning id',
      [clip(b.teamName,120),slug,String(b.supportEmail||'').trim().toLowerCase()])).rows[0].id;
     u=(await c.query("insert into users(service_id,email,name,surname,role,pass_hash) values($1,$2,$3,$4,'owner',$5) returning *",
      [sid,email,clip(b.name,80),clip(b.surname,80),hash])).rows[0];
     await seedMacros(sid,(s,p)=>c.query(s,p));
    });
   }catch(e){
    if(e.code==='23505')return bad(res,409,'Cette adresse d’équipe ou cet e-mail est déjà utilisé.');
    throw e;
   }
   try{await sendConfirm(email,b.name,await newToken(u.id,'verify',48))}
   catch(e){console.error(e);await q('delete from services where id=$1',[sid]);return bad(res,502,'Impossible d’envoyer l’e-mail de confirmation. Réessayez plus tard.')}
   return res.json({ok:true});
  }

  if(post&&a==='confirm'){
   const t=(await q("select * from email_tokens where token_hash=$1 and kind='verify' and expires_at>now()",[sha(b.token||'')])).rows[0];
   if(!t)return bad(res,400,'Lien invalide ou expiré.');
   const u=(await q('update users set verified=true where id=$1 returning *',[t.user_id])).rows[0];
   await q("update services set status='active' where id=$1 and status='pending'",[u.service_id]);
   await q("delete from email_tokens where user_id=$1 and kind='verify'",[u.id]);
   setCookie(res,sign(u));
   return res.json({ok:true});
  }

  if(post&&a==='resend'){
   const u=(await q('select * from users where email=$1 and verified=false',[String(b.email||'').trim().toLowerCase()])).rows[0];
   if(u)try{await sendConfirm(u.email,u.name,await newToken(u.id,'verify',48))}catch(e){console.error(e)}
   return res.json({ok:true});
  }

  if(post&&a==='forgot'){
   const u=(await q('select * from users where email=$1 and verified=true and removed_at is null',[String(b.email||'').trim().toLowerCase()])).rows[0];
   if(u)try{
    await sendSystem(u.email,'Réinitialisation du mot de passe',
     `Bonjour ${u.name},\n\nChoisissez un nouveau mot de passe (lien valable 1 h) :\n${link('reset',await newToken(u.id,'reset',1))}\n`);
   }catch(e){console.error(e)}
   return res.json({ok:true});
  }

  if(post&&a==='reset'){
   if(!okPw(b.password))return bad(res,400,'Mot de passe trop court (10 caractères minimum).');
   const t=(await q("select * from email_tokens where token_hash=$1 and kind='reset' and expires_at>now()",[sha(b.token||'')])).rows[0];
   if(!t)return bad(res,400,'Lien invalide ou expiré.');
   await q('update users set pass_hash=$2 where id=$1',[t.user_id,await bcrypt.hash(b.password,12)]);
   await q('delete from email_tokens where user_id=$1',[t.user_id]);
   return res.json({ok:true});
  }

  if(post&&a==='login'){
   const email=String(b.email||'').trim().toLowerCase();
   if((await q("select count(*)::int n from login_fail where email=$1 and at>now()-interval '15 minutes'",[email])).rows[0].n>=8)
    return bad(res,429,'Trop de tentatives. Réessayez dans 15 minutes.');
   const u=(await q('select * from users where email=$1',[email])).rows[0];
   if(!u||!(await bcrypt.compare(String(b.password||''),u.pass_hash))){
    await q('insert into login_fail(email) values($1)',[email]);
    return bad(res,401,'Identifiants incorrects.');
   }
   if(u.removed_at)return bad(res,403,'Ce compte n’appartient plus à l’équipe.');
   if(!u.verified)return bad(res,403,'Confirmez d’abord votre adresse e-mail (lien reçu par e-mail).');
   const s=(await q('select status from services where id=$1',[u.service_id])).rows[0];
   if(!s||s.status!=='active')return bad(res,403,'Cet espace est suspendu. Contactez l’administrateur de la plateforme.');
   setCookie(res,sign(u));
   return res.json({ok:true});
  }

  // Session courante : rôle, nom, absence et date de suppression lus en base.
  if(a==='me'){
   const j=user(req);if(!j)return bad(res,401,'Non connecté');
   const u=(await q('select id,name,surname,role,absent,absent_msg,delete_at from users where id=$1 and verified=true and removed_at is null',[j.id])).rows[0];
   if(!u)return bad(res,401,'Non connecté');
   return res.json({id:u.id,sid:j.sid,role:u.role,name:u.name,surname:u.surname,email:j.email,
    absent:u.absent,absent_msg:u.absent_msg,delete_at:u.delete_at});
  }

  if(a==='logout'){
   res.setHeader('Set-Cookie','sav=; Max-Age=0; Path=/');
   return res.json({ok:true});
  }

  if(post&&a==='invite'){
   const me=await ownerFromDb(req,res);if(!me)return;
   const email=String(b.email||'').trim().toLowerCase();
   if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return bad(res,400,'Adresse e-mail invalide.');
   const t=crypto.randomBytes(24).toString('hex');
   const sv=(await q('select name from services where id=$1',[me.service_id])).rows[0];
   await q("insert into invites(token_hash,service_id,email,name,expires_at) values($1,$2,$3,$4,now()+interval '7 days')",[sha(t),me.service_id,email,clip(b.name,80)]);
   const l=link('invite',t);
   let mailed=false;
   try{
    await sendSystem(email,`Invitation à rejoindre ${sv.name}`,
     `Bonjour,\n\nVous êtes invité(e) à rejoindre l’équipe SAV « ${sv.name} ».\nCréez votre mot de passe ici (lien valable 7 jours) :\n${l}\n`);
    mailed=true;
   }catch(e){console.error(e)}
   return res.json({ok:true,mailed,link:mailed?undefined:l});
  }

  if(post&&a==='accept'){
   if(!okPw(b.password))return bad(res,400,'Mot de passe trop court (10 caractères minimum).');
   const i=(await q('select * from invites where token_hash=$1 and expires_at>now()',[sha(b.token||'')])).rows[0];
   if(!i)return bad(res,400,'Invitation invalide ou expirée.');
   let u;
   try{
    u=(await q("insert into users(service_id,email,name,role,pass_hash,verified) values($1,$2,$3,'agent',$4,true) returning *",
     [i.service_id,i.email,i.name||i.email.split('@')[0],await bcrypt.hash(b.password,12)])).rows[0];
   }catch(e){
    if(e.code==='23505')return bad(res,409,'Cet e-mail a déjà un compte.');
    throw e;
   }
   await q('delete from invites where token_hash=$1',[i.token_hash]);
   setCookie(res,sign(u));
   return res.json({ok:true});
  }

  // Profil : nom, prénom, photo (image en data URL, 300 Ko maximum).
  if(post&&a==='profile'){
   const me=await activeUser(req,res);if(!me)return;
   const name=clip(b.name,80),surname=clip(b.surname,80);
   if(!name)return bad(res,400,'Le nom est obligatoire.');
   const hasPhoto=typeof b.photo==='string'&&b.photo.length<=300000;
   if(hasPhoto)await q('update users set name=$2,surname=$3,photo=$4 where id=$1',[me.id,name,surname,b.photo]);
   else await q('update users set name=$2,surname=$3 where id=$1',[me.id,name,surname]);
   return res.json({ok:true});
  }

  if(post&&a==='password'){
   const me=await activeUser(req,res);if(!me)return;
   if(!(await bcrypt.compare(String(b.current||''),me.pass_hash)))return bad(res,400,'Le mot de passe actuel est incorrect.');
   if(!okPw(b.password))return bad(res,400,'Le nouveau mot de passe doit comporter au moins 10 caractères.');
   if(b.password!==b.confirm)return bad(res,400,'Les confirmations ne correspondent pas au nouveau mot de passe.');
   await q('update users set pass_hash=$2 where id=$1',[me.id,await bcrypt.hash(b.password,12)]);
   return res.json({ok:true});
  }

  // Suppression du compte, différée de 15 jours. Le mot de passe est exigé (le code recopié ne protège que d’un clic accidentel).
  // Le dernier propriétaire doit transférer son rôle, ou confirmer la dissolution de l’équipe (dissolve: true).
  if(post&&a==='delete-account'){
   const me=await activeUser(req,res);if(!me)return;
   if(clip(b.code,20).toUpperCase()!==clip(b.expected,20).toUpperCase())return bad(res,400,'Le code ne correspond pas.');
   if(!(await bcrypt.compare(String(b.password||''),me.pass_hash)))return bad(res,400,'Mot de passe incorrect.');
   if(me.role==='owner'){
    const others=(await q("select 1 from users where service_id=$1 and role='owner' and id<>$2 and removed_at is null and verified=true",[me.service_id,me.id])).rowCount;
    if(!others&&b.dissolve!==true)
     return res.status(409).json({code:'sole_owner',error:'Vous êtes le seul propriétaire. Transférez d’abord ce rôle à un membre, ou confirmez la dissolution de l’équipe.'});
   }
   const at=(await q("select now()+interval '15 days' d")).rows[0].d;
   await q('update users set delete_at=$2 where id=$1',[me.id,at]);
   return res.json({ok:true,delete_at:at});
  }

  if(post&&a==='cancel-delete'){
   const me=await activeUser(req,res);if(!me)return;
   await q('update users set delete_at=null where id=$1',[me.id]);
   return res.json({ok:true});
  }

  return bad(res,404,'Action inconnue');
 }catch(e){
  console.error(e);
  bad(res,500,'Erreur serveur');
 }
}
