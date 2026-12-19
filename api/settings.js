import {q,tx} from '../lib/db.js';
import {session} from '../lib/actor.js';
import {enc,dec} from '../lib/crypto.js';
import {sendPlain,teamAddress} from '../lib/mail.js';
import {testKey} from '../lib/ai.js';
import {storageEnabled} from '../lib/storage.js';
import {checkTheme,themeInfo,sniffImage,LOGO_MAX_BYTES} from '../lib/theme.js';

const LABEL_MAX=20;
const NOTIFY_KEYS=['urgent','sensitive','late','absent','created'];
const ACCESS=['Désactivée','Proposer à l’agent','Automatique'];
const LB=['Lien direct','Lecture seule','Lecture et actions'];
const ANTHROPIC_KEY=/^sk-ant-[A-Za-z0-9_\-]{10,}$/;
const LOGO_B64=/^[A-Za-z0-9+/=]+$/;
const clip=(s,n)=>String(s??'').trim().slice(0,n);
const fail=(res,c,error)=>res.status(c).json({error});

// Usage du stockage pour cette équipe, et état de la capacité de la base de la plateforme.
// Le détail de la base n’est pas renvoyé : seul un niveau (ok, warn, full) est indiqué.
async function storageInfo(sv){
 const st=(await q(`select coalesce(sum(size) filter (where stored_in='db'),0)::bigint db_bytes,
   coalesce(sum(size) filter (where stored_in='r2'),0)::bigint r2_bytes,
   count(*)::int files
  from attachments where service_id=$1`,[sv.id])).rows[0];
 const total=Number((await q('select pg_database_size(current_database())::bigint n')).rows[0].n);
 const ratio=total/((+process.env.NEON_LIMIT_MB||512)*1048576);
 return {
  files:st.files,
  db_bytes:Number(st.db_bytes),
  r2_bytes:Number(st.r2_bytes),
  r2_enabled:storageEnabled(),
  platform_status:ratio>=0.95?'full':ratio>=0.8?'warn':'ok'
 };
}

