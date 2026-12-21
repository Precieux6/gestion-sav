import {q,tx} from './db.js';
import {session,fullName} from './actor.js';
import {baseShortcut} from './shortcut.js';
import {nrm} from './library.js';

// Sauvegarde et import des macros, de la base de connaissances et de la bibliothèque (propriétaire).
// Ne sont pas inclus : documents de référence, tickets, corrections, membres, réglages et clés.
// L’import ne supprime jamais rien. Les éléments de même nom sont mis à jour, les autres sont créés.
// Un essai (dry) exécute tout dans une transaction annulée : le résultat exact est affiché avant confirmation.

const FORMAT='sav-macros', VERSION=1;
const MAX_MACROS=300, MAX_LIB=2000, KB_MAX=150;
const FIELDS=['case_desc','replies','senders','pitfalls','positioning'];
const DRY=Symbol('dry');

const clip=(s,n)=>String(s??'').trim().slice(0,n);
const fail=(res,c,error)=>res.status(c).json({error});

async function exportAll(sv,me,res){
 const macros=(await q('select name,body,active,shortcut from macros where service_id=$1 order by lower(name)',[sv.id])).rows;
 const kb=(await q('select id,title,case_desc,replies,senders,pitfalls,positioning from kb_entries where service_id=$1 order by lower(title)',[sv.id])).rows;
 const links=(await q(`select mk.kb_id,m.name from macro_kb mk
   join macros m on m.id=mk.macro_id join kb_entries k on k.id=mk.kb_id
   where k.service_id=$1`,[sv.id])).rows;
 const byKb=new Map();
 for(const l of links){
  if(!byKb.has(l.kb_id))byKb.set(l.kb_id,[]);
  byKb.get(l.kb_id).push(l.name);
 }
 const library=(await q('select label,value from library_items where service_id=$1 order by label',[sv.id])).rows;
 const doc={
  format:FORMAT,version:VERSION,exported_at:new Date().toISOString(),
  macros:macros.map(m=>({name:m.name,body:m.body,active:m.active,shortcut:m.shortcut||null})),
  kb:kb.map(k=>({
   title:k.title,case_desc:k.case_desc,replies:k.replies,senders:k.senders,
   pitfalls:k.pitfalls,positioning:k.positioning,macros:byKb.get(k.id)||[]})),
  library:library.map(l=>({label:l.label,value:l.value}))
 };
 await q('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',
  [sv.id,fullName(me),'Export des macros et de la base de connaissances']);
 res.setHeader('Content-Disposition',`attachment; filename="sav-macros-${new Date().toISOString().slice(0,10)}.json"`);
 return res.json(doc);
}

// Vérifie la structure du fichier avant toute lecture détaillée.
function problemOf(doc){
 if(!doc||typeof doc!=='object'||Array.isArray(doc))return 'Fichier invalide.';
 if(doc.format!==FORMAT||doc.version!==VERSION)return 'Ce fichier n’est pas une sauvegarde de macros reconnue par la plateforme.';
 for(const k of ['macros','kb','library']){
  if(doc[k]!==undefined&&!Array.isArray(doc[k]))return `Le champ « ${k} » doit être une liste.`;
 }
 if((doc.macros||[]).length>MAX_MACROS)return `${MAX_MACROS} macros maximum par fichier.`;
 if((doc.library||[]).length>MAX_LIB)return `${MAX_LIB} éléments de bibliothèque maximum par fichier.`;
 return null;
}

// Raccourci unique dans l’espace, calculé comme pour une création de macro (suffixes -2, -3…).
function shortcutFor(name,taken){
 const base=baseShortcut(name);
 if(!taken.has(base))return base;
 for(let i=2;i<100;i++){
  const suf='-'+i;
  const cand=base.slice(0,20-suf.length).replace(/-+$/,'')+suf;
  if(!taken.has(cand))return cand;
 }
 return null;
}

