// Correspondance entre un message entrant et les macros de l’équipe. Déterministe, sans IA.
// Une macro est retenue si son nom, son raccourci et les fiches de connaissances liées apparaissent
// de façon assez nette dans l’objet et le début du message. Le brouillon reste toujours relu par l’agent.
import {q} from './db.js';

const STOP=new Set(['pour','dans','avec','sans','vous','votre','vos','nous','notre','nos','les','des','une','est','sur','que','qui','pas','mon','ma','mes','son','ses','leur','aux','par','plus','tout','tous','cette','ce','cet','ces','qui','quoi','bonjour','merci','svp','aussi','bien','elle','ils','elles','vers','chez','entre','depuis','pendant','comme','mais','donc','très']);

// Texte normalisé : sans accents, en minuscules.
export const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
// Mots significatifs : au moins 4 lettres, hors mots vides.
const tokens=s=>norm(s).split(/[^a-z0-9]+/).filter(w=>w.length>=4&&!STOP.has(w));

// Renvoie {id,name,body} de la macro la plus proche du message, ou null si aucune ne correspond nettement.
export async function findMacro(sid,subject,text){
 const msg=new Set(tokens(`${subject||''} ${String(text||'').slice(0,600)}`));
 if(msg.size===0)return null;
 const rows=(await q(`select m.id,m.name,m.body,m.shortcut,
    coalesce(string_agg(k.title||' '||k.case_desc,' '),'') sig
   from macros m
   left join macro_kb mk on mk.macro_id=m.id
   left join kb_entries k on k.id=mk.kb_id
   where m.service_id=$1 and m.active=true
   group by m.id`,[sid])).rows;

 let best=null,bestScore=0;
 for(const r of rows){
  const nameT=new Set([...tokens(r.name),...tokens(String(r.shortcut||'').replace(/-/g,' '))]);
  const kbT=new Set(tokens(r.sig));
  for(const t of nameT)kbT.delete(t);
  let hn=0,hk=0;
  for(const t of nameT)if(msg.has(t))hn++;
  for(const t of kbT)if(msg.has(t))hk++;
  // Règles : deux mots du nom, ou un mot unique assez long, ou un mot du nom accompagné de deux mots de la fiche,
  // ou trois mots de la fiche seuls.
  const single=nameT.size===1&&[...nameT][0].length>=6;
  const ok=hn>=2||(hn>=1&&single)||(hn>=1&&hk>=2)||hk>=3;
  const score=hn*2+hk;
  if(ok&&score>bestScore){best=r;bestScore=score}
 }
 return best?{id:Number(best.id),name:best.name,body:best.body}:null;
}

// Référence pour l’IA : les macros approuvées de l’équipe, pour qu’elle rédige dans le même esprit.
export async function macroReference(sid){
 const rows=(await q('select name,body from macros where service_id=$1 and active=true order by name limit 120',[sid])).rows;
 return rows.map(r=>`## ${r.name}\n${r.body}`).join('\n\n').slice(0,20000);
}