export default async function h(req,res){
 // Session vérifiée en base : un ancien propriétaire ne garde pas ces droits après un transfert.
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 if(me.role!=='owner')return fail(res,403,'Réservé au propriétaire.');
 const b=req.body||{};

 try{
  if(req.method==='GET'){
   const n=(await q('select count(*)::int n from tickets where service_id=$1',[sv.id])).rows[0].n;
   const s24=(await q("select count(*)::int n from messages mm join tickets t on t.id=mm.ticket_id where t.service_id=$1 and mm.direction='out' and mm.created_at>now()-interval '24 hours'",[sv.id])).rows[0].n;
   const sm=(await q('select from_email,subject,body_text,created_at from setup_messages where service_id=$1 order by created_at desc limit 5',[sv.id])).rows;
   const logo=(await q('select 1 from team_logos where service_id=$1',[sv.id])).rowCount;
   return res.json({
    name:sv.name,address:teamAddress(sv),support_email:sv.support_email,
    reachable:!!sv.first_inbound_at,tickets:n,custom_smtp:!!sv.smtp_enc,
    daily_limit:sv.daily_limit,sent_24h:s24,setup_messages:sm,
    labels:sv.labels,alert_hours:sv.alert_hours,reassign_hours:sv.reassign_hours,
    notify:sv.notify,access_mode:sv.access_mode,lb_mode:sv.lb_mode,
    ai_configured:!!sv.ai_key_enc,ai_model:process.env.ANTHROPIC_MODEL||'claude-haiku-5-5',
    lb_configured:!!sv.lb_enc,
    csat_enabled:sv.csat_enabled,retention_months:sv.retention_months,
    storage:await storageInfo(sv),
    theme:themeInfo(sv),has_logo:!!logo,
    options:{access:ACCESS,lb:LB,alert:[2,4,8],reassign:[0,4,8,24]}
   });
  }

  if(req.method!=='POST')return res.status(405).end();
  const act=String(req.query.action||'');

  if(act==='test-send'){
   const email=(await q('select email from users where id=$1',[me.id])).rows[0].email;
   await sendPlain(sv,email,'Test d’envoi SAV','Si vous lisez ce message, l’envoi des réponses fonctionne.');
   return res.json({ok:'Message de test envoyé à '+email+'.'});
  }

  // Clé Anthropic de l’espace : chiffrée, jamais renvoyée. Vide = suppression.
  if(act==='ai-key'){
   const k=clip(b.key,200);
   if(!k){
    await q('update services set ai_key_enc=null where id=$1',[sv.id]);
    return res.json({ok:true,configured:false});
   }
   if(!ANTHROPIC_KEY.test(k))return fail(res,400,'Clé invalide : elle doit commencer par sk-ant-.');
   await q('update services set ai_key_enc=$2 where id=$1',[sv.id,enc({key:k})]);
   return res.json({ok:true,configured:true});
  }
  if(act==='ai-test'){
   const k=dec(sv.ai_key_enc)?.key;
   if(!k)return fail(res,400,'Aucune clé enregistrée.');
   try{
    await testKey(k);
    return res.json({ok:'Clé valide : la connexion à Claude fonctionne.'});
   }catch{
    return fail(res,400,'La clé n’a pas été acceptée par Anthropic.');
   }
  }

  // Clé LearnyBox de l’espace (clé API + clé secrète des webhooks). Le connecteur sera livré ultérieurement.
  if(act==='lb-key'){
   const key=clip(b.key,200),secret=clip(b.secret,200);
   if(!key){
    await q('update services set lb_enc=null where id=$1',[sv.id]);
    return res.json({ok:true,configured:false});
   }
   await q('update services set lb_enc=$2 where id=$1',[sv.id,enc({key,secret})]);
   return res.json({ok:true,configured:true});
  }
  if(act==='lb-mode'){
   if(!LB.includes(b.mode))return fail(res,400,'Niveau non autorisé.');
   await q('update services set lb_mode=$2 where id=$1',[sv.id,b.mode]);
   return res.json({ok:true});
  }

  if(act==='labels-add'){
   const l=clip(b.label,LABEL_MAX);
   if(!l)return fail(res,400,'Étiquette vide.');
   await q('update services set labels=array_append(labels,$2) where id=$1 and not ($2 = any(labels))',[sv.id,l]);
   return res.json({ok:true});
  }
  if(act==='labels-remove'){
   const l=clip(b.label,LABEL_MAX);
   await tx(async c=>{
    await c.query('update services set labels=array_remove(labels,$2) where id=$1',[sv.id,l]);
    await c.query('update tickets set labels=array_remove(labels,$2) where service_id=$1',[sv.id,l]);
   });
   return res.json({ok:true});
  }

  if(act==='alerts'){
   const alert=Number(b.alert_hours),reassign=Number(b.reassign_hours);
   if(![2,4,8].includes(alert)||![0,4,8,24].includes(reassign))return fail(res,400,'Valeur non autorisée.');
   await q('update services set alert_hours=$2,reassign_hours=$3 where id=$1',[sv.id,alert,reassign]);
   return res.json({ok:true});
  }
  if(act==='notify'){
   const n={};
   for(const k of NOTIFY_KEYS)n[k]=!!(b.notify||{})[k];
   n.channel='E-mail';
   await q('update services set notify=$2 where id=$1',[sv.id,JSON.stringify(n)]);
   return res.json({ok:true});
  }
  if(act==='access'){
   if(!ACCESS.includes(b.mode))return fail(res,400,'Mode non autorisé.');
   await q('update services set access_mode=$2 where id=$1',[sv.id,b.mode]);
   return res.json({ok:true});
  }

  // Apparence : quatre couleurs, contrôlées ensemble (tout ou rien). Le contraste texte/fond doit atteindre 4,5:1.
  if(act==='theme'){
   const r=checkTheme(b);
   if(!r.ok)return fail(res,400,r.error);
   await q('update services set theme_primary=$2,theme_secondary=$3,theme_bg=$4,theme_text=$5 where id=$1',
    [sv.id,r.value.primary,r.value.secondary,r.value.bg,r.value.text]);
   return res.json({ok:true});
  }
  // Retour à l’apparence par défaut de l’application. Le logo n’est pas touché.
  if(act==='theme-reset'){
   await q('update services set theme_primary=null,theme_secondary=null,theme_bg=null,theme_text=null where id=$1',[sv.id]);
   return res.json({ok:true});
  }
  // Logo : la signature binaire décide du format, jamais le nom du fichier. Le SVG n’est jamais accepté.
  if(act==='logo'){
   const data=String(b.data||'').replace(/^data:[^,]*,/,'').replace(/\s/g,'');
   if(!data||!LOGO_B64.test(data))return fail(res,400,'Image invalide.');
   const buf=Buffer.from(data,'base64');
   if(!buf.length||buf.length>LOGO_MAX_BYTES)return fail(res,400,'Logo trop volumineux : 120 Ko maximum après réduction.');
   const mime=sniffImage(buf);
   if(!mime)return fail(res,400,'Format non accepté : PNG, JPEG ou WebP uniquement.');
   await q(`insert into team_logos(service_id,mime,data) values($1,$2,$3)
    on conflict(service_id) do update set mime=excluded.mime,data=excluded.data,updated_at=now()`,
   [sv.id,mime,buf.toString('base64')]);
   return res.json({ok:true});
  }
  if(act==='logo-remove'){
   await q('delete from team_logos where service_id=$1',[sv.id]);
   return res.json({ok:true});
  }

  // Adresse de support, nom du service, SMTP personnel.
  if(act===''){
   const own=b.smtp&&b.smtp.host
    ?enc({host:b.smtp.host,port:b.smtp.port||undefined,user:b.smtp.user,pass:b.smtp.pass||(dec(sv.smtp_enc)||{}).pass})
    :(b.clearSmtp?null:sv.smtp_enc);
   await q('update services set name=coalesce($2,name),support_email=coalesce($3,support_email),smtp_enc=$4 where id=$1',
    [sv.id,b.name?clip(b.name,120):null,b.support_email!==undefined?String(b.support_email).trim().toLowerCase():null,own]);
   return res.json({ok:true});
  }

  return fail(res,400,'Action inconnue.');
 }catch(e){
  console.error(e);
  res.status(400).json({error:e.message||'Erreur'});
 }
}
