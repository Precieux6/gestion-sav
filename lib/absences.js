import {q} from '../lib/db.js';
import {session,fullName} from '../lib/actor.js';
import {cleanHtml,htmlToText} from '../lib/rich.js';
import {sendSystem} from '../lib/mail.js';

// Requêtes jusqu’à 4 Mo. Un fichier fait 2 Mo au plus (encodé, il reste sous la limite).
export const config={api:{bodyParser:{sizeLimit:'4mb'}}};

const FILE_MAX=2*1024*1024, FILES_MAX=5, REQ_TOTAL_MAX=6*1024*1024;
const BLOCKED=/\.(exe|bat|cmd|scr|js|vbs|msi|com|ps1|sh|jar|dll|reg|lnk)$/i;
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const TIME=/^([01]\d|2[0-3]):[0-5]\d$/;
const clip=(s,n)=>String(s??'').trim().slice(0,n);
const fail=(res,c,error)=>res.status(c).json({error});
const TZ=()=>process.env.REPORT_TZ||'Africa/Porto-Novo';
const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:TZ()});
const validDate=s=>DATE.test(s)&&!Number.isNaN(Date.parse(s+'T00:00:00Z'));
const frDate=s=>String(s).split('-').reverse().join('/');

// Dates renvoyées en texte AAAA-MM-JJ (to_char) : pas de décalage de fuseau côté navigateur.
const SELECT=`select r.id,r.user_id,r.mode,
 to_char(r.start_date,'YYYY-MM-DD') start_date,to_char(r.end_date,'YYYY-MM-DD') end_date,
 to_char(r.return_date,'YYYY-MM-DD') return_date,r.return_time,r.reason_html,r.status,
 r.decision_html,r.decided_at,r.created_at,u.name uname,u.surname usurname
 from absence_requests r join users u on u.id=r.user_id`;

function shape(r,files){
 return {id:Number(r.id),user_id:r.user_id,requester:fullName({name:r.uname,surname:r.usurname}),
  mode:r.mode,start_date:r.start_date,end_date:r.end_date,return_date:r.return_date,return_time:r.return_time,
  reason_html:r.reason_html,status:r.status,decision_html:r.decision_html,decided_at:r.decided_at,created_at:r.created_at,
  files:files.filter(f=>Number(f.request_id)===Number(r.id)).map(f=>({id:Number(f.id),filename:f.filename,size:f.size,kind:f.uploader_kind}))};
}

async function list(sv,uid){
 const p=[sv.id];if(uid)p.push(uid);
 const rows=(await q(`${SELECT} where r.service_id=$1 ${uid?'and r.user_id=$2':''}
  order by (r.status='pending') desc, r.created_at desc limit 100`,p)).rows;
 const ids=rows.map(r=>Number(r.id));
 const files=ids.length?(await q('select id,request_id,filename,size,uploader_kind from absence_files where request_id=any($1::bigint[]) order by id',[ids])).rows:[];
 return rows.map(r=>shape(r,files));
}

async function notifyOwners(sv,who,summary){
 const owners=(await q("select email,name from users where service_id=$1 and role='owner' and verified=true and removed_at is null",[sv.id])).rows;
 for(const o of owners){
  try{
   await sendSystem(o.email,`[${sv.name}] Demande d’indisponibilité`,
    `Bonjour ${o.name},\n\n${who} demande une indisponibilité : ${summary}.\n\n`+
    `Ouvrez la plateforme (rubrique Disponibilité) pour accepter ou refuser cette demande : ${process.env.APP_URL||''}\n\n— ${sv.name}\nMessage automatique.`);
  }catch(e){console.error('demande',e.message)}
 }
}

