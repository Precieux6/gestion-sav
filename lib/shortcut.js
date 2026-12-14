// Raccourcis de macros : générés par le système à partir du nom. Même règle que public/js/macros.js.
import {q} from './db.js';

const STOP=new Set(['de','du','des','la','le','les','l','d','un','une','et','en','au','aux','a','dans','sur','pour','par','avec','ou','sans','ce','cette','qui','que']);
const nrm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

// Deux mots significatifs au plus, en minuscules, sans accents, 20 caractères au maximum.
export function baseShortcut(name){
 const words=nrm(name).split(/[^a-z0-9]+/).filter(w=>w&&!STOP.has(w));
 let s=words.slice(0,2).join('-')||'macro';
 if(!/^[a-z]/.test(s))s='m-'+s;
 s=s.slice(0,20).replace(/-+$/,'');
 return s.length<2?'macro':s;
}

// Ajoute -2, -3… en cas de doublon dans l’espace. exceptId permet d’ignorer une macro donnée.
export async function uniqueShortcut(sid,name,exceptId=null){
 const base=baseShortcut(name);
 const taken=new Set((await q(
  'select shortcut from macros where service_id=$1 and shortcut is not null and ($2::bigint is null or id<>$2::bigint)',
  [sid,exceptId])).rows.map(r=>r.shortcut));
 if(!taken.has(base))return base;
 for(let i=2;i<100;i++){
  const suf='-'+i,cand=base.slice(0,20-suf.length).replace(/-+$/,'')+suf;
  if(!taken.has(cand))return cand;
 }
 return null;
}

// Les macros créées avant les raccourcis reçoivent le leur à la première consultation de la page.
export async function ensureShortcuts(sid){
 const rows=(await q('select id,name from macros where service_id=$1 and shortcut is null order by id',[sid])).rows;
 for(const r of rows){
  const sc=await uniqueShortcut(sid,r.name);
  await q('update macros set shortcut=$2 where id=$1',[r.id,sc]);
 }
}
