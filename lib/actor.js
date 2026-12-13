import {q} from './db.js';
import {need} from './auth.js';

// Session commune aux routes de l’espace : compte vérifié, non retiré, espace actif.
export async function session(req,res){
 const j=need(req,res);if(!j)return null;
 const me=(await q('select id,name,surname,role,service_id,absent,absent_msg,created_at from users where id=$1 and verified=true and removed_at is null',[j.id])).rows[0];
 if(!me){res.status(401).json({error:'Compte retiré ou introuvable.'});return null}
 const sv=(await q('select * from services where id=$1',[me.service_id])).rows[0];
 if(!sv||sv.status!=='active'){res.status(403).json({error:'Espace suspendu.'});return null}
 return {me,sv};
}
export const fullName=r=>[r?.name,r?.surname].filter(Boolean).join(' ');
