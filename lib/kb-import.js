// Import de macros depuis un document : lecture, segmentation, extraction (IA ou heuristique), contrôle, enregistrement.
// Chaque étape est journalisée. Le traitement est fractionné : si le temps imparti est dépassé, il reprend au passage suivant.
import {q} from './db.js';
import {session,fullName} from './actor.js';
import {dec} from './crypto.js';
import {uniqueShortcut} from './shortcut.js';
import mammoth from 'mammoth';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import readXlsxFile,* as XL from 'read-excel-file/node';

const MAX_FILE=2.5*1024*1024, MAX_PENDING=10, KB_MAX=150, TEXT_MAX=400000;
const EXT=['pdf','docx','xlsx','csv','txt','md'];
// Une requête Vercel dure 60 s au plus : on s’arrête à 28 s ; un appel IA dure 25 s au plus.
const BUDGET_MS=28000, AI_TIMEOUT_MS=25000;
const CHUNK=12000, OVERLAP=800, LOG_MAX=200;
const ANTHROPIC='https://api.anthropic.com/v1/messages';
const clip=(s,n)=>String(s??'').trim().slice(0,n);
const fail=(res,c,error)=>res.status(c).json({error});

// ---------- Lecture du document ----------
const normalizeText=t=>String(t??'').replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim();

// Une ligne de tableau (Excel, CSV) : colonne 1 = nom, colonne 2 = texte, si la structure s’y prête.
function rowsToLines(rows){
 const out=[];
 for(const r of rows){
  const cells=r.map(c=>String(c??'').trim()).filter(Boolean);
  if(cells.length===0)continue;
  if(cells.length===1){out.push(cells[0]);continue}
  const [a,b]=cells;
  if(a.length<=80&&b.length>=25&&!/^(nom|titre|macro|texte|réponse|reponse)$/i.test(a))
   out.push(`Nom : ${a}`,`Texte : ${b}`);
  else out.push(cells.join(' | '));
 }
 return out.join('\n');
}
function csvToLines(text){
 const rows=String(text).split(/\r?\n/).filter(l=>l.trim()).map(l=>{
  const sep=l.includes(';')?';':',';
  return l.split(sep).map(c=>c.replace(/^"|"$/g,'').trim());
 });
 return rowsToLines(rows);
}

async function documentText(name,buf){
 const ext=(name.toLowerCase().match(/\.([a-z0-9]+)$/)||[])[1]||'';
 let text='';
 if(ext==='xlsx'){
  const names=XL.readSheetNames?await XL.readSheetNames(buf).catch(()=>[]):[];
  const sheets=names.length?names:[null];
  const parts=[];
  for(const s of sheets){
   const rows=s?await readXlsxFile(buf,{sheet:s}):await readXlsxFile(buf);
   parts.push(`[Feuille : ${s||'1'}]\n`+rowsToLines(rows));
  }
  text=parts.join('\n\n');
 }else if(ext==='csv'){
  text=csvToLines(buf.toString('utf8'));
 }else if(ext==='pdf'){
  text=(await pdf(buf)).text||'';
 }else if(ext==='docx'){
  text=(await mammoth.extractRawText({buffer:buf})).value||'';
 }else if(ext==='txt'||ext==='md'){
  text=buf.toString('utf8');
 }else throw new Error('Format non pris en charge.');
 return normalizeText(text).slice(0,TEXT_MAX);
}

