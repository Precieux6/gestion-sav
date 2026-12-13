import nodemailer from 'nodemailer';
import {dec} from './crypto.js';
const DOM=()=>String(process.env.INBOUND_DOMAIN||'').toLowerCase();
const clean=s=>String(s).replace(/["<>\r\n]/g,'');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const teamAddress=svc=>`${svc.slug}@${DOM()}`;
function platformTransport(){
 const {PLATFORM_SMTP_HOST:h,PLATFORM_SMTP_PORT:p,PLATFORM_SMTP_USER:u,PLATFORM_SMTP_PASS:w}=process.env;
 if(!h)throw new Error('L’envoi de la plateforme n’est pas configuré.');
 return nodemailer.createTransport({host:h,port:+p||587,secure:+p===465,auth:{user:u,pass:w}});
}
// Par défaut : envoi par la plateforme, au nom de l'équipe, depuis equipe@domaine (réponses des clients : retour dans la plateforme).
// Option avancée : si l'équipe a saisi son propre SMTP, envoi depuis son adresse de support.
function route(svc){
 const own=dec(svc.smtp_enc);
 if(own&&svc.support_email)return {tr:nodemailer.createTransport({host:own.host,port:+own.port||587,secure:+own.port===465,auth:{user:own.user,pass:own.pass}}),from:`"${clean(svc.name)}" <${svc.support_email}>`,replyTo:undefined};
 return {tr:platformTransport(),from:`"${clean(svc.name)}" <${teamAddress(svc)}>`,replyTo:teamAddress(svc)};
}
export const sendSystem=(to,subject,text)=>platformTransport().sendMail({from:`"${clean(process.env.PLATFORM_NAME||'Plateforme SAV')}" <no-reply@${DOM()}>`,to,subject,text,headers:{'Auto-Submitted':'auto-generated'}});
export const sendPlain=(svc,to,subject,text)=>{const r=route(svc);return r.tr.sendMail({from:r.from,replyTo:r.replyTo,to,subject,text})};

// Réponse dans le même fil : objet avec [#numéro], In-Reply-To et References conservés.
// opts : html (version mise en forme), attachments ([{filename,content,contentType}]), auto.
export async function sendReply(svc,t,lastIn,text,agent,opts={}){
 const {html,attachments,auto=false}=opts;
 const r=route(svc),subject=`Re: [#${t.number}] ${t.subject.replace(/\[#\d+\]\s*/g,'')}`;
 const refs=[lastIn?.refs,lastIn?.message_id].filter(Boolean).join(' ').trim();
 const headers=auto?{'Auto-Submitted':'auto-generated','X-Auto-Response-Suppress':'All'}:{};
 const sig=`${agent} · ${svc.name}`;
 const mail={from:r.from,replyTo:r.replyTo,to:t.customer_email,subject,text:`${text}\n\n${sig}`,
  inReplyTo:lastIn?.message_id||undefined,references:refs||undefined,headers};
 if(html)mail.html=`<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${html}<p style="margin-top:16px;color:#555">${esc(sig)}</p></div>`;
 if(attachments&&attachments.length)mail.attachments=attachments;
 const i=await r.tr.sendMail(mail);
 return {messageId:i.messageId,subject};
}
