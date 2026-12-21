// Variables des macros, remplacées au moment où le brouillon est créé.
// {p} : nom ou prénom du client · {date} : date du jour · {categorie} : catégorie du ticket · {numero_ticket} : numéro du ticket.
// Une variable inconnue reste telle quelle dans le texte : rien n’est inventé.

const TZ=()=>process.env.REPORT_TZ||'Africa/Porto-Novo';
const RE=/\{(p|date|categorie|numero_ticket)\}/g;

export const VARIABLES=['p','date','categorie','numero_ticket'];

// Date du jour au format français (JJ/MM/AAAA), dans le fuseau de l’espace.
export function dateLabel(date=new Date(),tz=TZ()){
 return new Intl.DateTimeFormat('fr-FR',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:tz}).format(date);
}

// t : ticket (catégorie et numéro). who : nom affiché pour {p}.
export function fillVariables(body,t,{who='',date=new Date()}={}){
 const values={
  p:who,
  date:dateLabel(date),
  categorie:t?.category||'',
  numero_ticket:t?.number==null?'':String(t.number)
 };
 return String(body??'').replace(RE,(m,k)=>values[k]);
}