async function download(sv,me,fileId,res){
 const f=(await q(`select f.filename,f.data,r.user_id from absence_files f join absence_requests r on r.id=f.request_id
  where f.id=$1 and f.service_id=$2`,[fileId,sv.id])).rows[0];
 if(!f)return fail(res,404,'Document introuvable.');
 if(f.user_id!==me.id&&me.role!=='owner')return fail(res,403,'Accès refusé.');
 // Type forcé en flux binaire, téléchargement imposé : aucun document n’est affiché dans le site.
 res.setHeader('Content-Type','application/octet-stream');
 res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(f.filename)}`);
 res.setHeader('X-Content-Type-Options','nosniff');
 return res.send(f.data);
}

export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 const act=String(req.query.action||''),b=req.body||{};
 const owner=me.role==='owner';
 try{
  if(req.method==='GET'){
   if(req.query.file)return download(sv,me,Number(req.query.file),res);
   if(req.query.view==='all'){
    if(!owner)return fail(res,403,'Réservé au propriétaire.');
    return res.json({items:await list(sv,null)});
   }
   return res.json({items:await list(sv,me.id)});
  }
  if(req.method!=='POST')return res.status(405).end();

  if(act==='create'){
   const mode=b.mode==='range'?'range':b.mode==='single'?'single':null;
   if(!mode)return fail(res,400,'Choisissez un jour ou une période.');
   const start=String(b.start_date||''),end=mode==='single'?start:String(b.end_date||''),ret=String(b.return_date||''),time=String(b.return_time||'');
   if(!validDate(start)||!validDate(end)||!validDate(ret))return fail(res,400,'Dates invalides.');
   if(start<today())return fail(res,400,'La période ne peut pas commencer dans le passé.');
   if(end<start)return fail(res,400,'La fin doit être après le début.');
   if(ret<=end)return fail(res,400,'La date de retour doit être après la fin de l’indisponibilité.');
   if(!TIME.test(time))return fail(res,400,'Heure de retour invalide.');
   const html=cleanHtml(String(b.reason_html||'').slice(0,20000));
   const text=htmlToText(html);
   if(!text)return fail(res,400,'Indiquez la raison de votre indisponibilité.');
   if((await q("select 1 from absence_requests where service_id=$1 and user_id=$2 and status='pending'",[sv.id,me.id])).rowCount)
    return fail(res,409,'Vous avez déjà une demande en attente de décision.');
   const r=(await q(
    `insert into absence_requests(service_id,user_id,mode,start_date,end_date,return_date,return_time,reason_html,reason_text)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [sv.id,me.id,mode,start,end,ret,time,html,text])).rows[0];
   await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',[sv.id,fullName(me),'Demande d’indisponibilité envoyée']);
   const period=start===end?`le ${frDate(start)}`:`du ${frDate(start)} au ${frDate(end)}`;
   await notifyOwners(sv,fullName(me),`${period}, retour le ${frDate(ret)} à ${time}`);
   return res.json({ok:true,id:Number(r.id)});
  }

  if(act==='upload'){
   const id=Number(b.id);
   if(!Number.isInteger(id)||id<=0)return fail(res,400,'Demande invalide.');
   const r=(await q('select id,user_id,status from absence_requests where id=$1 and service_id=$2',[id,sv.id])).rows[0];
   if(!r)return fail(res,404,'Demande introuvable.');
   if(!owner&&r.user_id!==me.id)return fail(res,403,'Accès refusé.');
   if(!owner&&r.status!=='pending')return fail(res,409,'Cette demande est déjà traitée.');
   const filename=clip(String(b.filename||'').replace(/[\\/:*?"<>|\r\n]/g,'_'),150)||'document';
   if(BLOCKED.test(filename))return fail(res,400,'Type de fichier refusé pour des raisons de sécurité.');
   const buf=Buffer.from(String(b.data||''),'base64');
   if(!buf.length)return fail(res,400,'Fichier vide.');
   if(buf.length>FILE_MAX)return fail(res,413,'Fichier trop volumineux : 2 Mo maximum.');
   const cur=(await q('select count(*)::int c,coalesce(sum(size),0)::int s from absence_files where request_id=$1',[id])).rows[0];
   if(cur.c>=FILES_MAX)return fail(res,400,`${FILES_MAX} documents maximum par demande.`);
   if(cur.s+buf.length>REQ_TOTAL_MAX)return fail(res,413,'Total des documents : 6 Mo maximum par demande.');
   const f=(await q(
    `insert into absence_files(request_id,service_id,uploader_kind,filename,mime,size,data) values($1,$2,$3,$4,$5,$6,$7) returning id`,
    [id,sv.id,owner?'admin':'agent',filename,clip(b.mime,100)||'application/octet-stream',buf.length,buf])).rows[0];
   return res.json({ok:true,id:Number(f.id)});
  }

  if(act==='decide'){
   if(!owner)return fail(res,403,'Réservé au propriétaire.');
   const id=Number(b.id);
   if(!Number.isInteger(id)||id<=0)return fail(res,400,'Demande invalide.');
   if(b.decision!=='accept'&&b.decision!=='refuse')return fail(res,400,'Décision inconnue.');
   const accept=b.decision==='accept';
   const r=(await q(
    `select r.id,r.user_id,r.status,r.return_time,
      to_char(r.start_date,'YYYY-MM-DD') sd,to_char(r.end_date,'YYYY-MM-DD') ed,to_char(r.return_date,'YYYY-MM-DD') rd,
      u.name,u.email
     from absence_requests r join users u on u.id=r.user_id where r.id=$1 and r.service_id=$2`,[id,sv.id])).rows[0];
   if(!r)return fail(res,404,'Demande introuvable.');
   if(r.status!=='pending')return fail(res,409,'Cette demande a déjà été traitée.');
   if(r.user_id===me.id)return fail(res,400,'Vous ne pouvez pas traiter votre propre demande.');
   const html=cleanHtml(String(b.message_html||'').slice(0,20000));
   const text=htmlToText(html);
   if(!accept&&!text)return fail(res,400,'Expliquez les raisons du refus.');

   await q(`update absence_requests set status=$2,decision_html=$3,decision_text=$4,decided_by=$5,decided_at=now() where id=$1`,
    [id,accept?'accepted':'refused',html||null,text||null,me.id]);
   // Acceptée et déjà commencée : le statut absent est posé. Une période future sera activée par le contrôle automatique (à brancher).
   if(accept&&r.sd<=today()){
    await q('update users set absent=true,absent_msg=$2,absent_since=now(),absent_alerted=false where id=$1',
     [r.user_id,`Absent jusqu’au ${frDate(r.rd)} à ${r.return_time}`]);
   }
   await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',
    [sv.id,fullName(me),`Demande d’indisponibilité ${accept?'acceptée':'refusée'}`]);
   try{
    await sendSystem(r.email,`[${sv.name}] Votre demande d’indisponibilité est ${accept?'acceptée':'refusée'}`,
     `Bonjour ${r.name},\n\nVotre demande du ${frDate(r.sd)}${r.sd!==r.ed?` au ${frDate(r.ed)}`:''} a été ${accept?'acceptée':'refusée'}.`+
     (text?`\n\nMessage de l’administrateur :\n${text}`:'')+
     `\n\nOuvrez la plateforme (rubrique Disponibilité) pour voir le détail et ajouter un document si besoin : ${process.env.APP_URL||''}\n\n— ${sv.name}\nMessage automatique.`);
   }catch(e){console.error('décision',e.message)}
   return res.json({ok:true});
  }

  return fail(res,400,'Action inconnue.');
 }catch(e){console.error('absences',e);res.status(500).json({error:'Erreur serveur'})}
}
