import {q,tx} from '../lib/db.js';
import {notify} from '../lib/notify.js';
import {sendSystem} from '../lib/mail.js';
import {storageEnabled,newKey,putBytes,deleteBytes} from '../lib/storage.js';
import {flushDue} from '../lib/outbox.js';
import {compare,mondayOf,TZ} from '../lib/metrics.js';
import {dueSurveys,sendSurvey} from '../lib/survey.js';

const CLOSED=['Envoyé','Résolu'];
const name=u=>[u.name,u.surname].filter(Boolean).join(' ');
const dropKeys=keys=>Promise.all(keys.map(k=>deleteBytes(k).catch(e=>console.error('r2',e.message))));
const frDate=s=>String(s).split('-').reverse().join('/');

// Messages programmés dont l’échéance est dépassée (fermeture du navigateur, téléphone en veille) : envoi de secours.
async function sendOverdue(sv){
 return flushDue(sv);
}

// Absences acceptées : chaque période prend effet le premier jour, et se termine au jour du retour.
// Idempotent : une période n’est activée et levée qu’une fois. La levée ne touche que l’absence posée par la demande.
async function absenceSchedule(sv){
 const today=new Date().toLocaleDateString('en-CA',{timeZone:TZ()});
 let changed=0;

 const starting=(await q(`select r.id,r.user_id,r.return_time,to_char(r.return_date,'YYYY-MM-DD') rd
  from absence_requests r join users u on u.id=r.user_id
  where r.service_id=$1 and r.status='accepted' and r.activated_at is null
   and r.start_date<=$2::date and r.return_date>$2::date and u.verified and u.removed_at is null`,[sv.id,today])).rows;
 for(const r of starting){
  await tx(async c=>{
   await c.query('update users set absent=true,absent_msg=$2,absent_since=now(),absent_alerted=false where id=$1',
    [r.user_id,`Absent jusqu’au ${frDate(r.rd)} à ${r.return_time}`]);
   await c.query('update absence_requests set activated_at=now() where id=$1',[r.id]);
   await c.query("insert into events(service_id,ticket_id,actor,label) values($1,null,'Système',$2)",
    [sv.id,'Absence acceptée prise en compte']);
  });
  changed++;
 }

 const ending=(await q(`select r.id,r.user_id,r.return_time,to_char(r.return_date,'YYYY-MM-DD') rd
  from absence_requests r
  where r.service_id=$1 and r.status='accepted' and r.activated_at is not null
   and r.released_at is null and r.return_date<=$2::date`,[sv.id,today])).rows;
 for(const r of ending){
  await tx(async c=>{
   await c.query("update users set absent=false,absent_msg='',absent_since=null,absent_alerted=false where id=$1 and absent_msg=$2",
    [r.user_id,`Absent jusqu’au ${frDate(r.rd)} à ${r.return_time}`]);
   await c.query('update absence_requests set released_at=now() where id=$1',[r.id]);
   await c.query("insert into events(service_id,ticket_id,actor,label) values($1,null,'Système',$2)",
    [sv.id,'Fin d’absence acceptée : statut disponible rétabli']);
  });
  changed++;
 }
 return changed;
}

// Ticket en retard : dernier message client plus ancien que le délai. Une seule alerte par message client.
async function lateAlerts(sv){
 const rows=(await q(`select t.id,t.number,t.category from tickets t join messages m on m.ticket_id=t.id and m.direction='in'
  where t.service_id=$1 and t.status<>all($2::text[])
  group by t.id,t.number,t.category
  having max(m.created_at)<now()-make_interval(hours=>$3::int)
   and not exists(select 1 from events e where e.ticket_id=t.id and e.label=$4 and e.created_at>max(m.created_at))`,
  [sv.id,CLOSED,sv.alert_hours,'Alerte de retard envoyée'])).rows;
 for(const t of rows){
  await notify(sv,'late',{scope:'owner',subject:`Ticket en retard #${t.number}`,
   lines:[`Le ticket #${t.number} (${t.category}) attend une réponse depuis plus de ${sv.alert_hours} h.`]});
  await q("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",[sv.id,t.id,'Alerte de retard envoyée']);
 }
 return rows.length;
}

// Agent absent depuis plus longtemps que le délai : ses tickets ouverts reviennent au propriétaire.
async function reassignAbsent(sv){
 if(!sv.reassign_hours)return 0;
 const owner=(await q("select id from users where service_id=$1 and role='owner' and verified=true and removed_at is null and absent=false limit 1",[sv.id])).rows[0];
 if(!owner)return 0;
 const absent=(await q(`select id,name,surname from users where service_id=$1 and role='agent' and absent=true and removed_at is null
  and absent_since<now()-make_interval(hours=>$2::int)`,[sv.id,sv.reassign_hours])).rows;
 let total=0;
 for(const a of absent){
  const moved=await tx(async c=>{
   const r=(await c.query("update tickets set owner_id=$3,updated_at=now() where service_id=$1 and owner_id=$2 and status<>'Résolu' returning id",[sv.id,a.id,owner.id])).rows;
   for(const t of r)await c.query("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",
    [sv.id,t.id,`Réaffecté automatiquement : absence de ${name(a)}`]);
   return r.length;
  });
  if(moved){
   total+=moved;
   await notify(sv,'absent',{scope:'owner',subject:'Tickets réaffectés automatiquement',
    lines:[`${moved} ticket(s) de ${name(a)}, absent(e), ont été réaffectés à vous.`]});
  }
 }
 return total;
}

