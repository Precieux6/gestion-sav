// Indicateurs de période, partagés entre le tableau de bord (api/admin.js) et le rapport hebdomadaire (api/cron.js).
// Les semaines commencent le lundi, dans le fuseau REPORT_TZ. Aucun contenu de message n’est lu ici.
import {q} from './db.js';

export const TZ=()=>process.env.REPORT_TZ||'Africa/Porto-Novo';
const DAY=864e5;
const WD={Mon:0,Tue:1,Wed:2,Thu:3,Fri:4,Sat:5,Sun:6};

// Composantes d’un instant, vues depuis le fuseau.
function parts(date,tz){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:tz,year:'numeric',month:'numeric',day:'numeric',
  weekday:'short',hour:'numeric',minute:'numeric',second:'numeric',hourCycle:'h23'}).formatToParts(date).map(x=>[x.type,x.value]));
 return {y:+p.year,m:+p.month,d:+p.day,wd:WD[p.weekday],h:+p.hour,mi:+p.minute,s:+p.second};
}
// Décalage du fuseau à cet instant, en millisecondes.
function offset(date,tz){
 const p=parts(date,tz);
 return Date.UTC(p.y,p.m-1,p.d,p.h,p.mi,p.s)-Math.floor(date.getTime()/1000)*1000;
}
// Instant de minuit, dans le fuseau, pour un jour civil donné.
function midnight(y,m,d,tz){
 const guess=new Date(Date.UTC(y,m-1,d));
 return new Date(guess.getTime()-offset(guess,tz));
}

// Lundi 00 h, dans le fuseau, de la semaine qui contient la date donnée.
export function mondayOf(now,tz=TZ()){
 const p=parts(now,tz);
 const day=new Date(Date.UTC(p.y,p.m-1,p.d-p.wd));
 return midnight(day.getUTCFullYear(),day.getUTCMonth()+1,day.getUTCDate(),tz);
}

// Deux périodes comparées, de même durée.
// week : semaine en cours jusqu’à maintenant, comparée à la même durée de la semaine précédente.
// rolling : 7 derniers jours, comparés aux 7 jours d’avant.
// lastweek : semaine civile complète précédente, comparée à celle d’avant (rapport du lundi).
export function periodsFor(mode,now=new Date(),tz=TZ()){
 if(mode==='rolling')return {
  cur:{from:new Date(now-7*DAY),to:now},
  prev:{from:new Date(now-14*DAY),to:new Date(now-7*DAY)}};
 if(mode==='lastweek'){
  const mon=mondayOf(now,tz);
  return {cur:{from:new Date(mon-7*DAY),to:mon},prev:{from:new Date(mon-14*DAY),to:new Date(mon-7*DAY)}};
 }
 const mon=mondayOf(now,tz),prevMon=new Date(mon-7*DAY);
 return {cur:{from:mon,to:now},prev:{from:prevMon,to:new Date(prevMon.getTime()+(now-mon))}};
}

// Indicateurs bruts d’une période [from, to[.
export async function indicators(sid,from,to){
 const [recv,res,rep]=await Promise.all([
  q('select count(*)::int n from tickets where service_id=$1 and created_at>=$2 and created_at<$3',[sid,from,to]),
  q("select count(*)::int n from tickets where service_id=$1 and status='Résolu' and resolved_at>=$2 and resolved_at<$3",[sid,from,to]),
  q(`select count(*)::int n,
      round(avg(extract(epoch from (t.first_reply_at-t.created_at))/3600)::numeric,1) h,
      (count(*) filter (where not exists(select 1 from corrections c where c.ticket_id=t.id)))::int unchanged
     from tickets t where t.service_id=$1 and t.first_reply_at>=$2 and t.first_reply_at<$3`,[sid,from,to])
 ]);
 const r=rep.rows[0];
 return {
  received:recv.rows[0].n,
  resolved:res.rows[0].n,
  replied:r.n,
  delay_h:r.h==null?null:Number(r.h),
  unchanged_pct:r.n?Math.round(r.unchanged/r.n*100):null
 };
}

// Indicateurs suivis, avec le sens de « mieux » : up = une hausse est favorable, down = une baisse, null = neutre.
export const METRICS=[
 {k:'received',label:'Tickets reçus',unit:'',good:null},
 {k:'resolved',label:'Tickets résolus',unit:'',good:'up'},
 {k:'delay_h',label:'Délai moyen de première réponse',unit:' h',good:'down'},
 {k:'unchanged_pct',label:'Réponses envoyées sans modification',unit:' %',good:'up'}
];

