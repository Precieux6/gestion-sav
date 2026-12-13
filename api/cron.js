import {q,tx} from '../lib/db.js';
import {notify} from '../lib/notify.js';
import {storageEnabled,newKey,putBytes,deleteBytes} from '../lib/storage.js';

const CLOSED=['Envoyé','Résolu'];
const name=u=>[u.name,u.surname].filter(Boolean).join(' ');
const dropKeys=keys=>Promise.all(keys.map(k=>deleteBytes(k).catch(e=>console.error('r2',e.message))));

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

// Nettoyage global, puis suppressions différées de comptes.
// Un propriétaire seul entraîne la dissolution de l’équipe ; sinon seul le compte est supprimé.
async function housekeeping(){
 await q("delete from ignored_mail where created_at<now()-interval '30 days'");
 await q("delete from login_fail where at<now()-interval '1 day'");
 await q("delete from signup_log where at<now()-interval '2 days'");
 await q("delete from email_tokens where expires_at<now()-interval '1 day'");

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
 const report={late:0,reassigned:0,absent_alerts:0,purged:0,migrated:0,accounts_deleted:0};
 try{
  const services=(await q("select * from services where status='active'")).rows;
  for(const sv of services){
   report.late+=await lateAlerts(sv);
   report.reassigned+=await reassignAbsent(sv);
   report.absent_alerts+=await absentAlerts(sv);
   report.purged+=await purgeClosed(sv);
  }
  report.migrated=await migrateAttachments();
  report.accounts_deleted=await housekeeping();
  res.json({ok:true,...report});
 }catch(e){
  console.error(e);
  res.status(500).json({ok:false});
 }
}
