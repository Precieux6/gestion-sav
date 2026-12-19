// Recherche rapide (palette Ctrl+K). Règle : aucun contenu de message n’est lu ni renvoyé.
// Un ticket sensible n’apparaît que par son numéro : ni nom, ni adresse, ni objet (comme dans les exports).
// Les clients sensibles sont exclus de la recherche par adresse.
import {q} from './db.js';

const LIMIT=5;
// Échappement des caractères spéciaux de LIKE, pour qu’une saisie comme « 100% » ne serve pas de joker.
const like=s=>'%'+s.replace(/[\\%_]/g,m=>'\\'+m)+'%';

export async function paletteSearch(sv,raw){
 const term=String(raw??'').replace(/\s+/g,' ').trim().slice(0,80);
 if(term.length<2)return {tickets:[],clients:[],macros:[]};
 const pat=like(term);
 // Saisie numérique (« 12 » ou « #12 ») : recherche aussi par numéro de ticket, y compris pour un ticket sensible.
 const num=/^#?(\d{1,9})$/.exec(term);
 const n=num?Number(num[1]):null;

 const [tk,cl,mc]=await Promise.all([
  q(`select t.id,t.number,t.customer_name,t.customer_email,t.subject,t.status,t.sensitive
     from tickets t where t.service_id=$1 and (
       ($2::int is not null and t.number=$2)
       or (not t.sensitive and (t.customer_name ilike $3 or t.customer_email ilike $3 or t.subject ilike $3)))
     order by t.updated_at desc limit ${LIMIT}`,[sv.id,n,pat]),
  q(`select lower(t.customer_email) email,max(t.customer_name) name
     from tickets t where t.service_id=$1 and not t.sensitive
       and (t.customer_name ilike $2 or t.customer_email ilike $2)
     group by lower(t.customer_email) order by max(t.updated_at) desc limit ${LIMIT}`,[sv.id,pat]),
  q(`select id,name,shortcut from macros where service_id=$1 and active=true
     and (name ilike $2 or shortcut ilike $2) order by name limit ${LIMIT}`,[sv.id,pat])
 ]);

 return {
  tickets:tk.rows.map(r=>r.sensitive
   ?{id:Number(r.id),number:r.number,sensitive:true}
   :{id:Number(r.id),number:r.number,sensitive:false,customer_name:r.customer_name||'',
     customer_email:r.customer_email,subject:r.subject||'',status:r.status}),
  clients:cl.rows.map(r=>({email:r.email,name:r.name||''})),
  // Le corps de la macro n’est jamais renvoyé : seulement son nom et son raccourci.
  macros:mc.rows.map(r=>({id:Number(r.id),name:r.name,shortcut:r.shortcut||''}))
 };
}
