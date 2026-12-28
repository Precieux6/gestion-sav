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

// Par défaut : envoi par la plateforme, au nom de l’équipe, depuis l’adresse de l’équipe (réponses reçues dans la plateforme).
// Option avancée : SMTP personnel de l’équipe, depuis son adresse de support.
function route(svc){
 const own=dec(svc.smtp_enc);
 if(own&&svc.support_email)return {
  tr:nodemailer.createTransport({host:own.host,port:+own.port||587,secure:+own.port===465,auth:{user:own.user,pass:own.pass}}),
  from:`"${clean(svc.name)}" <${svc.support_email}>`,replyTo:undefined};
 return {tr:platformTransport(),from:`"${clean(svc.name)}" <${teamAddress(svc)}>`,replyTo:teamAddress(svc)};
}

export const sendSystem=(to,subject,text)=>platformTransport().sendMail({
 from:`"${clean(process.env.PLATFORM_NAME||'Plateforme SAV')}" <no-reply@${DOM()}>`,to,subject,text,headers:{'Auto-Submitted':'auto-generated'}});

export const sendPlain=(svc,to,subject,text)=>{
 const r=route(svc);
 return r.tr.sendMail({from:r.from,replyTo:r.replyTo,to,subject,text});
};

// Pixel de lecture : image 1×1 placée en fin de corps HTML, pointant vers /api/r/<jeton>.
// Renvoie la partie HTML avec le pixel, ou la partie HTML inchangée si APP_URL n’est pas défini.
function withPixel(html,token){
 const base=String(process.env.APP_URL||'').replace(/\/+$/,'');
 if(!base||!token)return html;
 return `${html}<img src="${esc(`${base}/api/r/${token}`)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">`;
}

// Réponse dans le même fil : objet avec [#numéro], In-Reply-To et References conservés.
// opts.html : version HTML déjà nettoyée ; opts.attachments : pièces jointes ; opts.auto : réponse automatique (rarement utile).
// opts.signature : signature personnelle du membre (texte brut). Si absente, la signature par défaut (agent · service) est utilisée.
// opts.track : { token, hash } créé par lib/outbox.js. Le jeton en clair n’entre que dans le pixel et l’en-tête de suivi ;
// le hachage n’est jamais utilisé ici (il est enregistré par outbox.js).
export async function sendReply(svc,t,lastIn,text,agent,opts={}){
 const r=route(svc);
 const subject=`Re: [#${t.number}] ${t.subject.replace(/\[#\d+\]\s*/g,'')}`;
 const refs=[lastIn?.refs,lastIn?.message_id].filter(Boolean).join(' ').trim();
 const custom=String(opts.signature||'').trim();
 const sigText=custom||`${agent} · ${svc.name}`;
 const sigHtml=`<p style="margin-top:12px;color:#7A6252;font-size:12px">${esc(sigText).replace(/\n/g,'<br>')}</p>`;
 const baseHtml=opts.html?`${opts.html}${sigHtml}`:undefined;
 const token=opts.track?.token||null;
 const html=baseHtml?withPixel(baseHtml,token):undefined;
 const headers=opts.auto?{'Auto-Submitted':'auto-generated','X-Auto-Response-Suppress':'All'}:{};
 // Suivi côté Brevo : le jeton identifie le message dans les webhooks « delivered » et « bounced » (api/team.js?module=brevo).
 // Sans jeton, aucun en-tête de suivi n’est ajouté.
 if(token)headers['X-Mailin-tag']='sav-track';
 const i=await r.tr.sendMail({
  from:r.from,replyTo:r.replyTo,to:t.customer_email,subject,
  text:`${text}\n\n${sigText}`,html,
  attachments:(opts.attachments||[]).map(a=>({filename:a.filename,content:a.content,contentType:a.contentType})),
  inReplyTo:lastIn?.message_id||undefined,
  references:refs||undefined,
  headers,
  // Brevo relit ce champ dans ses webhooks : il porte le même jeton que le pixel.
  ...(token?{'message-id-token':token}:{})
 });
 return {messageId:i.messageId,subject};
}