// ---------- Extraction heuristique (sans IA) ----------
const GREET=/^(bonjour|bonsoir|salut|hello|cher|chère|chers|chères|madame|monsieur)\b/i;
const NAME=/^(?:nom|macro|titre|modèle|modele)\s*:\s*(.+)$/i;
const BODYL=/^(?:texte|réponse|reponse|corps|message)\s*:\s*(.*)$/i;
const NOISE=/^(?:sommaire|table des matières|objectif|remarque|note|conseil|astuce|avertissement|source|procédure|étape)s?\s*[:.]/i;
const BULLET=/^(?:[-•*]\s+|\d+[.)]\s+|macro\s*\d+\s*[:.–-]\s*)/i;
// En-têtes et pieds de page répétés (PDF) : ignorés partout.
const FOOTER=/^(?:catalogue des \d+ macros|page \d+ (?:of|sur) \d+|frédéric barbey formations|support client zendesk)/i;
// Fin de la zone de macros : ce qui suit n’est pas une macro (signature de fin, annexes).
const END=/^(?:signature automatique|mode d[’']emploi|sommaire|détail des|catalogue complet)/i;
// Numérotation en tête de ligne : « 1. », « 2) », « - », « • ».
const LEAD=/^\s*(?:\d{1,3}[.)]\s*|[-•*]\s+)/;
const keyOf=l=>l.replace(LEAD,'').trim();

// Un titre court, sans ponctuation finale, suivi d’une salutation : début de macro probable.
function isTitleAt(lines,j){
 const t=lines[j];
 if(!t||t.length<3||t.length>90||/[.!?;,]$/.test(t)||GREET.test(t)||NOISE.test(keyOf(t))||END.test(keyOf(t)))return false;
 const nxt=lines.slice(j+1).find(x=>x!=='');
 return !!nxt&&GREET.test(nxt);
}

function toMacro(m){
 const name=clip(String(m.name||'').replace(BULLET,'').replace(/[:–-]\s*$/,''),80);
 let body=m.body.join('\n').replace(/\n{3,}/g,'\n\n').trim();
 // Le prénom du client devient {p}, comme dans les macros saisies à la main.
 body=body.replace(/\[pr[ée]nom\]/gi,'{p}');
 body=body.replace(/^((?:bonjour|bonsoir|salut)\s+)([^,\n]{1,30}),/i,'$1{p},');
 if(!name||body.length<25)return null;
 return {name,description:'',body:clip(body,5000)};
}

export function heuristicMacros(text){
 // Lignes utiles : sans vide, sans en-tête ou pied de page répété.
 const lines=String(text).split('\n').map(l=>l.trim()).filter(l=>l&&!FOOTER.test(l));
 // 1. Blocs explicites « Nom : … » suivis de « Texte : … », numérotés ou non.
 const out=[];
 let cur=null,inBody=false;
 for(const l of lines){
  const k=keyOf(l);
  if(END.test(k)){if(cur)out.push(cur);cur=null;inBody=false;continue}
  const n=k.match(NAME);
  if(n){if(cur)out.push(cur);cur={name:n[1],body:[]};inBody=false;continue}
  if(!cur)continue;
  const b=k.match(BODYL);
  if(b){inBody=true;cur.body.push(b[1]);continue}
  if(inBody){
   if(NOISE.test(k)){inBody=false;continue}
   // La ligne d’origine est conservée : une étape « 1. Rafraîchissez… » garde son numéro.
   cur.body.push(l);
  }
 }
 if(cur)out.push(cur);
 const explicit=out.map(toMacro).filter(Boolean);
 if(explicit.length)return explicit;
 // 2. Blocs implicites : titre court, puis salutation, puis corps jusqu’au titre suivant.
 const found=[];
 for(let i=0;i<lines.length;i++){
  if(!isTitleAt(lines,i))continue;
  const body=[];
  for(let j=i+1;j<lines.length;j++){
   if(j>i+1&&isTitleAt(lines,j))break;
   if(NOISE.test(keyOf(lines[j]))||END.test(keyOf(lines[j])))break;
   body.push(lines[j]);
  }
  found.push({name:lines[i],body});
 }
 return found.map(toMacro).filter(Boolean);
}

// ---------- Extraction par IA ----------
const SYSTEM_IA=`Vous recevez un extrait d’un document de service après-vente.
Extrayez uniquement les modèles de réponse (macros) destinés à être envoyés à un client.
Ignorez tout le reste : présentation, sommaire, procédures internes, explications, consignes au personnel, mentions légales, tableaux de bord.
Une macro est un texte de réponse complet, avec une salutation ou une formule adaptée au client.
Remplacez le nom du client par {p}. Gardez les liens et les montants, ou remplacez-les par un marqueur entre crochets, par exemple [lien formation].
Répondez uniquement par un objet JSON, sans texte autour, de la forme :
{"macros":[{"name":"titre court, 80 caractères maximum","description":"situation traitée, une phrase","body":"texte de la réponse"}],"ignored":"ce qui a été écarté, 15 mots maximum"}
S’il n’y a aucune macro, renvoyez {"macros":[],"ignored":"…"}.`;

async function aiChunk(key,text){
 const r=await fetch(ANTHROPIC,{
  method:'POST',
  headers:{'content-type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01'},
  body:JSON.stringify({model:process.env.ANTHROPIC_MODEL||'claude-haiku-5-5',max_tokens:3000,system:SYSTEM_IA,
   messages:[{role:'user',content:text.slice(0,30000)}]}),
  signal:AbortSignal.timeout(AI_TIMEOUT_MS)
 });
 if(!r.ok)throw new Error('Anthropic '+r.status);
 const j=await r.json();
 const raw=(j.content||[]).filter(b=>b.type==='text').map(b=>b.text).join('');
 const s=raw.indexOf('{'),e=raw.lastIndexOf('}');
 if(s<0||e<s)throw new Error('réponse illisible');
 const obj=JSON.parse(raw.slice(s,e+1));
 const macros=(Array.isArray(obj.macros)?obj.macros:[])
  .map(m=>({name:clip(m.name,80),description:clip(m.description,300),body:clip(m.body,5000)}))
  .filter(m=>m.name&&m.body);
 return {macros,ignored:clip(obj.ignored,200)};
}

// Découpe le texte en fragments, à la frontière des paragraphes, avec un léger recouvrement.
function chunksOf(text){
 const paras=String(text).split(/\n{2,}/);
 const out=[];let cur='';
 for(const p of paras){
  if(cur&&(cur+p).length>CHUNK){
   out.push(cur);
   cur=cur.slice(-OVERLAP)+'\n\n'+p;
  }else cur+=(cur?'\n\n':'')+p;
 }
 if(cur)out.push(cur);
 return out;
}

// ---------- Contrôle et enregistrement ----------
function controlMacros(list){
 const kept=[],rejected=[],seen=new Map();
 for(const m of list){
  const name=clip(m.name,80),body=clip(m.body,5000);
  if(!name){rejected.push({why:'nom absent'});continue}
  if(body.length<25){rejected.push({why:'texte trop court'});continue}
  if(!/[a-zà-ÿ]{3,}/i.test(body)){rejected.push({why:'texte sans phrase'});continue}
  const k=name.toLowerCase();
  if(seen.has(k)){
   const idx=seen.get(k);
   if(body.length>kept[idx].body.length)kept[idx]={name,description:clip(m.description,300),body};
   rejected.push({why:'doublon fusionné'});
   continue;
  }
  seen.set(k,kept.length);
  kept.push({name,description:clip(m.description,300),body});
 }
 return {kept,rejected};
}

// Crée ou met à jour une macro (même nom = mise à jour), mémorise son document source et lie sa fiche.
async function saveMacro(sv,m,sourceId){
 const found=(await q('select id from macros where service_id=$1 and lower(name)=lower($2) limit 1',[sv.id,m.name])).rows[0];
 let mid,state;
 if(found){
  mid=Number(found.id);
  await q('update macros set body=$2,source_import_id=$3 where id=$1',[mid,m.body,sourceId]);
  state='updated';
 }else{
  const sc=await uniqueShortcut(sv.id,m.name);
  mid=Number((await q('insert into macros(service_id,name,body,active,shortcut,source_import_id) values($1,$2,$3,true,$4,$5) returning id',
   [sv.id,m.name,m.body,sc,sourceId])).rows[0].id);
  state='created';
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
 return state;
}

// ---------- Journal et traitement ----------
// Ajoute une étape au journal et enregistre l’avancement, pour que la page le suive en direct.
async function step(row,pct,stage,level,msg){
 const entry={t:new Date().toISOString(),p:pct,stage,level,msg:String(msg).slice(0,300)};
 row.log=[...row.log,entry].slice(-LOG_MAX);
 row.progress=pct;row.stage=stage;
 await q('update kb_imports set progress=$2,stage=$3,log=$4 where id=$1',[row.id,pct,stage,JSON.stringify(row.log)]);
}

// Traite le document en attente le plus ancien de l’équipe, pendant au plus BUDGET_MS.
export async function processNext(sv){
 await q("update kb_imports set status='pending',stage='Reprise automatique' where service_id=$1 and status='processing' and claimed_at<now()-interval '3 minutes'",[sv.id]);
 const row=(await q(`update kb_imports set status='processing',claimed_at=now()
  where id=(select id from kb_imports where service_id=$1 and status='pending' order by created_at limit 1 for update skip locked)
  returning *`,[sv.id])).rows[0];
 if(!row)return null;
 row.log=Array.isArray(row.log)?row.log:[];
 row.progress=Number(row.progress)||0;
 const started=Date.now();
 try{
  const key=sv.ai_key_enc?dec(sv.ai_key_enc)?.key:null;

  // Étape 1 : lecture (une seule fois ; le texte est conservé pour les reprises).
  if(!row.text_content){
   await step(row,5,'Réception','info',`Document reçu : ${row.filename} (${Math.max(1,Math.round(row.size/1024))} Ko).`);
   await step(row,10,'Lecture du document','info','Extraction du texte en cours.');
   const text=await documentText(row.filename,row.data);
   if(text.length<40)throw new Error('Aucun texte lisible. Un PDF scanné (image) ne peut pas être lu : enregistrez-le en Word ou en texte.');
   row.text_content=text;
   await q('update kb_imports set text_content=$2 where id=$1',[row.id,text]);
   await step(row,20,'Lecture du document','ok',`Texte extrait : ${text.length.toLocaleString('fr-FR')} caractères.`);
  }

  // Étape 2 : analyse, fragment par fragment, avec reprise.
  const method=key?'IA':'heuristique';
  const chunks=key?chunksOf(row.text_content):[row.text_content];
  const ck=row.checkpoint||{next:0,macros:[],ai:0,fallback:0};
  if(ck.next===0)await step(row,22,'Analyse et extraction','info',`Méthode : ${method}. ${chunks.length} fragment(s) à analyser.`);

  for(let i=ck.next;i<chunks.length;i++){
   const pct=22+Math.round(58*(i+1)/chunks.length);
   if(Date.now()-started>BUDGET_MS){
    await step(row,row.progress,'Analyse et extraction','warn',`Pause après le fragment ${i}/${chunks.length} : reprise automatique au prochain passage.`);
    await q("update kb_imports set status='pending',checkpoint=$2 where id=$1",[row.id,JSON.stringify(ck)]);
    return row.id;
   }
   let found=[],note='';
   if(key){
    try{
     const r=await aiChunk(key,chunks[i]);
     found=r.macros;note=r.ignored;ck.ai++;
    }catch(e){
     ck.fallback++;
     await step(row,row.progress,'Analyse et extraction','warn',`IA indisponible pour le fragment ${i+1} (${e.message}) : extraction heuristique utilisée.`);
     found=heuristicMacros(chunks[i]);
    }
   }else found=heuristicMacros(chunks[i]);
   ck.macros.push(...found);ck.next=i+1;
   await step(row,pct,'Analyse et extraction',found.length?'ok':'info',
    `Fragment ${i+1}/${chunks.length} : ${found.length} macro(s) retenue(s).${note?' Écarté : '+note:''}`);
  }

  // Étape 3 : contrôle des macros candidates.
  await step(row,82,'Contrôle des macros','info',`${ck.macros.length} candidate(s) avant contrôle.`);
  const {kept,rejected}=controlMacros(ck.macros);
  if(rejected.length){
   const reasons=[...new Set(rejected.map(r=>r.why))].join(', ');
   await step(row,83,'Contrôle des macros','warn',`${rejected.length} élément(s) écarté(s) : ${reasons}.`);
  }
  if(!kept.length)throw new Error(key
   ?'Aucune macro trouvée dans ce document.'
   :'Aucune macro trouvée. Avec une clé Anthropic (Connexions), le document est analysé même en prose libre ; sans clé, écrivez chaque macro sous la forme « Nom : … » puis « Texte : … ».');
  const kbCount=(await q('select count(*)::int n from kb_entries where service_id=$1',[sv.id])).rows[0].n;
  if(kbCount+kept.length>KB_MAX)throw new Error(`La base de connaissances dépasserait ${KB_MAX} fiches. Supprimez des fiches avant d’importer.`);

  // Étape 4 : enregistrement, macro par macro.
  await step(row,85,'Enregistrement','info',`${kept.length} macro(s) à enregistrer.`);
  let created=0,updated=0;
  for(let i=0;i<kept.length;i++){
   const st=await saveMacro(sv,kept[i],row.id);
   if(st==='created')created++;else updated++;
   await step(row,85+Math.round(13*(i+1)/kept.length),'Enregistrement','ok',
    `« ${kept[i].name} » ${st==='created'?'créée':'mise à jour'}.`);
  }

  // Étape 5 : fin.
  const n=created+updated;
  await step(row,100,'Terminé','ok',`${created} macro(s) créée(s), ${updated} mise(s) à jour.`);
  await q("update kb_imports set status='done',result_count=$2,method=$3,finished_at=now(),data=null,text_content=null,checkpoint=null where id=$1",
   [row.id,n,method]);
  await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',
   [sv.id,'Système',`Macros importées depuis ${row.filename} : ${n} (${method})`]);
 }catch(e){
  const msg=String(e.message||'Erreur').slice(0,300);
  const where=row.stage||'démarrage';
  try{await step(row,row.progress,'Arrêt','error',`Arrêt pendant « ${where} » : ${msg}`)}catch{}
  await q("update kb_imports set status='failed',error=$2,finished_at=now(),data=null,text_content=null,checkpoint=null where id=$1",
   [row.id,msg]);
 }
 return row.id;
}

// ---------- Route ----------
export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 const act=String(req.query.action||''),view=String(req.query.view||'');
 try{
  if(req.method==='GET'&&view==='imports'){
   // Chaque consultation fait avancer le traitement d’un document (reprise si nécessaire).
   await processNext(sv).catch(e=>console.error('kb traitement',e));
   const rows=(await q(`select i.id,i.filename,i.status,i.stage,i.progress,i.log,i.error,i.result_count,i.method,
     i.created_at,i.finished_at,i.uploaded_by,u.name uname,u.surname usurname
    from kb_imports i left join users u on u.id=i.uploaded_by
    where i.service_id=$1 order by i.created_at desc limit 30`,[sv.id])).rows;
   return res.json({
    pending:rows.some(r=>r.status==='pending'||r.status==='processing'),
    items:rows.map(r=>({id:Number(r.id),filename:r.filename,status:r.status,stage:r.stage,progress:Number(r.progress)||0,
     log:Array.isArray(r.log)?r.log:[],error:r.error,result_count:r.result_count,method:r.method,
     created_at:r.created_at,finished_at:r.finished_at,uploader:fullName({name:r.uname,surname:r.usurname}),
     // Le bouton de suppression n’apparaît que pour l’auteur et le propriétaire.
     can_delete:me.role==='owner'||r.uploaded_by===me.id}))
   });
  }
  if(req.method==='GET'&&view==='macros'){
   // Toutes les macros de l’équipe, avec le nom du document d’origine lorsqu’il existe.
   const rows=(await q(`select m.id,m.name,m.body,m.active,m.shortcut,i.filename source_filename
    from macros m left join kb_imports i on i.id=m.source_import_id
    where m.service_id=$1 order by lower(m.name)`,[sv.id])).rows;
   return res.json({items:rows.map(r=>({id:Number(r.id),name:r.name,body:r.body,active:r.active,
    shortcut:r.shortcut||'',source_filename:r.source_filename||null}))});
  }
  if(req.method!=='POST')return res.status(405).end();

  if(act==='upload'){
   const filename=clip(String(req.body?.filename||'').replace(/[\\/:*?"<>|\r\n]/g,'_'),150);
   const ext=(filename.toLowerCase().match(/\.([a-z0-9]+)$/)||[])[1]||'';
   if(!EXT.includes(ext))return fail(res,400,'Format non pris en charge : PDF, Word (.docx), Excel (.xlsx), CSV, TXT ou MD. Pour un ancien .doc ou .xls, enregistrez le fichier au format récent.');
   const buf=Buffer.from(String(req.body?.data||''),'base64');
   if(!buf.length)return fail(res,400,'Fichier vide.');
   if(buf.length>MAX_FILE)return fail(res,413,'Fichier trop volumineux : 2,5 Mo maximum.');
   const pend=(await q("select count(*)::int n from kb_imports where service_id=$1 and status in ('pending','processing')",[sv.id])).rows[0].n;
   if(pend>=MAX_PENDING)return fail(res,429,'Trop de documents en attente. Patientez avant d’en ajouter un autre.');
   const r=(await q('insert into kb_imports(service_id,uploaded_by,filename,size,data,stage) values($1,$2,$3,$4,$5,$6) returning id',
    [sv.id,me.id,filename,buf.length,buf,'En attente de traitement'])).rows[0];
   await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',
    [sv.id,fullName(me),`Document de macros téléversé : ${filename}`]);
   return res.json({ok:true,id:Number(r.id)});
  }

  // Retrait d’un téléversement échoué. Les macros déjà créées restent dans Macros et dans la base de connaissances.
  if(act==='delete'){
   const id=Number(req.body?.id);
   if(!Number.isInteger(id)||id<=0)return fail(res,400,'Téléversement invalide.');
   const r=(await q(
    `delete from kb_imports where id=$1 and service_id=$2 and status='failed'
      and ($3::boolean or uploaded_by=$4) returning filename`,
    [id,sv.id,me.role==='owner',me.id])).rows[0];
   if(!r)return fail(res,404,'Téléversement introuvable, non échoué, ou réservé à son auteur et au propriétaire.');
   await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',
    [sv.id,fullName(me),`Téléversement échoué retiré : ${r.filename}`]);
   return res.json({ok:true});
  }
  return fail(res,400,'Action inconnue.');
 }catch(e){console.error('kb-import',e);res.status(500).json({error:'Erreur serveur'})}
}