// Marge en deçà de laquelle une variation est jugée stable.
function tolerance(k,prev){
 if(k==='delay_h')return 0.5;
 if(k==='unchanged_pct')return 2;
 return Math.max(1,prev*0.05);
}

// Variation d’un indicateur : direction (hausse, baisse, stable, na) et ton (good, bad, neutral).
export function variation(k,cur,prev){
 if(cur==null||prev==null)return {dir:'na',tone:'neutral',delta:null};
 const delta=Math.round((cur-prev)*10)/10;
 if(Math.abs(cur-prev)<=tolerance(k,prev))return {dir:'stable',tone:'neutral',delta};
 const dir=cur>prev?'up':'down';
 const good=METRICS.find(m=>m.k===k).good;
 const tone=!good?'neutral':(good===dir?'good':'bad');
 return {dir,tone,delta};
}

// Comparaison complète : deux périodes et la variation de chaque indicateur.
export async function compare(sid,mode,now=new Date(),tz=TZ()){
 const p=periodsFor(mode,now,tz);
 const [cur,prev]=await Promise.all([indicators(sid,p.cur.from,p.cur.to),indicators(sid,p.prev.from,p.prev.to)]);
 return {
  mode,
  cur:{from:p.cur.from,to:p.cur.to},
  prev:{from:p.prev.from,to:p.prev.to},
  metrics:METRICS.map(m=>({k:m.k,label:m.label,unit:m.unit,cur:cur[m.k],prev:prev[m.k],...variation(m.k,cur[m.k],prev[m.k])}))
 };
}

// ---------- Tendance par jour (lundi à dimanche) : un point par jour, deux semaines. Aucun contenu de message. ----------
const dayKey=(date,tz)=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);

// Une semaine de sept jours, à partir du lundi donné. Les jours postérieurs à todayKey ne sont pas renseignés.
async function weekDaily(sid,start,tz,todayKey){
 const end=new Date(start.getTime()+7*DAY);
 const days=[...Array(7).keys()].map(i=>dayKey(new Date(start.getTime()+i*DAY+12*3600e3),tz));
 const [recv,res,rep]=await Promise.all([
  q(`select to_char(created_at at time zone $4,'YYYY-MM-DD') d,count(*)::int n
     from tickets where service_id=$1 and created_at>=$2 and created_at<$3 group by d`,[sid,start,end,tz]),
  q(`select to_char(resolved_at at time zone $4,'YYYY-MM-DD') d,count(*)::int n
     from tickets where service_id=$1 and status='Résolu' and resolved_at>=$2 and resolved_at<$3 group by d`,[sid,start,end,tz]),
  q(`select to_char(t.first_reply_at at time zone $4,'YYYY-MM-DD') d,
      round(avg(extract(epoch from (t.first_reply_at-t.created_at))/3600)::numeric,1) h,
      count(*)::int n,
      (count(*) filter (where not exists(select 1 from corrections c where c.ticket_id=t.id)))::int unchanged
     from tickets t where t.service_id=$1 and t.first_reply_at>=$2 and t.first_reply_at<$3 group by d`,[sid,start,end,tz])
 ]);
 const R=new Map(recv.rows.map(r=>[r.d,r])),S=new Map(res.rows.map(r=>[r.d,r])),P=new Map(rep.rows.map(r=>[r.d,r]));
 const future=k=>todayKey&&k>todayKey;
 const series={received:[],resolved:[],delay_h:[],unchanged_pct:[]};
 for(const k of days){
  const f=future(k),p=P.get(k);
  series.received.push(f?null:(R.get(k)?.n??0));
  series.resolved.push(f?null:(S.get(k)?.n??0));
  series.delay_h.push(f||!p?null:Number(p.h));
  series.unchanged_pct.push(f||!p?null:Math.round(p.unchanged/p.n*100));
 }
 return {days,series};
}

// Semaine en cours (jusqu’à aujourd’hui) et semaine précédente complète.
export async function weeklyDaily(sid,now=new Date(),tz=TZ()){
 const cur=mondayOf(now,tz),prev=new Date(cur.getTime()-7*DAY);
 const today=dayKey(now,tz);
 const [c,p]=await Promise.all([weekDaily(sid,cur,tz,today),weekDaily(sid,prev,tz,null)]);
 return {cur:c,prev:p};
}
