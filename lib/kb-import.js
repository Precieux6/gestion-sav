// Téléversement de documents de macros : lecture, extraction (IA ou format simple), création des macros et des fiches.
// Un document est traité à la fois. Le traitement se déclenche à la consultation de la base de connaissances.
import {q} from './db.js';
import {session,fullName} from './actor.js';
import {dec} from './crypto.js';
import {extractDocument} from './library.js';
import {uniqueShortcut} from './shortcut.js';
import readXlsxFile from 'read-excel-file/node';

const MAX_FILE=2.5*1024*1024, MAX_PENDING=10, KB_MAX=150;
const EXT=['pdf','docx','xlsx','csv','txt','md'];
const CLAIM_TIMEOUT='3 minutes';
const clip=(s,n)=>String(s??'').trim().slice(0,n);
const fail=(res,c,error)=>res.status(c).json({error});

// Texte brut du document. Les tableaux Excel et CSV deviennent des lignes « cellule | cellule ».
async function documentText(name,buf){
 const ext=(name.toLowerCase().match(/\.([a-z0-9]+)$/)||[])[1]||'';
 if(ext==='xlsx'){
  const rows=await readXlsxFile(buf);
  return rows.map(r=>r.map(c=>String(c??'').trim()).filter(Boolean).join(' | ')).filter(Boolean).join('\n');
 }
 if(ext==='csv')return buf.toString('utf8');
 return (await extractDocument(name,buf)).text;
}

// Format simple, sans IA : « Nom : … » ouvre une macro, « Texte : … » commence la réponse.
const NAME=/^\s*(?:nom|macro|titre)\s*:\s*(.+?)\s*$/i;
const BODY=/^\s*(?:texte|réponse|reponse|corps)\s*:\s*(.*)$/i;
export function structuredMacros(text){
 const out=[];let cur=null,inBody=false;
 for(const raw of String(text).split(/\r?\n/)){
  const n=raw.match(NAME);
  if(n){
   if(cur)out.push(cur);
   cur={name:clip(n[1],80),body:''};inBody=false;continue;
  }
  if(!cur)continue;
  const b=raw.match(BODY);
  if(b){inBody=true;cur.body+=b[1]+'\n';continue}
  if(inBody)cur.body+=raw+'\n';
 }
 if(cur)out.push(cur);
 return out.map(m=>({name:m.name,description:'',body:clip(m.body,5000)})).filter(m=>m.name&&m.body);
}

// Extraction par IA avec la clé de l’équipe. Renvoie un tableau {name, description, body}.
async function aiMacros(key,text){
 const system=`Vous extrayez des modèles de réponse (macros) d’un document de service après-vente.
Renvoyez uniquement un tableau JSON, sans texte autour, de la forme [{"name":"…","description":"…","body":"…"}].
- name : titre court de la macro, 80 caractères maximum.
- description : à quelle situation la macro répond, en une phrase.
- body : le texte de la réponse, prêt à être envoyé. Remplacez le nom du client par {p}. Gardez les liens et les montants, ou remplacez-les par un marqueur entre crochets, par exemple [lien formation].
- Ne créez aucune macro absente du document. Ne signez pas la réponse.`;
 const r=await fetch('https://api.anthropic.com/v1/messages',{
  method:'POST',
  headers:{'content-type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01'},
  body:JSON.stringify({model:process.env.ANTHROPIC_MODEL||'claude-haiku-5-5',max_tokens:4000,system,
   messages:[{role:'user',content:text.slice(0,40000)}]}),
  signal:AbortSignal.timeout(45000)
 });
 if(!r.ok)throw new Error('Anthropic '+r.status);
 const j=await r.json();
 const raw=(j.content||[]).filter(b=>b.type==='text').map(b=>b.text).join('');
 const start=raw.indexOf('['),end=raw.lastIndexOf(']');
 if(start<0||end<start)throw new Error('Réponse de l’IA illisible.');
 return JSON.parse(raw.slice(start,end+1))
  .map(m=>({name:clip(m.name,80),description:clip(m.description,300),body:clip(m.body,5000)}))
  .filter(m=>m.name&&m.body);
}

// Crée ou met à jour chaque macro (même nom = mise à jour), avec sa fiche de connaissances liée.
async function saveMacros(sv,list){
 let n=0;
 for(const m of list){
  const found=(await q('select id from macros where service_id=$1 and lower(name)=lower($2) limit 1',[sv.id,m.name])).rows[0];
  let mid;
  if(found){
   mid=Number(found.id);
   await q('update macros set body=$2 where id=$1',[mid,m.body]);
  }else{
   const sc=await uniqueShortcut(sv.id,m.name);
   mid=Number((await q('insert into macros(service_id,name,body,active,shortcut) values($1,$2,$3,true,$4) returning id',
    [sv.id,m.name,m.body,sc])).rows[0].id);
  }
  const link=(await q('select kb_id from macro_kb where macro_id=$1 limit 1',[mid])).rows[0];
  if(link){
   await q('update kb_entries set title=$2,case_desc=$3,replies=$4,updated_at=now() where id=$1',
    [link.kb_id,m.name,m.description,m.body.slice(0,4000)]);
  }else{
   const kid=Number((await q('insert into kb_entries(service_id,title,case_desc,replies) values($1,$2,$3,$4) returning id',
    [sv.id,m.name,m.description,m.body.slice(0,4000)])).rows[0].id);
   await q('insert into macro_kb(macro_id,kb_id) values($1,$2)',[mid,kid]);
  }
  n++;
 }
 return n;
}

