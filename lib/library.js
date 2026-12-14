// Bibliothèque de liens et de données : lecture d’un fichier (Excel, CSV, Word, PDF, texte),
// extraction « nom : valeur » sans IA, et remplacement des marqueurs [nom] dans les macros.
import {q} from './db.js';
import mammoth from 'mammoth';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import readXlsxFile from 'read-excel-file/node';

// Clé normalisée : sans accents, minuscules, espaces simples. Identique côté interface.
export const nrm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();

const LINE=/^\s*([^:|=]{2,60}?)\s*[:|=]\s*(.+?)\s*$/;
const SKIP_KEY=/^(https?|ftp)$/i;
const HEAD_KEY=/^(cl[ée]|nom|key|libell[ée]|label|lien|valeur|value)$/i;

function fromLines(text){
 const out=[];
 for(const raw of String(text).split(/\r?\n/)){
  const m=raw.match(LINE);
  if(!m||SKIP_KEY.test(m[1].trim()))continue;
  out.push({key:m[1].trim(),value:m[2].trim()});
 }
 return out;
}

function fromCsv(text){
 const out=[];
 for(const raw of text.split(/\r?\n/)){
  if(!raw.trim())continue;
  const sep=[';',','].map(s=>[s,raw.indexOf(s)]).filter(([,i])=>i>0).sort((a,b)=>a[1]-b[1])[0];
  if(!sep){const m=raw.match(LINE);if(m&&!SKIP_KEY.test(m[1].trim()))out.push({key:m[1].trim(),value:m[2].trim()});continue}
  const k=raw.slice(0,sep[1]).replace(/^"|"$/g,'').trim(),v=raw.slice(sep[1]+1).replace(/^"|"$/g,'').trim();
  if(k&&v&&!HEAD_KEY.test(k))out.push({key:k,value:v});
 }
 return out;
}

async function fromSheet(buf){
 const rows=await readXlsxFile(buf);
 const out=[];
 for(const r of rows){
  const k=String(r[0]??'').trim(),v=String(r[1]??'').trim();
  if(!k||!v||HEAD_KEY.test(k))continue;
  out.push({key:k,value:v});
 }
 return out;
}

// Lit le fichier et renvoie des éléments dédoublonnés (la dernière occurrence l’emporte).
export async function parseFile(name,buf){
 const ext=(String(name).toLowerCase().match(/\.([a-z0-9]+)$/)||[])[1]||'';
 let items;
 if(ext==='xlsx')items=await fromSheet(buf);
 else if(ext==='csv')items=fromCsv(buf.toString('utf8'));
 else if(ext==='docx')items=fromLines((await mammoth.extractRawText({buffer:buf})).value);
 else if(ext==='pdf')items=fromLines((await pdf(buf)).text);
 else if(ext==='txt'||ext==='md')items=fromLines(buf.toString('utf8'));
 else throw new Error('Format non pris en charge : utilisez .xlsx, .csv, .docx, .pdf, .txt ou .md.');
 const map=new Map();
 for(const it of items){
  const k=nrm(it.key).slice(0,60);
  if(k)map.set(k,{key_norm:k,label:it.key.slice(0,60),value:it.value.slice(0,500)});
 }
 return [...map.values()];
}

export async function saveItems(sid,items,source){
 for(const it of items)await q(
  `insert into library_items(service_id,key_norm,label,value,source) values($1,$2,$3,$4,$5)
   on conflict(service_id,key_norm) do update set label=excluded.label,value=excluded.value,source=excluded.source,created_at=now()`,
  [sid,it.key_norm,it.label,it.value,source]);
 return items.length;
}

// Remplace les marqueurs [nom] connus. Un marqueur sans élément correspondant reste visible : l’envoi est alors bloqué.
export async function fillMarkers(sid,text){
 if(!text||!/\[[^\]]+\]/.test(text))return text;
 const rows=(await q('select key_norm,value from library_items where service_id=$1',[sid])).rows;
 if(!rows.length)return text;
 const map=new Map(rows.map(r=>[r.key_norm,r.value]));
 return text.replace(/\[([^\]]+)\]/g,(m0,k)=>map.has(nrm(k))?map.get(nrm(k)):m0);
}
