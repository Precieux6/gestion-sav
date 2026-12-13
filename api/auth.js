import bcrypt from 'bcryptjs';import crypto from 'node:crypto';
import {q,tx} from '../lib/db.js';import {sign,setCookie,user,need} from '../lib/auth.js';
import {sha,same} from '../lib/crypto.js';import {sendSystem} from '../lib/mail.js';import {cleanSlug,slugError} from '../lib/slug.js';
const bad=(res,c,m)=>res.status(c).json({error:m});
const link=(k,t)=>`${process.env.APP_URL}/console.html#${k}=${t}`;
async function newToken(uid,kind,hours){const t=crypto.randomBytes(24).toString('hex');await q("insert into email_tokens(token_hash,user_id,kind,expires_at) values($1,$2,$3,now()+($4||' hours')::interval)",[sha(t),uid,kind,String(hours)]);return t}
const sendConfirm=(email,name,t)=>sendSystem(email,'Confirmez votre adresse e-mail',`Bonjour ${name},\n\nPour activer l’espace de votre équipe, confirmez votre adresse e-mail (lien valable 48 h) :\n${link('confirm',t)}\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez ce message.\n`);
const okPw=p=>String(p||'').length>=10;
export default async function h(req,res){
 const a=req.query.action,b=req.body||{},post=req.method==='POST';
 try{
  if(a==='config')return res.json({open:process.env.SIGNUP_MODE==='open',domain:process.env.INBOUND_DOMAIN,platform:process.env.PLATFORM_NAME||'Plateforme SAV'});
  if(a==='slugcheck'){const s=cleanSlug(req.query.slug),e=slugError(s);if(e)return res.json({ok:false,error:e});return res.json((await q('select 1 from services where slug=$1',[s])).rowCount?{ok:false,error:'Cette adresse est déjà prise.'}:{ok:true})}
  if(post&&a==='register'){
   if(process.env.SIGNUP_MODE==='open'){ // inscription sans code, avec plafonds automatiques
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
   if(!b.teamName||!b.name||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||!okPw(b.password))return bad(res,400,'Champs manquants, e-mail invalide ou mot de passe trop court (10 caractères minimum).');
   const hash=await bcrypt.hash(b.password,12);let u,sid;
   try{await tx(async c=>{sid=(await c.query('insert into services(name,slug,support_email) values($1,$2,$3) returning id',[b.teamName,slug,String(b.supportEmail||'').trim().toLowerCase()])).rows[0].id;
    u=(await c.query("insert into users(service_id,email,name,role,pass_hash) values($1,$2,$3,'owner',$4) returning *",[sid,email,b.name,hash])).rows[0]})}
   catch(e){if(e.code==='23505')return bad(res,409,'Cette adresse d’équipe ou cet e-mail est déjà utilisé.');throw e}
   try{await sendConfirm(email,b.name,await newToken(u.id,'verify',48))}catch(e){console.error(e);await q('delete from services where id=$1',[sid]);return bad(res,502,'Impossible d’envoyer l’e-mail de confirmation. Réessayez plus tard.')}
   return res.json({ok:true});
  }
  if(post&&a==='confirm'){
   const t=(await q("select * from email_tokens where token_hash=$1 and kind='verify' and expires_at>now()",[sha(b.token||'')])).rows[0];
   if(!t)return bad(res,400,'Lien invalide ou expiré.');
   const u=(await q('update users set verified=true where id=$1 returning *',[t.user_id])).rows[0];
   await q("update services set status='active' where id=$1 and status='pending'",[u.service_id]);
   await q("delete from email_tokens where user_id=$1 and kind='verify'",[u.id]);
   setCookie(res,sign(u));return res.json({ok:true});
  }
  if(post&&a==='resend'){const u=(await q('select * from users where email=$1 and verified=false',[String(b.email||'').trim().toLowerCase()])).rows[0];if(u)try{await sendConfirm(u.email,u.name,await newToken(u.id,'verify',48))}catch(e){console.error(e)}return res.json({ok:true})}
  if(post&&a==='forgot'){const u=(await q('select * from users where email=$1 and verified=true',[String(b.email||'').trim().toLowerCase()])).rows[0];
   if(u)try{await sendSystem(u.email,'Réinitialisation du mot de passe',`Bonjour ${u.name},\n\nChoisissez un nouveau mot de passe (lien valable 1 h) :\n${link('reset',await newToken(u.id,'reset',1))}\n`)}catch(e){console.error(e)}
   return res.json({ok:true})}
  if(post&&a==='reset'){
   if(!okPw(b.password))return bad(res,400,'Mot de passe trop court (10 caractères minimum).');
   const t=(await q("select * from email_tokens where token_hash=$1 and kind='reset' and expires_at>now()",[sha(b.token||'')])).rows[0];if(!t)return bad(res,400,'Lien invalide ou expiré.');
   await q('update users set pass_hash=$2 where id=$1',[t.user_id,await bcrypt.hash(b.password,12)]);await q('delete from email_tokens where user_id=$1',[t.user_id]);return res.json({ok:true});
  }
  if(post&&a==='login'){
   const email=String(b.email||'').trim().toLowerCase();
   if((await q("select count(*)::int n from login_fail where email=$1 and at>now()-interval '15 minutes'",[email])).rows[0].n>=8)return bad(res,429,'Trop de tentatives. Réessayez dans 15 minutes.');
   const u=(await q('select * from users where email=$1',[email])).rows[0];
   if(!u||!(await bcrypt.compare(String(b.password||''),u.pass_hash))){await q('insert into login_fail(email) values($1)',[email]);return bad(res,401,'Identifiants incorrects.')}
   if(!u.verified)return bad(res,403,'Confirmez d’abord votre adresse e-mail (lien reçu par e-mail).');
   const s=(await q('select status from services where id=$1',[u.service_id])).rows[0];
   if(!s||s.status!=='active')return bad(res,403,'Cet espace est suspendu. Contactez l’administrateur de la plateforme.');
   setCookie(res,sign(u));return res.json({ok:true});
  }
  if(a==='me'){const u=user(req);return u?res.json(u):bad(res,401,'Non connecté')}
  if(a==='logout'){res.setHeader('Set-Cookie','sav=; Max-Age=0; Path=/');return res.json({ok:true})}
  if(post&&a==='invite'){ // propriétaire uniquement : pas de rôle intermédiaire
   const u=need(req,res,'owner');if(!u)return;
   const email=String(b.email||'').trim().toLowerCase();if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return bad(res,400,'Adresse e-mail invalide.');
   const t=crypto.randomBytes(24).toString('hex'),sv=(await q('select name from services where id=$1',[u.sid])).rows[0];
   await q("insert into invites(token_hash,service_id,email,name,expires_at) values($1,$2,$3,$4,now()+interval '7 days')",[sha(t),u.sid,email,b.name||'']);
   const l=link('invite',t);let mailed=false;
   try{await sendSystem(email,`Invitation à rejoindre ${sv.name}`,`Bonjour,\n\nVous êtes invité(e) à rejoindre l’équipe SAV « ${sv.name} ».\nCréez votre mot de passe ici (lien valable 7 jours) :\n${l}\n`);mailed=true}catch(e){console.error(e)}
   return res.json({ok:true,mailed,link:mailed?undefined:l});
  }
  if(post&&a==='accept'){
   if(!okPw(b.password))return bad(res,400,'Mot de passe trop court (10 caractères minimum).');
   const i=(await q('select * from invites where token_hash=$1 and expires_at>now()',[sha(b.token||'')])).rows[0];if(!i)return bad(res,400,'Invitation invalide ou expirée.');
   let u;try{u=(await q("insert into users(service_id,email,name,role,pass_hash,verified) values($1,$2,$3,'agent',$4,true) returning *",[i.service_id,i.email,i.name||i.email.split('@')[0],await bcrypt.hash(b.password,12)])).rows[0]}catch(e){if(e.code==='23505')return bad(res,409,'Cet e-mail a déjà un compte.');throw e}
   await q('delete from invites where token_hash=$1',[i.token_hash]);setCookie(res,sign(u));return res.json({ok:true});
  }
  bad(res,404,'Action inconnue');
 }catch(e){console.error(e);bad(res,500,'Erreur serveur')}
}