async function importAll(req,res,sv,me){
 const b=req.body||{};
 const problem=problemOf(b.data);
 if(problem)return fail(res,400,problem);
 const doc=b.data,dry=!!b.dry;
 const macros=doc.macros||[],kb=doc.kb||[],library=doc.library||[];
 const counts={macros_created:0,macros_updated:0,kb_created:0,kb_updated:0,links:0,library:0};
 const skipped=[];

 try{
  await tx(async c=>{
   // Macros : même nom (casse ignorée) = mise à jour du texte ; sinon création avec un raccourci libre.
   const existing=(await c.query('select id,name,shortcut from macros where service_id=$1',[sv.id])).rows;
   const byName=new Map(existing.map(r=>[r.name.toLowerCase(),{id:r.id,name:r.name}]));
   const taken=new Set(existing.filter(r=>r.shortcut).map(r=>r.shortcut));
   for(const m of macros){
    const name=clip(m.name,80),body=clip(m.body,5000);
    if(!name||!body){skipped.push('Une macro sans nom ou sans texte a été ignorée.');continue}
    const key=name.toLowerCase();
    const hit=byName.get(key);
    if(hit){
     await c.query('update macros set body=$2 where id=$1',[hit.id,body]);
     counts.macros_updated++;
    }else{
     const sc=shortcutFor(name,taken);
     if(sc)taken.add(sc);
     const r=await c.query(
      'insert into macros(service_id,name,body,active,shortcut) values($1,$2,$3,$4,$5) returning id',
      [sv.id,name,body,m.active!==false,sc]);
     byName.set(key,{id:r.rows[0].id,name});
     counts.macros_created++;
    }
   }

   // Fiches : même titre = mise à jour ; sinon création, dans la limite de KB_MAX.
   const kbRows=(await c.query('select id,title from kb_entries where service_id=$1',[sv.id])).rows;
   const kbByTitle=new Map(kbRows.map(r=>[r.title.toLowerCase(),r.id]));
   let kbTotal=kbRows.length;
   for(const k of kb){
    const title=clip(k.title,120);
    if(!title){skipped.push('Une fiche sans titre a été ignorée.');continue}
    const vals=FIELDS.map(f=>clip(k[f],4000));
    let kid=kbByTitle.get(title.toLowerCase());
    if(kid){
     await c.query(
      'update kb_entries set case_desc=$2,replies=$3,senders=$4,pitfalls=$5,positioning=$6,updated_at=now() where id=$1',
      [kid,...vals]);
     counts.kb_updated++;
    }else{
     if(kbTotal>=KB_MAX){skipped.push(`Limite de ${KB_MAX} fiches atteinte : « ${title} » non importée.`);continue}
     const r=await c.query(
      'insert into kb_entries(service_id,title,case_desc,replies,senders,pitfalls,positioning) values($1,$2,$3,$4,$5,$6,$7) returning id',
      [sv.id,title,...vals]);
     kid=r.rows[0].id;
     kbByTitle.set(title.toLowerCase(),kid);
     kbTotal++;
     counts.kb_created++;
    }

    // Liens : la liste de la fiche est remplacée par celle du fichier (macros existantes ou importées).
    const ids=[];
    for(const n of (Array.isArray(k.macros)?k.macros:[])){
     const hit=byName.get(String(n).toLowerCase());
     if(hit)ids.push(hit.id);
     else skipped.push(`Lien ignoré : la macro « ${clip(n,80)} » n’existe pas dans cet espace.`);
    }
    await c.query('delete from macro_kb where kb_id=$1',[kid]);
    for(const mid of [...new Set(ids)]){
     await c.query('insert into macro_kb(macro_id,kb_id) values($1,$2) on conflict do nothing',[mid,kid]);
     counts.links++;
    }
   }

   // Bibliothèque : même clé normalisée = mise à jour, comme à l’import d’un fichier.
   for(const l of library){
    const label=clip(l.label,60),value=clip(l.value,500),key=nrm(label).slice(0,60);
    if(!key||!value)continue;
    await c.query(
     `insert into library_items(service_id,key_norm,label,value,source) values($1,$2,$3,$4,'import')
      on conflict(service_id,key_norm) do update set label=excluded.label,value=excluded.value,source='import',created_at=now()`,
     [sv.id,key,label,value]);
    counts.library++;
   }

   if(dry)throw DRY;
   await c.query('insert into events(service_id,ticket_id,actor,label) values($1,null,$2,$3)',
    [sv.id,fullName(me),`Import de macros : ${counts.macros_created} créée(s), ${counts.macros_updated} mise(s) à jour, ${counts.kb_created+counts.kb_updated} fiche(s)`]);
  });
 }catch(e){
  if(e!==DRY)throw e;
 }
 return res.json({ok:true,dry,counts,skipped:[...new Set(skipped)].slice(0,50)});
}

export default async function h(req,res){
 try{
  const s=await session(req,res);if(!s)return;
  const {me,sv}=s;
  if(me.role!=='owner')return fail(res,403,'Réservé au propriétaire.');
  const act=String(req.query.action||'');
  if(req.method==='GET'&&act==='export')return exportAll(sv,me,res);
  if(req.method==='POST'&&act==='import')return importAll(req,res,sv,me);
  return fail(res,400,'Action inconnue.');
 }catch(e){
  console.error('transfert',e);
  res.status(500).json({error:'Erreur serveur'});
 }
}