// Agent absent avec des tickets ouverts : une alerte au propriétaire, une seule par absence.
async function absentAlerts(sv){
 const rows=(await q(`select u.id,u.name,u.surname,count(t.id)::int open from users u
  join tickets t on t.owner_id=u.id and t.status<>'Résolu'
  where u.service_id=$1 and u.absent=true and u.absent_alerted=false and u.removed_at is null
  group by u.id,u.name,u.surname`,[sv.id])).rows;
 for(const a of rows){
  await notify(sv,'absent',{scope:'owner',subject:'Agent absent avec tickets en attente',
   lines:[`${name(a)} est absent(e) avec ${a.open} ticket(s) en attente.`,'Vous pouvez les reprendre depuis la section Disponibilité.']});
  await q('update users set absent_alerted=true where id=$1',[a.id]);
 }
 return rows.length;
}

// Rapport hebdomadaire au propriétaire : le lundi, à partir de 8 h, une fois par semaine civile et par espace.
// Il compare la semaine précédente (lundi à dimanche) à celle d’avant. Aucun contenu de message.
function reportDue(){
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:TZ(),weekday:'short',hour:'numeric',hourCycle:'h23'}).formatToParts(new Date());
 const wd=parts.find(p=>p.type==='weekday')?.value;
 const hr=Number(parts.find(p=>p.type==='hour')?.value);
 return wd==='Mon'&&hr>=8;
}

const TONE_FR={up:'en hausse',down:'en baisse',stable:'stable',na:'pas de comparaison'};
const fmtVal=(m,v)=>v==null?'–':(m.k==='delay_h'?`${v} h`:m.k==='unchanged_pct'?`${v} %`:`${v}`);
const dateFr=d=>new Date(d).toLocaleDateString('fr-FR',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:TZ()});

async function weeklyReport(sv){
 if(!reportDue())return 0;
 const now=new Date(),mon=mondayOf(now,TZ());
 // Une seule fois par semaine civile : l’envoi déjà fait depuis ce lundi bloque les suivants.
 const sent=(await q('select 1 from events where service_id=$1 and label=$2 and created_at>=$3 limit 1',[sv.id,'Rapport hebdomadaire envoyé',mon])).rowCount;
 if(sent)return 0;

 const c=await compare(sv.id,'lastweek',now,TZ());
 const [open,cats]=await Promise.all([
  q("select count(*)::int n from tickets where service_id=$1 and status in ('Nouveau','Brouillon prêt','Transmis à l’administrateur')",[sv.id]),
  q('select category,count(*)::int n from tickets where service_id=$1 and created_at>=$2 and created_at<$3 group by category order by n desc limit 3',[sv.id,c.cur.from,c.cur.to])
 ]);
 const lastDay=new Date(c.cur.to.getTime()-1);
 const lines=[
  `Semaine du ${dateFr(c.cur.from)} au ${dateFr(lastDay)}, comparée à la semaine précédente.`,
  ...c.metrics.map(m=>`${m.label} : ${fmtVal(m,m.cur)} (semaine précédente : ${fmtVal(m,m.prev)}, ${TONE_FR[m.dir]}).`),
  `Tickets en attente de traitement aujourd’hui : ${open.rows[0].n}.`,
  cats.rows.length?`Motifs les plus fréquents : ${cats.rows.map(x=>`${x.category} (${x.n})`).join(', ')}.`:'Aucun motif particulier cette semaine.',
  'Le détail est disponible dans le tableau de bord. Le contenu des messages n’est pas inclus dans ce courriel.'
 ];
 const owners=(await q("select email,name from users where service_id=$1 and role='owner' and verified=true and removed_at is null",[sv.id])).rows;
 for(const o of owners){
  try{await sendSystem(o.email,`[${sv.name}] Rapport hebdomadaire`,`Bonjour ${o.name},\n\n${lines.join('\n')}\n\n— ${sv.name}\nMessage automatique.`)}
  catch(e){console.error('rapport',e.message)}
 }
 await q("insert into events(service_id,ticket_id,actor,label) values($1,null,'Système',$2)",[sv.id,'Rapport hebdomadaire envoyé']);
 return owners.length;
}

// Enquêtes de satisfaction : envoyées au plus 5 minutes après la clôture (passage du cron), seulement si l’option est active.
// Un échec ou une limite d’envoi atteinte reste en attente jusqu’au passage suivant, pendant 24 heures.
async function surveys(sv){
 if(!sv.csat_enabled||!sv.csat_since)return 0;
 let sent=0;
 for(const t of await dueSurveys(sv)){
  const r=await sendSurvey(sv,t);
  if(r.status==='sent'){
   sent++;
   await q("insert into events(service_id,ticket_id,actor,label) values($1,$2,'Système',$3)",[sv.id,t.id,'Enquête de satisfaction envoyée']);
  }
 }
 return sent;
}

