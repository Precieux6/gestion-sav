import {q,tx} from '../lib/db.js';
import {session,fullName} from '../lib/actor.js';
import {parseFile,saveItems,extractDocument,DOC_MAX_BYTES,DOC_MAX_MB,DOC_TEXT_MAX} from '../lib/library.js';
import {uniqueShortcut,ensureShortcuts} from '../lib/shortcut.js';

// Requêtes jusqu’à 4 Mo, plafond du plan Vercel pour le corps d’une requête.
export const config={api:{bodyParser:{sizeLimit:'4mb'}}};

// Jeu de macros de départ, repris de la maquette. Appelé à la création d’un espace (api/auth.js).
export const DEFAULT_MACROS=[
 {name:'Accès : codes non reçus ou mot de passe perdu',body:'Bonjour {p}, ne vous inquiétez pas, je viens de faire le nécessaire. Vous allez recevoir vos accès par e-mail dans quelques instants. Pensez à regarder dans vos spams.'},
 {name:'Facture',body:'Bonjour {p}, votre facture vous a été envoyée par e-mail quelques minutes après votre achat. Pensez à regarder dans vos spams.'},
 {name:'Replay d’un webinaire',body:'Bonjour {p}, merci pour votre message et pardon pour ce contretemps. Voici le lien pour regarder le replay : [lien testé].'},
 {name:'Désinscription des e-mails',body:'Bonjour {p}, c’est fait : votre adresse est retirée de nos envois.'},
 {name:'Question avant achat',body:'Bonjour {p}, la page de la formation présente son programme, sa durée et son prix : [lien].'},
 {name:'Remboursement dans les 14 jours',body:'Bonjour {p}, je viens de vous rembourser [montant] €. La somme apparaîtra sur votre compte sous quelques jours.'},
 {name:'Message personnel (sensible)',body:'Bonjour {p}, merci pour votre message et pour votre confiance. Nous vous souhaitons beaucoup de courage.'},
 {name:'Promotion terminée',body:'Bonjour {p}, la promotion s’est terminée et le code n’est plus actif. Vous pouvez vous inscrire au tarif habituel : [lien].'},
 {name:'Relance sans réponse',body:'Bonjour {p}, je reviens vers vous au sujet de votre demande. Avez-vous pu vérifier ce point ? Je reste disponible pour vous aider.'}
];

// Le champ kind garde le nom d’origine : il identifie la macro même si le propriétaire la renomme.
export async function seedMacros(sid,run=q){
 for(const m of DEFAULT_MACROS)await run('insert into macros(service_id,name,body,kind) values($1,$2,$3,$4)',[sid,m.name,m.body,m.name]);
}

