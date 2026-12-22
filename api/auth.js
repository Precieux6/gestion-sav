import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import {q,tx} from '../lib/db.js';
import {sign,setCookie,user,need} from '../lib/auth.js';
import {sha,same} from '../lib/crypto.js';
import {sendSystem} from '../lib/mail.js';
import {cleanSlug,slugError} from '../lib/slug.js';
import {seedMacros} from './macros.js';
import {submitSurvey,RATING_MIN,RATING_MAX,COMMENT_MAX} from '../lib/survey.js';
import {clientIp} from '../lib/client-ip.js';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad=(res,c,m)=>res.status(c).json({error:m});
const APP=()=>process.env.APP_URL;
const link=(k,t)=>`${APP()}/#${k}=${t}`;
const okPw=p=>String(p||'').length>=10;
const clip=(s,n)=>String(s??'').trim().slice(0,n);
const emailOf=s=>String(s||'').trim().toLowerCase();

// Limites de connexion : par adresse e-mail (8 échecs) et par adresse IP (40 échecs), sur 15 minutes.
const LOGIN_MAX_EMAIL=8;
const LOGIN_MAX_IP=40;
const LOGIN_WINDOW="interval '15 minutes'";

// Compte vérifié en base (et non dans le jeton, qui reste valable 7 jours même après un retrait de l’équipe).
async function activeUser(req,res){
 const j=need(req,res);if(!j)return null;
 const u=(await q('select id,email,service_id,role,pass_hash from users where id=$1 and verified=true and removed_at is null',[j.id])).rows[0];
 if(!u){bad(res,401,'Compte retiré ou introuvable.');return null}
 return u;
}

// Vérifie le rôle propriétaire en base (et non dans le jeton, qui reste valable 7 jours après un transfert).
async function ownerFromDb(req,res){
 const u=await activeUser(req,res);if(!u)return null;
 if(u.role!=='owner'){bad(res,403,'Réservé au propriétaire.');return null}
 return u;
}