// Traite le document en attente le plus ancien de l’équipe. Un seul à la fois ; un traitement resté bloqué est repris.
export async function processNext(sv){
 await q("update kb_imports set status='pending' where service_id=$1 and status='processing' and claimed_at<now()-interval '"+CLAIM_TIMEOUT+"'",[sv.id]);
 const row=(await q(`update kb_imports set status='processing',claimed_at=now()
  where id=(select id from kb_imports where service_id=$1 and status='pending' order by created_at limit 1 for update skip locked)
  returning *`,[sv.id])).rows[0];
 if(!row)return null;
 try{
  const text=await documentText(row.filename,row.data);
  const key=sv.ai_key_enc?dec(sv.ai_key_enc)?.key:null;
  let list=[],method='format simple';
  if(key){
   try{list=await aiMacros(key,text);method='IA'}
   catch(e){console.error('kb ia',e.message)}
  }
  if(!list.length)list=structuredMacros(text);
  if(!list.length)throw new Error(key
   ?'Aucune macro trouvée dans ce document.'
   :'Aucune macro trouvée. Ajoutez une clé Anthropic dans Connexions, ou écrivez chaque macro sous la forme « Nom : … » puis « Texte : … ».');
  const kbCount=(await q('select count(*)::int n from kb_entries where service_id=$1',[sv.id])).rows[0].n;
  if(kbCount+list.length>KB_MAX)throw new Error(`La base de connaissances dépasserait ${KB_MAX} fiches. Supprimez des fiches avant d’importer.`);
  const n=await saveMacros(sv,list);
  await q("update kb_imports set status='done',result_count=$2,method=$3,finished_at=now(),data=null where id=$1",[row.id,n,method]);
  await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',
   [sv.id,'Système',`Macros importées depuis ${row.filename} : ${n} (${method})`]);
 }catch(e){
  await q("update kb_imports set status='failed',error=$2,finished_at=now(),data=null where id=$1",
   [row.id,String(e.message||'Erreur').slice(0,300)]);
 }
 return row.id;
}

export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 const act=String(req.query.action||''),view=String(req.query.view||'');
 try{
  if(req.method==='GET'&&view==='imports'){
   await processNext(sv).catch(e=>console.error('kb traitement',e.message));
   const rows=(await q(`select i.id,i.filename,i.status,i.error,i.result_count,i.method,i.created_at,i.finished_at,
     u.name uname,u.surname usurname
    from kb_imports i left join users u on u.id=i.uploaded_by
    where i.service_id=$1 order by i.created_at desc limit 30`,[sv.id])).rows;
   return res.json({
    pending:rows.some(r=>r.status==='pending'||r.status==='processing'),
    items:rows.map(r=>({id:Number(r.id),filename:r.filename,status:r.status,error:r.error,result_count:r.result_count,
     method:r.method,created_at:r.created_at,finished_at:r.finished_at,uploader:fullName({name:r.uname,surname:r.usurname})}))
   });
  }
  if(req.method!=='POST')return res.status(405).end();

  if(act==='upload'){
   const filename=clip(String(req.body?.filename||'').replace(/[\\/:*?"<>|\r\n]/g,'_'),150);
   const ext=(filename.toLowerCase().match(/\.([a-z0-9]+)$/)||[])[1]||'';
   if(!EXT.includes(ext))return fail(res,400,'Format non pris en charge : PDF, Word (.docx), Excel, CSV, TXT ou MD. Pour un ancien .doc, enregistrez-le en .docx.');
   const buf=Buffer.from(String(req.body?.data||''),'base64');
   if(!buf.length)return fail(res,400,'Fichier vide.');
   if(buf.length>MAX_FILE)return fail(res,413,'Fichier trop volumineux : 2,5 Mo maximum.');
   const pend=(await q("select count(*)::int n from kb_imports where service_id=$1 and status in ('pending','processing')",[sv.id])).rows[0].n;
   if(pend>=MAX_PENDING)return fail(res,429,'Trop de documents en attente. Patientez avant d’en ajouter un autre.');
   const r=(await q('insert into kb_imports(service_id,uploaded_by,filename,size,data) values($1,$2,$3,$4,$5) returning id',
    [sv.id,me.id,filename,buf.length,buf])).rows[0];
   await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',
    [sv.id,fullName(me),`Document de macros téléversé : ${filename}`]);
   return res.json({ok:true,id:Number(r.id)});
  }
  return fail(res,400,'Action inconnue.');
 }catch(e){console.error('kb-import',e);res.status(500).json({error:'Erreur serveur'})}
}