const clip=(s,n)=>String(s??'').trim().slice(0,n);
const fail=(res,c,error)=>res.status(c).json({error});
const MAX_DOCS=5;
const EXT_MIME={pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',txt:'text/plain',md:'text/markdown'};

// Base de connaissances : fiches liées aux macros. Lecture pour tous les membres, écriture pour le propriétaire.
const KB_MAX=150;
const KB_TITLE_MAX=120;
const KB_TEXT_MAX=4000;
const KB_TEXTS=['case_desc','replies','senders','pitfalls','positioning'];
const KB_LINKS_MAX=30;
const kbEvent=(sid,actor,label)=>q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',[sid,actor,label]);

// Fiches de l’espace, avec les identifiants des macros liées. Les identifiants sont renvoyés en nombres.
async function kbList(sid){
 const rows=(await q(`select k.id,k.title,k.case_desc,k.replies,k.senders,k.pitfalls,k.positioning,k.updated_at,
   coalesce(array_agg(mk.macro_id) filter (where mk.macro_id is not null),'{}') macro_ids
  from kb_entries k left join macro_kb mk on mk.kb_id=k.id
  where k.service_id=$1 group by k.id order by lower(k.title)`,[sid])).rows;
 return rows.map(r=>({id:Number(r.id),title:r.title,case_desc:r.case_desc,replies:r.replies,senders:r.senders,
  pitfalls:r.pitfalls,positioning:r.positioning,updated_at:r.updated_at,macro_ids:r.macro_ids.map(Number)}));
}

export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 const {me,sv}=s;
 const act=String(req.query.action||'');
 const id=req.query.id?Number(req.query.id):null;
 const b=req.body||{};
 try{
  if(req.method==='GET'){
   // Base de connaissances : lecture pour tous les membres.
   if(req.query.view==='kb')return res.json({entries:await kbList(sv.id),can_edit:me.role==='owner'});
   // Les raccourcis manquants sont générés pour les macros anciennes (propriétaire uniquement, écriture).
   if(me.role==='owner')await ensureShortcuts(sv.id);
   const macros=(await q('select id,name,body,active,shortcut,created_at from macros where service_id=$1 order by id',[sv.id])).rows;
   const docs=(await q('select id,macro_id,filename,size,pages from macro_documents where service_id=$1 order by id',[sv.id])).rows;
   const library=(await q('select id,key_norm key,label,value from library_items where service_id=$1 order by label',[sv.id])).rows;
   return res.json({macros,docs,library,can_edit:me.role==='owner',doc_max_mb:DOC_MAX_MB});
  }
  if(me.role!=='owner')return fail(res,403,'Réservé au propriétaire.');

  // Bibliothèque : téléversement d’un fichier, suppression d’un élément.
  if(req.method==='POST'&&act==='library-upload'){
   const name=clip(b.filename,120),data=String(b.data||'');
   if(!name||!data)return fail(res,400,'Fichier manquant.');
   const buf=Buffer.from(data,'base64');
   if(!buf.length||buf.length>1.5*1024*1024)return fail(res,400,'Fichier vide ou trop volumineux (1,5 Mo maximum).');
   let items;
   try{items=await parseFile(name,buf)}catch(e){return fail(res,400,e.message||'Lecture du fichier impossible.')}
   if(!items.length)return fail(res,400,'Aucun élément trouvé. Format attendu : une ligne par élément, « nom : valeur » (par exemple « lien formation : https://… »).');
   const n=await saveItems(sv.id,items,name);
   await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',[sv.id,fullName(me),`Bibliothèque mise à jour : ${name} (${n} élément(s))`]);
   return res.json({ok:true,count:n});
  }
  if(req.method==='POST'&&act==='library-delete'){
   const iid=Number(b.id);
   if(!Number.isInteger(iid))return fail(res,400,'Élément invalide.');
   await q('delete from library_items where id=$1 and service_id=$2',[iid,sv.id]);
   return res.json({ok:true});
  }

  // Documents de référence d’une macro : PDF, Word, texte. Le texte extrait sert de source à la clé Anthropic.
  if(req.method==='POST'&&act==='doc-upload'){
   const mid=Number(b.id);
   if(!Number.isInteger(mid)||mid<=0)return fail(res,400,'Macro invalide.');
   const m=(await q('select id,name from macros where id=$1 and service_id=$2',[mid,sv.id])).rows[0];
   if(!m)return fail(res,404,'Macro introuvable.');
   const name=clip(String(b.filename||'').replace(/[\\/:*?"<>|\r\n]/g,'_'),120),data=String(b.data||'');
   if(!name||!data)return fail(res,400,'Fichier manquant.');
   const buf=Buffer.from(data,'base64');
   if(!buf.length||buf.length>DOC_MAX_BYTES)return fail(res,400,`Fichier vide ou trop volumineux (${DOC_MAX_MB} Mo maximum).`);
   const cur=(await q('select count(*)::int n,coalesce(sum(length(text_content)),0)::int c from macro_documents where macro_id=$1',[mid])).rows[0];
   if(cur.n>=MAX_DOCS)return fail(res,400,`${MAX_DOCS} documents maximum par macro. Retirez-en un pour en ajouter.`);
   let doc;
   try{doc=await extractDocument(name,buf)}catch(e){return fail(res,400,e.message||'Lecture du document impossible.')}
   if(cur.c+doc.text.length>DOC_TEXT_MAX)return fail(res,400,'Les documents de cette macro dépassent la capacité de référence. Retirez un document ou réduisez-le.');
   const ext=(name.toLowerCase().match(/\.([a-z0-9]+)$/)||[])[1]||'';
   const r=(await q(
    'insert into macro_documents(service_id,macro_id,filename,mime,size,pages,data,text_content) values($1,$2,$3,$4,$5,$6,$7,$8) returning id',
    [sv.id,mid,name,EXT_MIME[ext]||'application/octet-stream',buf.length,doc.pages,buf,doc.text])).rows[0];
   await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',[sv.id,fullName(me),`Document de référence ajouté à la macro « ${m.name} » : ${name}`]);
   return res.json({ok:true,id:r.id,pages:doc.pages});
  }
  if(req.method==='POST'&&act==='doc-delete'){
   const did=Number(b.id);
   if(!Number.isInteger(did))return fail(res,400,'Document invalide.');
   const r=await q('delete from macro_documents where id=$1 and service_id=$2 returning filename',[did,sv.id]);
   if(!r.rowCount)return fail(res,404,'Document introuvable.');
   await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',[sv.id,fullName(me),`Document de référence retiré : ${r.rows[0].filename}`]);
   return res.json({ok:true});
  }

  // Base de connaissances : création ou modification d’une fiche.
  if(req.method==='POST'&&act==='kb-save'){
   const title=clip(b.title,KB_TITLE_MAX);
   if(!title)return fail(res,400,'Le titre est obligatoire.');
   const texts=KB_TEXTS.map(k=>clip(b[k],KB_TEXT_MAX));
   const kid=b.id==null||b.id===''?null:Number(b.id);
   if(kid!==null){
    if(!Number.isInteger(kid)||kid<=0)return fail(res,400,'Fiche invalide.');
    const r=await q(
     'update kb_entries set title=$3,case_desc=$4,replies=$5,senders=$6,pitfalls=$7,positioning=$8,updated_at=now() where id=$1 and service_id=$2',
     [kid,sv.id,title,...texts]);
    if(!r.rowCount)return fail(res,404,'Fiche introuvable.');
    await kbEvent(sv.id,fullName(me),`Fiche de connaissances modifiée : ${title}`);
    return res.json({ok:true,id:kid});
   }
   const n=(await q('select count(*)::int n from kb_entries where service_id=$1',[sv.id])).rows[0].n;
   if(n>=KB_MAX)return fail(res,400,`${KB_MAX} fiches maximum.`);
   const r=(await q(
    'insert into kb_entries(service_id,title,case_desc,replies,senders,pitfalls,positioning) values($1,$2,$3,$4,$5,$6,$7) returning id',
    [sv.id,title,...texts])).rows[0];
   await kbEvent(sv.id,fullName(me),`Fiche de connaissances créée : ${title}`);
   return res.json({ok:true,id:Number(r.id)});
  }
  // Base de connaissances : suppression d’une fiche. Les liens avec les macros disparaissent avec elle.
  if(req.method==='POST'&&act==='kb-delete'){
   const kid=Number(b.id);
   if(!Number.isInteger(kid)||kid<=0)return fail(res,400,'Fiche invalide.');
   const r=await q('delete from kb_entries where id=$1 and service_id=$2 returning title',[kid,sv.id]);
   if(!r.rowCount)return fail(res,404,'Fiche introuvable.');
   await kbEvent(sv.id,fullName(me),`Fiche de connaissances supprimée : ${r.rows[0].title}`);
   return res.json({ok:true});
  }
  // Base de connaissances : liste des macros liées à une fiche (remplace la liste précédente).
  if(req.method==='POST'&&act==='kb-link'){
   const kid=Number(b.id);
   if(!Number.isInteger(kid)||kid<=0)return fail(res,400,'Fiche invalide.');
   const want=[...new Set((Array.isArray(b.macro_ids)?b.macro_ids:[]).map(Number))]
    .filter(n=>Number.isInteger(n)&&n>0).slice(0,KB_LINKS_MAX);
   const fiche=(await q('select title from kb_entries where id=$1 and service_id=$2',[kid,sv.id])).rows[0];
   if(!fiche)return fail(res,404,'Fiche introuvable.');
   // Seules les macros de cet espace peuvent être liées.
   const ok=want.length?(await q('select id from macros where service_id=$1 and id=any($2::bigint[])',[sv.id,want])).rows.map(r=>r.id):[];
   await tx(async c=>{
    await c.query('delete from macro_kb where kb_id=$1',[kid]);
    for(const mid of ok)await c.query('insert into macro_kb(macro_id,kb_id) values($1,$2)',[mid,kid]);
   });
   await kbEvent(sv.id,fullName(me),`Macros liées à la fiche « ${fiche.title} » : ${ok.length}`);
   return res.json({ok:true});
  }

  // Création de macro : le raccourci est généré par le système à partir du nom.
  if(req.method==='POST'){
   const name=clip(b.name,80),body=clip(b.body,5000);
   if(!name||!body)return fail(res,400,'Le nom et le texte sont obligatoires.');
   const shortcut=await uniqueShortcut(sv.id,name);
   const r=(await q('insert into macros(service_id,name,body,active,shortcut) values($1,$2,$3,true,$4) returning id',[sv.id,name,body,shortcut])).rows[0];
   return res.json({ok:true,id:r.id,shortcut});
  }

  if(!Number.isInteger(id)||id<=0)return fail(res,400,'Macro invalide.');
  const m=(await q('select * from macros where id=$1 and service_id=$2',[id,sv.id])).rows[0];
  if(!m)return fail(res,404,'Macro introuvable.');

  // Modification : le raccourci reste fixe, pour ne pas casser les habitudes de l’équipe.
  if(req.method==='PATCH'){
   const name=b.name!==undefined?clip(b.name,80):m.name;
   const body=b.body!==undefined?clip(b.body,5000):m.body;
   if(!name||!body)return fail(res,400,'Le nom et le texte sont obligatoires.');
   const active=b.active!==undefined?!!b.active:m.active;
   await q('update macros set name=$2,body=$3,active=$4 where id=$1',[id,name,body,active]);
   return res.json({ok:true});
  }

  if(req.method==='DELETE'){
   await tx(async c=>{
    await c.query('update tickets set macro_id=null where service_id=$1 and macro_id=$2',[sv.id,id]);
    await c.query('delete from macros where id=$1',[id]);
   });
   return res.json({ok:true});
  }

  return res.status(405).end();
 }catch(e){console.error(e);res.status(500).json({error:'Erreur serveur'})}
}