// Identifiants communs à toutes les équipes d’une même adresse.
// Si l’adresse a déjà un compte, son mot de passe est exigé et réutilisé ; sinon un nouveau mot de passe est créé.
async function credentials(email,given){
 const ref=(await q('select pass_hash from users where email=$1 order by created_at limit 1',[email])).rows[0];
 if(ref){
  if(!(await bcrypt.compare(String(given||''),ref.pass_hash)))
   return {error:'Cette adresse a déjà un espace : saisissez le mot de passe de votre compte existant.'};
  return {hash:ref.pass_hash};
 }
 if(!okPw(given))return {error:'Mot de passe trop court (10 caractères minimum).'};
 return {hash:await bcrypt.hash(String(given),12)};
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
    // Adresse IP fiable (voir lib/client-ip.js) : un en-tête envoyé par le client ne peut plus contourner la limite.
    const ip=clientIp(req);
    const r=(await q("select count(*)::int n,count(*) filter (where ip=$1)::int m from signup_log where at>now()-interval '24 hours'",[ip])).rows[0];
    if(r.m>=3||r.n>=(+process.env.MAX_SIGNUPS_PER_DAY||10))return bad(res,429,'Trop de créations d’espace aujourd’hui. Réessayez demain ou contactez l’éditeur.');
    await q('insert into signup_log(ip) values($1)',[ip]);
   }else{
    const codes=String(process.env.PARTNER_CODES||'').split(',').map(x=>x.trim()).filter(Boolean);
    if(!codes.some(c=>same(c,String(b.code||'').trim())))return bad(res,403,'Code d’accès invalide.');
   }
   const slug=cleanSlug(b.slug),se=slugError(slug);if(se)return bad(res,400,se);
   const email=emailOf(b.email);
   if(!b.teamName||!b.name||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    return bad(res,400,'Champs manquants ou e-mail invalide.');
   const cred=await credentials(email,b.password);if(cred.error)return bad(res,400,cred.error);
   let u,sid;
   try{
    await tx(async c=>{
     sid=(await c.query('insert into services(name,slug,support_email) values($1,$2,$3) returning id',
      [clip(b.teamName,120),slug,emailOf(b.supportEmail)])).rows[0].id;
     u=(await c.query("insert into users(service_id,email,name,surname,role,pass_hash) values($1,$2,$3,$4,'owner',$5) returning *",
      [sid,email,clip(b.name,80),clip(b.surname,80),cred.hash])).rows[0];
     await seedMacros(sid,(s,p)=>c.query(s,p));
    });
   }catch(e){
    if(e.code==='23505')return bad(res,409,'Cette adresse d’équipe ou cet e-mail est déjà utilisé dans cet espace.');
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
   const u=(await q('select * from users where email=$1 and verified=false order by created_at limit 1',[emailOf(b.email)])).rows[0];
   if(u)try{await sendConfirm(u.email,u.name,await newToken(u.id,'verify',48))}catch(e){console.error(e)}
   return res.json({ok:true});
  }

  if(post&&a==='forgot'){
   const u=(await q('select * from users where email=$1 and verified=true and removed_at is null order by created_at limit 1',[emailOf(b.email)])).rows[0];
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
   const u=(await q('select email from users where id=$1',[t.user_id])).rows[0];
   const hash=await bcrypt.hash(String(b.password),12);
   // Le mot de passe est commun à tous les espaces de l’adresse.
   if(u)await q('update users set pass_hash=$2 where email=$1',[u.email,hash]);
   await q('delete from email_tokens where user_id=$1',[t.user_id]);
   return res.json({ok:true});
  }

  if(post&&a==='login'){
   const email=emailOf(b.email),ip=clientIp(req);
   if((await q(`select count(*)::int n from login_fail where email=$1 and at>now()-${LOGIN_WINDOW}`,[email])).rows[0].n>=LOGIN_MAX_EMAIL)
    return bad(res,429,'Trop de tentatives. Réessayez dans 15 minutes.');
   if((await q(`select count(*)::int n from login_fail where ip=$1 and at>now()-${LOGIN_WINDOW}`,[ip])).rows[0].n>=LOGIN_MAX_IP)
    return bad(res,429,'Trop de tentatives depuis cette connexion. Réessayez dans 15 minutes.');
   const rows=(await q('select * from users where email=$1 order by created_at',[email])).rows;
   const ref=rows[0];
   if(!ref||!(await bcrypt.compare(String(b.password||''),ref.pass_hash))){
    await q('insert into login_fail(email,ip) values($1,$2)',[email,ip]);
    return bad(res,401,'Identifiants incorrects.');
   }
   const active=rows.filter(u=>u.verified&&!u.removed_at);
   if(!active.length){
    if(rows.some(u=>!u.verified))return bad(res,403,'Confirmez d’abord votre adresse e-mail (lien reçu par e-mail).');
    return bad(res,403,'Ce compte n’appartient plus à l’équipe.');
   }
   // Ouvre le premier espace actif de l’adresse ; le sélecteur permet ensuite de changer.
   let pick=null;
   for(const u of active){
    const s=(await q('select status from services where id=$1',[u.service_id])).rows[0];
    if(s&&s.status==='active'){pick=u;break}
   }
   if(!pick)return bad(res,403,'Cet espace est suspendu. Contactez l’administrateur de la plateforme.');
   setCookie(res,sign(pick));
   return res.json({ok:true});
  }

  // Session courante : rôle, nom, absence, photo et date de suppression lus en base.
  if(a==='me'){
   const j=user(req);if(!j)return bad(res,401,'Non connecté');
   const u=(await q('select id,name,surname,role,absent,absent_msg,delete_at,photo from users where id=$1 and verified=true and removed_at is null',[j.id])).rows[0];
   if(!u)return bad(res,401,'Non connecté');
   return res.json({id:u.id,sid:j.sid,role:u.role,name:u.name,surname:u.surname,email:j.email,photo:u.photo||null,
    absent:u.absent,absent_msg:u.absent_msg,delete_at:u.delete_at});
  }

  // Espaces de travail de l’adresse connectée : un élément par rattachement actif.
  if(a==='workspaces'){
   const j=need(req,res);if(!j)return;
   const rows=(await q(`select u.id,u.service_id sid,u.role,s.name,
     (select trim(concat_ws(' ',o.name,o.surname)) from users o
      where o.service_id=s.id and o.role='owner' and o.verified and o.removed_at is null limit 1) owner
    from users u join services s on s.id=u.service_id
    where u.email=$1 and u.verified and u.removed_at is null and s.status='active'
    order by u.created_at`,[j.email])).rows;
   return res.json({current:j.sid,items:rows.map(r=>({id:r.id,sid:r.sid,name:r.name,role:r.role,owner:r.owner||''}))});
  }

  // Changement d’espace de travail : même adresse, autre rattachement.
  if(post&&a==='switch'){
   const j=need(req,res);if(!j)return;
   const sid=String(b.sid||'');
   if(!UUID.test(sid))return bad(res,400,'Espace introuvable.');
   const u=(await q(`select u.* from users u join services s on s.id=u.service_id
     where u.email=$1 and u.service_id=$2 and u.verified and u.removed_at is null and s.status='active' limit 1`,[j.email,sid])).rows[0];
   if(!u)return bad(res,404,'Espace introuvable.');
   setCookie(res,sign(u));
   return res.json({ok:true});
  }

  if(a==='logout'){
   res.setHeader('Set-Cookie','sav=; Max-Age=0; Path=/');
   return res.json({ok:true});
  }

  if(post&&a==='invite'){
   const me=await ownerFromDb(req,res);if(!me)return;
   const email=emailOf(b.email);
   if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return bad(res,400,'Adresse e-mail invalide.');
   const t=crypto.randomBytes(24).toString('hex');
   const sv=(await q('select name from services where id=$1',[me.service_id])).rows[0];
   await q("insert into invites(token_hash,service_id,email,name,expires_at) values($1,$2,$3,$4,now()+interval '7 days')",[sha(t),me.service_id,email,clip(b.name,80)]);
   const l=link('invite',t);
   let mailed=false;
   try{
    await sendSystem(email,`Invitation à rejoindre ${sv.name}`,
     `Bonjour,\n\nVous êtes invité(e) à rejoindre l’équipe SAV « ${sv.name} ».\nCréez votre accès ici (lien valable 7 jours). Si vous avez déjà un compte sur la plateforme, saisissez simplement votre mot de passe habituel :\n${l}\n`);
    mailed=true;
   }catch(e){console.error(e)}
   return res.json({ok:true,mailed,link:mailed?undefined:l});
  }

  if(post&&a==='accept'){
   const i=(await q('select * from invites where token_hash=$1 and expires_at>now()',[sha(b.token||'')])).rows[0];
   if(!i)return bad(res,400,'Invitation invalide ou expirée.');
   const cred=await credentials(i.email,b.password);if(cred.error)return bad(res,400,cred.error);
   const name=i.name||i.email.split('@')[0];

   // Un membre retiré de cette équipe garde sa ligne (contrainte service + e-mail) : on la réactive au lieu d’en créer une autre.
   const existing=(await q('select id,removed_at from users where service_id=$1 and email=$2',[i.service_id,i.email])).rows[0];
   if(existing&&!existing.removed_at)return bad(res,409,'Vous êtes déjà membre de cet espace.');

   let u;
   if(existing){
    u=(await q(
     `update users set removed_at=null,delete_at=null,role='agent',verified=true,absent=false,absent_msg='',
        absent_since=null,absent_alerted=false,name=$2,pass_hash=$3
      where id=$1 returning *`,
     [existing.id,name,cred.hash])).rows[0];
   }else{
    u=(await q("insert into users(service_id,email,name,role,pass_hash,verified) values($1,$2,$3,'agent',$4,true) returning *",
     [i.service_id,i.email,name,cred.hash])).rows[0];
   }
   await q('delete from invites where token_hash=$1',[i.token_hash]);
   setCookie(res,sign(u));
   return res.json({ok:true});
  }

  // Profil : nom, prénom, photo (image en data URL, 300 Ko maximum). Appliqué à tous les espaces de l’adresse.
  if(post&&a==='profile'){
   const me=await activeUser(req,res);if(!me)return;
   const name=clip(b.name,80),surname=clip(b.surname,80);
   if(!name)return bad(res,400,'Le nom est obligatoire.');
   const hasPhoto=typeof b.photo==='string'&&b.photo.length<=300000;
   if(hasPhoto)await q('update users set name=$2,surname=$3,photo=$4 where email=$1',[me.email,name,surname,b.photo]);
   else await q('update users set name=$2,surname=$3 where email=$1',[me.email,name,surname]);
   return res.json({ok:true});
  }

  // Mot de passe commun à tous les espaces de l’adresse.
  if(post&&a==='password'){
   const me=await activeUser(req,res);if(!me)return;
   if(!(await bcrypt.compare(String(b.current||''),me.pass_hash)))return bad(res,400,'Le mot de passe actuel est incorrect.');
   if(!okPw(b.password))return bad(res,400,'Le nouveau mot de passe doit comporter au moins 10 caractères.');
   if(b.password!==b.confirm)return bad(res,400,'Les confirmations ne correspondent pas au nouveau mot de passe.');
   await q('update users set pass_hash=$2 where email=$1',[me.email,await bcrypt.hash(String(b.password),12)]);
   return res.json({ok:true});
  }

  // Suppression différée de 15 jours, portée sur l’espace en cours. Le mot de passe est exigé.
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

  // Réponse à l’enquête de satisfaction : page publique, sans session. Le jeton est à usage unique et expire.
  // Le lien n’est consommé qu’ici (POST), jamais au chargement de la page.
  if(post&&a==='survey'){
   const token=String(b.token||'');
   if(!/^[0-9a-f]{48}$/.test(token))return bad(res,400,'Lien invalide.');
   const rating=Number(b.rating);
   if(!Number.isInteger(rating)||rating<RATING_MIN||rating>RATING_MAX)return bad(res,400,`Choisissez une note de ${RATING_MIN} à ${RATING_MAX}.`);
   const comment=String(b.comment??'').replace(/\r/g,'').trim().slice(0,COMMENT_MAX);
   const r=await submitSurvey(token,rating,comment);
   if(!r)return bad(res,400,'Ce lien n’est plus valable : il a expiré ou a déjà été utilisé.');
   // Journal sans contenu : seulement la note.
   await q("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Client',$3)",[r.service_id,r.ticket_id,`Enquête : note ${rating}/5`]);
   return res.json({ok:true});
  }

  return bad(res,404,'Action inconnue');
 }catch(e){
  console.error(e);
  bad(res,500,'Erreur serveur');
 }
}