// Conservation : seuls les tickets clôturés sont supprimés, après la durée choisie, à partir de leur date de résolution.
// Les fichiers des tickets supprimés sont retirés de R2 après la suppression en base.
async function purgeClosed(sv){
 const keys=(await q(`select a.storage_key from attachments a join tickets t on t.id=a.ticket_id
  where t.service_id=$1 and t.status='Résolu' and a.stored_in='r2'
  and coalesce(t.resolved_at,t.updated_at)<now()-make_interval(months=>$2::int)`,[sv.id,sv.retention_months])).rows.map(r=>r.storage_key);
 const r=await q(`delete from tickets where service_id=$1 and status='Résolu'
  and coalesce(resolved_at,updated_at)<now()-make_interval(months=>$2::int) returning id`,[sv.id,sv.retention_months]);
 await dropKeys(keys);
 return r.rowCount;
}

// Migration progressive : les pièces jointes encore dans la base partent vers R2, par lots de 10 par exécution.
// Une ligne n’est vidée de la base qu’après l’écriture réussie dans R2.
async function migrateAttachments(){
 if(!storageEnabled())return 0;
 const rows=(await q("select id,service_id,mime,data from attachments where stored_in='db' and data is not null order by id limit 10")).rows;
 let n=0;
 for(const r of rows){
  try{
   const key=newKey(r.service_id);
   await putBytes(key,r.data,r.mime);
   await q("update attachments set stored_in='r2',storage_key=$2,data=null where id=$1 and stored_in='db'",[r.id,key]);
   n++;
  }catch(e){console.error('migration',r.id,e.message)}
 }
 return n;
}

// Journal : au-delà de 7 jours, le sujet des messages n’y figure plus ; chaque événement est conservé 12 mois, puis supprimé.
async function journalRetention(){
 await q(`update events set label=regexp_replace(label,'Objet « [^»]* »','Objet « … »')
  where created_at<now()-interval '7 days' and label like '%Objet « %' and label not like '%Objet « … »%'`);
 await q("delete from events where created_at<now()-interval '12 months'");
}

// Nettoyage global, puis suppressions différées de comptes.
// Un propriétaire seul entraîne la dissolution de l’équipe ; sinon seul le compte est supprimé.
async function housekeeping(){
 await q("delete from ignored_mail where created_at<now()-interval '30 days'");
 await q("delete from login_fail where at<now()-interval '1 day'");
 await q("delete from signup_log where at<now()-interval '2 days'");
 await q("delete from email_tokens where expires_at<now()-interval '1 day'");
 // Enquêtes dont le lien a expiré sans réponse : seule la ligne (jeton haché) est retirée.
 await q("delete from surveys where answered_at is null and expires_at<now()-interval '1 day'");
 await journalRetention();

 // Pièces jointes téléversées mais jamais envoyées : objets R2 puis lignes.
 const stale=(await q("select storage_key from attachments where kind='out' and message_id is null and stored_in='r2' and created_at<now()-interval '1 day'")).rows.map(r=>r.storage_key);
 await dropKeys(stale);
 await q("delete from attachments where kind='out' and message_id is null and created_at<now()-interval '1 day'");

 const due=(await q('select id,service_id,role from users where delete_at is not null and delete_at<now()')).rows;
 let n=0;
 for(const u of due){
  if(u.role==='owner'){
   const others=(await q("select 1 from users where service_id=$1 and role='owner' and id<>$2 and removed_at is null and verified=true",[u.service_id,u.id])).rowCount;
   if(!others){
    // Dissolution : les fichiers de l’équipe sont retirés de R2 avant la suppression du service.
    const keys=(await q("select storage_key from attachments where service_id=$1 and stored_in='r2'",[u.service_id])).rows.map(r=>r.storage_key);
    await dropKeys(keys);
    await q('delete from services where id=$1',[u.service_id]);
    n++;
    continue;
   }
  }
  await q('delete from users where id=$1',[u.id]);
  n++;
 }
 return n;
}

export default async function h(req,res){
 const secret=process.env.CRON_SECRET;
 if(!secret||req.headers.authorization!==`Bearer ${secret}`)return res.status(401).end();
 const report={sent_overdue:0,late:0,absences:0,reassigned:0,absent_alerts:0,purged:0,migrated:0,accounts_deleted:0,weekly_reports:0,surveys:0};
 try{
  const services=(await q("select * from services where status='active'")).rows;
  for(const sv of services){
   report.sent_overdue+=await sendOverdue(sv);
   report.late+=await lateAlerts(sv);
   report.absences+=await absenceSchedule(sv);
   report.reassigned+=await reassignAbsent(sv);
   report.absent_alerts+=await absentAlerts(sv);
   report.purged+=await purgeClosed(sv);
   report.weekly_reports+=await weeklyReport(sv);
   report.surveys+=await surveys(sv);
  }
  report.migrated=await migrateAttachments();
  report.accounts_deleted=await housekeeping();
  res.json({ok:true,...report});
 }catch(e){
  console.error(e);
  res.status(500).json({ok:false});
 }
}
