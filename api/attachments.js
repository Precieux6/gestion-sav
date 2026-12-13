import {q} from '../lib/db.js';
import {session,fullName} from '../lib/actor.js';

// Pièces jointes : envoi (base64 en JSON, 3 Mo maximum), suppression d’un envoi en attente, téléchargement.
const MAX=3*1024*1024,MAX_FILES=8,MAX_TOTAL=8*1024*1024;
const MIME={
 pdf:'application/pdf',doc:'application/msword',
 docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
 ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
 odt:'application/vnd.oasis.opendocument.text',ods:'application/vnd.oasis.opendocument.spreadsheet',
 txt:'text/plain; charset=utf-8',csv:'text/csv; charset=utf-8',
 png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp'
};
const jpg=b=>b[0]===0xFF&&b[1]===0xD8;
const SIG={
 pdf:b=>b.subarray(0,4).toString('latin1')==='%PDF',
 png:b=>b.subarray(1,4).toString('latin1')==='PNG',
 jpg,jpeg:jpg,
 gif:b=>b.subarray(0,3).toString('latin1')==='GIF',
 webp:b=>b.subarray(0,4).toString('latin1')==='RIFF'
};
const extOf=n=>(String(n||'').toLowerCase().match(/\.([a-z0-9]{2,5})$/)||[])[1]||'';
const cleanName=n=>String(n||'').replace(/[\\/:*?"<>|\r\n\t]/g,'_').trim().slice(0,120);
const fail=(res,c,error)=>res.status(c).json({error});

export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 try{
  if(req.method==='GET'){
   const id=Number(req.query.id);
   if(!Number.isInteger(id)||id<=0)return fail(res,400,'Pièce jointe invalide.');
   const a=(await q(`select a.id,a.ticket_id,a.kind,a.filename,a.data,t.sensitive from attachments a
    join tickets t on t.id=a.ticket_id where a.id=$1 and t.service_id=$2`,[id,sv.id])).rows[0];
   if(!a)return fail(res,404,'Pièce jointe introuvable.');
   if(a.sensitive&&a.kind==='in'){
    if(req.query.reveal!=='1')return fail(res,403,'Ticket sensible : affichez d’abord le message complet.');
    await q('insert into events(service_id,ticket_id,actor,label) values($1,$2,$3,$4)',[sv.id,a.ticket_id,fullName(me),`Pièce jointe consultée : ${a.filename}`]);
   }
   const ascii=a.filename.replace(/[^\x20-\x7E]/g,'_').replace(/["\\]/g,'_');
   res.setHeader('Content-Type',MIME[extOf(a.filename)]||'application/octet-stream');
   res.setHeader('Content-Length',a.data.length);
   res.setHeader('Content-Disposition',`attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
   res.setHeader('X-Content-Type-Options','nosniff');
   res.setHeader('Cache-Control','private, no-store');
   return res.status(200).send(a.data);
  }

  if(req.method==='POST'){
   const tid=Number(req.query.ticket);
   if(!Number.isInteger(tid)||tid<=0)return fail(res,400,'Ticket invalide.');
   const t=(await q('select id,status from tickets where id=$1 and service_id=$2',[tid,sv.id])).rows[0];
   if(!t)return fail(res,404,'Ticket introuvable.');
   if(t.status==='Résolu')return fail(res,409,'Ticket résolu : rouvrez-le pour joindre un fichier.');
   const name=cleanName(req.body?.name);
   const ext=extOf(name);
   if(!name||!MIME[ext])return fail(res,400,'Type de fichier non autorisé (PDF, Word, Excel, PowerPoint, OpenDocument, TXT, CSV, images).');
   const b64=req.body?.data;
   if(typeof b64!=='string'||!b64||b64.length>MAX*1.4)return fail(res,400,'Fichier vide ou trop volumineux (3 Mo maximum).');
   const buf=Buffer.from(b64,'base64');
   if(!buf.length||buf.length>MAX)return fail(res,400,'Fichier vide ou trop volumineux (3 Mo maximum).');
   if(SIG[ext]&&!SIG[ext](buf))return fail(res,400,'Le contenu du fichier ne correspond pas à son extension.');
   // Nettoyage des envois abandonnés, puis plafonds par ticket.
   await q("delete from attachments where service_id=$1 and message_id is null and kind='out' and created_at<now()-interval '2 days'",[sv.id]);
   const tot=(await q("select count(*)::int n,coalesce(sum(size),0)::int s from attachments where ticket_id=$1 and message_id is null and kind='out'",[tid])).rows[0];
   if(tot.n>=MAX_FILES)return fail(res,400,`${MAX_FILES} pièces jointes au maximum par message.`);
   if(tot.s+buf.length>MAX_TOTAL)return fail(res,400,'Total des pièces jointes limité à 8 Mo par message.');
   const r=(await q("insert into attachments(service_id,ticket_id,kind,filename,mime,size,data) values($1,$2,'out',$3,$4,$5,$6) returning id",
    [sv.id,tid,name,MIME[ext],buf.length,buf])).rows[0];
   return res.json({ok:true,id:r.id,name,size:buf.length});
  }

  if(req.method==='DELETE'){
   const id=Number(req.query.id);
   if(!Number.isInteger(id)||id<=0)return fail(res,400,'Pièce jointe invalide.');
   const r=await q("delete from attachments a using tickets t where a.id=$1 and a.ticket_id=t.id and t.service_id=$2 and a.message_id is null and a.kind='out'",[id,sv.id]);
   if(!r.rowCount)return fail(res,404,'Pièce jointe introuvable ou déjà envoyée.');
   return res.json({ok:true});
  }

  return res.status(405).end();
 }catch(e){console.error(e);res.status(500).json({error:'Erreur serveur'})}
}
