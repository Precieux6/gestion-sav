// Variables des macros côté navigateur (raccourcis « / »). Même règle que lib/variables.js.
const RE=/\{(p|date|categorie|numero_ticket)\}/g;

export function fillVars(body,t={},who=''){
 const values={
  p:who,
  date:new Intl.DateTimeFormat('fr-FR',{day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date()),
  categorie:t.category||'',
  numero_ticket:t.number==null?'':String(t.number)
 };
 return String(body??'').replace(RE,(m,k)=>values[k]);
}
