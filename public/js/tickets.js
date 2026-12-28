// Tickets : liste paginée (15 par page), archives, fiche, éditeur riche, emojis, pièces jointes, historique du client, envoi programmé (annulable), macros, raccourcis, relances, transfert, régénération du brouillon, brouillon hors ligne, doublons, accusés de lecture.
import {$,esc,fmtDate,S,api,reg,say,load,go,isOwner,toast,TABS,STAT,SEND_DELAY,LB_LINK,openModal,closeModal} from './core.js';
import {avatarSvg} from './avatar.js';
import * as offline from './offline.js';
import {quoteFrame} from './mailview.js';
import {fillVars} from './variables.js';

const EMOJIS=['😀','😊','🙂','😉','😍','🙏','👍','👏','💪','🎉','✅','❌','⚠️','📎','📧','📞','🕐','📅','🔑','🔒','💳','🧾','📄','🎓','🎧','💻','📱','❤️','🌟','☀️','🌿','👋','🤝','😢','😅','🙌'];
const COLORS=['#3B2A20','#B3261E','#E8702A','#2E7D32','#1565C0','#6A1B9A','#7A6252'];
const FMT=[['h','H','Titre'],['bold','<b>B</b>','Gras'],['italic','<em style="font-style:italic;font-family:Georgia,serif">I</em>','Italique'],['underline','<u>U</u>','Souligné'],
['color','<span style="color:var(--or)">A</span>','Couleur du texte'],['ul','• Liste','Liste à puces'],['ol','1. Liste','Liste numérotée'],
['outdent','⇤','Réduire le retrait'],['indent','⇥','Augmenter le retrait'],['quote','“ ”','Citation'],
['code','</>','Code'],['hr','—','Ligne de séparation'],['table','▦','Tableau']]
.map(([k,l,t])=>`<button class="fb" data-a="fx" data-cmd="${k}" title="${t}">${l}</button>`).join('');
const ACCEPT='.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.txt,.csv,.png,.jpg,.jpeg,.gif,.webp';
// Même limite que le serveur : 2,5 Mo par fichier, 8 Mo au total par message, 8 fichiers.
const MAX_FILE=2.5*1024*1024;
const MAX_TOTAL=8*1024*1024;
const MAX_PENDING=8;
// Nombre de tickets par page : doit rester identique à api/tickets.js.
const PAGE_SIZE=15;

// Copies locales des pièces téléversées pendant cette session (id serveur -> {filename, mime, size, blobUrl}).
// Sert uniquement à l'aperçu instantané ; sans copie, l'aperçu passe par le serveur.
// Les blob: sont libérés après envoi réussi, à la suppression d'une pièce, et au changement de ticket.
const LOCAL_ATT=new Map();

// Libère les copies locales : révoque les blob: et vide la table. Ne touche jamais au serveur.
// ids : sous-ensemble à libérer (envoi partiel) ; sinon tout est libéré.
function purgeLocalAtt(ids=null){
 for(const [id,loc] of [...LOCAL_ATT]){
  if(ids&&!ids.includes(id))continue;
  try{URL.revokeObjectURL(loc.blobUrl)}catch{}
  LOCAL_ATT.delete(id);
 }
}

const toHtml=t=>esc(t).replace(/\r?\n/g,'<br>');
const fmtSize=n=>n<1024?n+' o':n<1048576?Math.round(n/1024)+' Ko':(n/1048576).toFixed(1)+' Mo';
const monthName=d=>new Date(d).toLocaleDateString('fr-FR',{month:'long',year:'numeric',timeZone:'UTC'});
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
const ymLabel=ym=>{const [y,m]=ym.split('-');return cap(monthName(Date.UTC(+y,+m-1,1)))};
const readB64=f=>new Promise((ok,ko)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=()=>ko(new Error('Lecture du fichier impossible.'));r.readAsDataURL(f)});
const hhmm=iso=>new Date(iso).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
// Âge d’un ticket : « 35 min », « 2 h », « 3 j ».
const depuis=iso=>{
 const m=Math.max(0,Math.round((Date.now()-new Date(iso).getTime())/60000));
 if(m<60)return `${m} min`;
 const h=Math.round(m/60);
 return h<48?`${h} h`:`${Math.round(h/24)} j`;
};

// Écran étroit (téléphone, tablette) : les PDF ne sont pas affichés dans un cadre, ils s'ouvrent dans un nouvel onglet.
const isNarrow=()=>matchMedia('(max-width:1099px)').matches;

// ---------- Accusé de lecture : libellé initial et attributs de suivi ----------
// Le serveur renvoie pour chaque réponse envoyée ou note interne un objet receipt={state,text}.
// En l’absence de cet objet, la réponse affiche « Envoyé » et la note n’affiche rien.
// L’attribut data-rcpt identifie le message ; refresh.js met à jour le texte et data-state à chaque passage.
function receiptHtml(m){
 if(m.direction==='in')return '';
 const r=m.receipt||(m.direction==='out'?{state:'sent',text:'Envoyé'}:{state:'none',text:''});
 if(!r.text)return '';
 return `<span class="rcpt" data-rcpt="${m.id}" data-state="${esc(r.state)}">${esc(r.text)}</span>`;
}

// Notes déjà signalées comme vues depuis cet appareil : évite un appel serveur à chaque affichage de la fiche.
const NOTES_SEEN=new Set();
// Pour une note que l’agent courant n’a pas encore vue, enregistre la première consultation (une seule fois).
// Appel sans rechargement de la vue : le serveur ne modifie jamais une date déjà enregistrée.
function markNotesSeen(tid,notes){
 for(const m of notes){
  const key=`${tid}:${m.id}`;
  if(NOTES_SEEN.has(key))continue;
  NOTES_SEEN.add(key);
  api(`tickets?id=${tid}&action=view-note`,{body:{id:m.id}}).catch(()=>NOTES_SEEN.delete(key));
 }
}

// ---------- Téléversement : envoi avec suivi de progression, sans recharger la vue ----------
// Envoie une pièce au serveur (route upload, même contrat que avant) et signale l'avancement en pourcentage.
// Retourne la réponse JSON du serveur, ou rejette avec un message lisible et un code éventuel.
function uploadWithProgress(tid,body,onProgress){
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  xhr.open('POST',`/api/tickets?id=${tid}&action=upload`);
  xhr.setRequestHeader('content-type','application/json');
  xhr.withCredentials=true;
  xhr.upload.onprogress=e=>{if(e.lengthComputable)onProgress(Math.round(e.loaded/e.total*100))};
  xhr.upload.onloadend=()=>onProgress(100);
  xhr.onload=()=>{
   let j={};
   try{j=JSON.parse(xhr.responseText||'{}')}catch{}
   if(xhr.status>=200&&xhr.status<300)return resolve(j);
   const e=new Error(j.error||`Le serveur n’a pas répondu (erreur ${xhr.status}).`);
   e.code=j.code;e.status=xhr.status;
   reject(e);
  };
  xhr.onerror=()=>{const e=new Error('Connexion interrompue pendant l’envoi. Réessayez.');e.code='network';reject(e)};
  xhr.onabort=()=>{const e=new Error('Envoi annulé.');e.code='abort';reject(e)};
  xhr.send(JSON.stringify(body));
 });
}

// Panneau de progression : une ligne par fichier en cours ou terminé. Affiché au-dessus de la liste des pièces.
// Il vit hors de la vue reconstruite : il n'est jamais effacé par un rendu. Les lignes terminées disparaissent après quelques secondes.
const UPL_HIDE_MS=4000;
function uplBox(){
 let box=document.getElementById('upl');
 if(!box){
  const anchor=document.getElementById('atl');
  if(!anchor)return null;
  box=document.createElement('div');
  box.id='upl';
  box.className='upl-panel';
  box.setAttribute('role','status');
  box.setAttribute('aria-live','polite');
  anchor.before(box);
 }
 return box;
}
function uplRow(name){
 const box=uplBox();
 if(!box)return null;
 const row=document.createElement('div');
 row.className='upl-row';
 row.innerHTML=`<div class="upl-head"><span class="upl-name"></span><span class="upl-pct">0 %</span></div>
  <div class="upl-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i style="width:0%"></i></div>
  <div class="upl-state">Envoi en cours…</div>`;
 row.querySelector('.upl-name').textContent=name;
 box.appendChild(row);
 return row;
}
function uplSetProgress(row,pct){
 if(!row)return;
 row.querySelector('.upl-pct').textContent=`${pct} %`;
 const bar=row.querySelector('.upl-bar');
 bar.setAttribute('aria-valuenow',String(pct));
 row.querySelector('.upl-bar i').style.width=`${pct}%`;
}
function uplFinish(row,ok,message){
 if(!row)return;
 row.classList.add(ok?'upl-ok':'upl-ko');
 row.querySelector('.upl-state').textContent=message;
 if(ok){
  row.querySelector('.upl-pct').textContent='100 %';
  setTimeout(()=>row.remove(),UPL_HIDE_MS);
 }else{
  // Une erreur reste visible jusqu'à ce que l'agent la ferme.
  const x=document.createElement('button');
  x.className='g upl-close';x.type='button';x.textContent='Fermer';
  x.addEventListener('click',()=>row.remove());
  row.appendChild(x);
 }
}

// Ajoute la pastille d'une pièce téléversée directement dans la liste, sans reconstruire la vue.
// Même structure que celle du rendu de la fiche (reg.views.ticket), pour que la suppression et l'aperçu fonctionnent.
function addPendingChip(a,tid){
 const list=document.getElementById('atl');
 if(!list)return;
 const url=`/api/tickets?id=${tid}&attachment=${a.id}&inline=1`;
 const kind=previewKind(a)||'download';
 const label=`${esc(a.filename)} · ${fmtSize(a.size)}`;
 const preview=kind==='download'
  ?`<a class="att att-pend" href="${esc(url.replace('&inline=1',''))}" target="_blank" rel="noopener" title="Télécharger ${esc(a.filename)}">📎 ${label}</a>`
  :`<button class="att att-pend" data-a="pendPreview" data-id="${a.id}" data-k="${kind}" data-n="${esc(a.filename)}" title="Voir ${esc(a.filename)} avant envoi">👁 ${label}</button>`;
 const row=document.createElement('span');
 row.className='att-row';
 row.dataset.id=String(a.id);
 row.innerHTML=`${preview}<button class="g att-del" data-a="attDel" data-id="${a.id}" title="Retirer ${esc(a.filename)}" aria-label="Retirer ${esc(a.filename)}">×</button>`;
 list.appendChild(row);
 refreshAttRecap();
}

// Met à jour le récapitulatif des pièces dans l'aperçu, à partir de la liste affichée (sans rechargement).
function refreshAttRecap(){
 const rows=[...document.querySelectorAll('#atl .att-row')];
 const recap=document.querySelector('#prev .att-recap');
 if(!recap)return;
 const lines=rows.map(r=>{
  const b=r.querySelector('.att-pend');
  return (b?.textContent||'').replace(/\s+/g,' ').replace(/^👁\s*|^📎\s*/,'').trim();
 }).filter(Boolean);
 recap.querySelectorAll('.att-recap-line').forEach(n=>n.remove());
 for(const l of lines){
  const d=document.createElement('div');
  d.className='att-recap-line';
  d.textContent='📎 '+l;
  recap.appendChild(d);
 }
}

// ---------- Liens et texte des messages ----------
// Dans le texte courant (messages envoyés, reçus, notes, historique), les liens restent dans le texte.
// Seul le message cité affiche ses liens sous le texte : « (lien n) » dans le texte, puis la liste « Liens ».
const LINK_RE=/<\s*(https?:\/\/[^<>]*?)\s*>|\[\s*(https?:\/\/[^\[\]]*?)\s*\]|(https?:\/\/[^\s<>\[\]"']+(?:-\n[^\s<>\[\]"']+)*)/gi;
const TRAIL=/[.,;:!?)\]>]+$/;
const safeHttpUrl=u=>{
 try{
  const parsed=new URL(String(u).trim());
  return (parsed.protocol==='http:'||parsed.protocol==='https:')?parsed.toString():'';
 }catch{return ''}
};
const shortUrl=u=>{
 const clean=u.replace(/^https?:\/\//i,'');
 return clean.length>48?`${clean.slice(0,30)}…${clean.slice(-12)}`:clean;
};
// Lien : le libellé (s’il existe) est le texte affiché, la cible reste l’URL complète.
const anchor=(u,label)=>{
 const href=safeHttpUrl(u);
 if(!href)return esc(u);
 const txt=label?esc(label):esc(shortUrl(href));
 return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(href)}">${txt}</a>`;
};
// Texte sans lien : échappé, gras entre astérisques, retours à la ligne.
const fmtText=s=>esc(s).replace(/\*([^*\n]{1,120})\*/g,'<strong>$1</strong>').replace(/\n/g,'<br>');

// Rendu complet d’un texte avec liens, les liens restant dans le texte.
export function renderMailText(raw){
 const s=String(raw??'').replace(/\r\n?/g,'\n');
 const re=new RegExp(LINK_RE.source,'gi');
 let out='',last=0,m;
 while((m=re.exec(s))){
  const wrapped=m[1]!==undefined||m[2]!==undefined;
  let url=(m[1]??m[2]??m[3]).replace(/\s+/g,'');
  let end=re.lastIndex;
  if(!wrapped){
   // Ponctuation finale d’une URL nue (point de fin de phrase, parenthèse) : elle n’appartient pas au lien.
   const t=url.match(TRAIL);
   if(t){url=url.slice(0,-t[0].length);end-=t[0].length}
  }
  let pre=s.slice(last,m.index),label=null;
  if(wrapped){
   const nl=pre.lastIndexOf('\n');
   const tail=pre.slice(nl+1).replace(/^[\s*•-]+|[\s*:]+$/g,'');
   if(tail){label=tail;pre=pre.slice(0,nl+1)}
  }
  out+=fmtText(pre)+anchor(url,label);
  last=end;
  re.lastIndex=end;
 }
 return out+fmtText(s.slice(last));
}
// Conservé sous ce nom pour les notes, l’historique et le brouillon en attente.
export const linkify=renderMailText;

// Texte cité : les liens sont remplacés par « (lien n) » dans le texte, et listés sous le message dans un bloc « Liens ».
const linkItem=(href,label,n)=>`<div style="margin:2px 0"><a href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(href)}">Lien ${n}${label?' · '+esc(label):' · '+esc(shortUrl(href))}</a></div>`;
const linkBlock=links=>links.length
 ?`<div class="mail-links" style="margin-top:10px;padding-top:6px;border-top:.5px dashed var(--line);font-size:13px"><p style="margin:0 0 4px;font-size:12px;font-weight:500;color:var(--m)">Liens</p>${links.map((l,i)=>linkItem(l.href,l.label,i+1)).join('')}</div>`
 :'';
const refMark=n=>`<span style="color:var(--or);font-weight:500">(lien ${n})</span>`;

export function renderQuoteText(raw){
 const s=String(raw??'').replace(/\r\n?/g,'\n');
 const re=new RegExp(LINK_RE.source,'gi');
 let out='',last=0,m;
 const links=[];
 while((m=re.exec(s))){
  const wrapped=m[1]!==undefined||m[2]!==undefined;
  let url=(m[1]??m[2]??m[3]).replace(/\s+/g,'');
  let end=re.lastIndex;
  if(!wrapped){
   const t=url.match(TRAIL);
   if(t){url=url.slice(0,-t[0].length);end-=t[0].length}
  }
  let pre=s.slice(last,m.index),label=null;
  if(wrapped){
   const nl=pre.lastIndexOf('\n');
   const tail=pre.slice(nl+1).replace(/^[\s*•-]+|[\s*:]+$/g,'');
   if(tail){label=tail;pre=pre.slice(0,nl+1)}
  }
  out+=fmtText(pre);
  const href=safeHttpUrl(url);
  if(href){links.push({href,label});out+=refMark(links.length)}
  else out+=esc(url);
  last=end;
  re.lastIndex=end;
 }
 out+=fmtText(s.slice(last));
 return out+linkBlock(links);
}

const URL_IN_TEXT=/https?:\/\/[^\s<>"']+/gi;

// Message envoyé en HTML : les URL écrites en texte deviennent des liens cliquables.
// Les liens déjà présents sont conservés ; seul le texte nu est transformé.
function linkifyHtml(html){
 const doc=new DOMParser().parseFromString(`<body>${String(html??'')}</body>`,'text/html');
 const walk=node=>{
  for(const child of [...node.childNodes]){
   if(child.nodeType===3){
    const value=child.nodeValue;
    if(!/https?:\/\//i.test(value))continue;
    const frag=doc.createDocumentFragment();
    const re=new RegExp(URL_IN_TEXT.source,'gi');
    let last=0,m;
    while((m=re.exec(value))){
     let url=m[0];
     const t=url.match(TRAIL);
     if(t)url=url.slice(0,-t[0].length);
     const href=safeHttpUrl(url);
     if(!href)continue;
     frag.appendChild(doc.createTextNode(value.slice(last,m.index)));
     const a=doc.createElement('a');
     a.setAttribute('href',href);
     a.setAttribute('target','_blank');
     a.setAttribute('rel','noopener noreferrer');
     a.textContent=url;
     frag.appendChild(a);
     last=m.index+url.length;
     re.lastIndex=last;
    }
    frag.appendChild(doc.createTextNode(value.slice(last)));
    child.replaceWith(frag);
   }else if(child.nodeType===1&&child.tagName!=='A'){
    walk(child);
   }
  }
 };
 walk(doc.body);
 return doc.body.innerHTML;
}

// Une ponctuation de fin de phrase collée à un nom propre (« avance.Karelle ») est séparée sur une nouvelle ligne.
const unglue=s=>String(s??'').split('\n')
 .map(l=>l.replace(/([.!?…])(\p{Lu}[\p{Ll}'’-]+(?:\s+\p{Lu}[\p{Ll}'’-]+)?)\s*$/u,'$1\n\n$2'))
 .join('\n');

// Nettoyage esthétique des messages entrants en texte (citation repérée par « > » ou « a écrit : »).
// skipQuote : la citation n’est pas affichée ici, car elle s’affiche avec sa mise en forme d’origine.
function formatIncoming(raw,skipQuote=false){
 const s=String(raw??'').replace(/\r\n?/g,'\n');
 const lines=s.split('\n');
 const main=[],quoted=[];
 let inQuote=false;
 for(const line of lines){
  const isQuoteHeader=/^Le\s+.+a\s+écrit\s*:\s*$/i.test(line.trim())||/^On\s+.+wrote\s*:\s*$/i.test(line.trim());
  const isQuoted=/^\s*>/.test(line);
  if(isQuoteHeader||isQuoted){inQuote=true}
  if(inQuote){
   const cleaned=line
    .replace(/^\s*(?:>\s*)+/,'')
    .replace(/\[image:\s*[^\]]*\]/gi,'')
    .trimEnd();
   quoted.push(cleaned);
  }else{
   main.push(line);
  }
 }
 const cleanMain=unglue(main.join('\n').replace(/\[image:\s*[^\]]*\]/gi,'').trim());
 const cleanQuote=unglue(quoted.join('\n').replace(/\n{3,}/g,'\n\n').trim());
 let out=cleanMain?`<div class="mail-main">${renderMailText(cleanMain)}</div>`:'';
 if(cleanQuote&&!skipQuote){
  out+=`<details class="mail-quote"><summary>Afficher le message cité</summary><div class="mail-quote-body">${renderQuoteText(cleanQuote)}</div></details>`;
 }
 return out||'<span class="m">(Message vide)</span>';
}

// En-tête d’un message reçu : De et À sous le nom, puis une flèche pour Cc, transmission et appareil.
const mailMeta=m=>{
 const md=m.meta;
 if(!md)return '';
 const line=(k,v)=>`<div class="mm-line"><span>${k}</span><b>${esc(v)}</b></div>`;
 const more=[md.cc&&line('Cc',md.cc),md.forwarded_to&&line('Transmis à',md.forwarded_to),md.device&&line('Appareil',md.device)].filter(Boolean).join('');
 return `<div class="mm">${md.from?line('De',md.from):''}${md.to?line('À',md.to):''}${more?`<details class="mm-more"><summary>Afficher plus <span class="mm-arrow" aria-hidden="true">▾</span></summary><div class="mm-rows">${more}</div></details>`:''}</div>`;
};

// Messages longs : repliés au-delà de LONG caractères, avec un bouton pour les dérouler.
const LONG=600;
const OPEN=new Set();
const boxed=(id,inner,len)=>{
 if(len<=LONG)return inner;
 const open=OPEN.has(String(id));
 return `<div class="clip${open?' open':''}">${inner}</div><button class="g more" data-a="more" data-id="${id}">${open?'Réduire':'Voir la suite'}</button>`;
};

// Échéance de réponse : « Répondre avant HH:MM », puis « Délai dépassé ».
const dueTag=iso=>{
 if(!iso)return '';
 const d=new Date(iso);
 return d<Date.now()
  ?'<span class="tag late">Délai dépassé</span>'
  :`<span class="tag due">Répondre avant ${d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}</span>`;
};

// Type d’aperçu d’une pièce jointe : image, PDF, ou null (téléchargement seul).
const PREVIEW={'image/png':'image','image/jpeg':'image','image/gif':'image','image/webp':'image','application/pdf':'pdf'};
const previewKind=a=>{
 const m=String(a.mime||'').toLowerCase();
 if(PREVIEW[m])return PREVIEW[m];
 const ext=(String(a.filename||'').toLowerCase().match(/\.([a-z0-9]+)$/)||[])[1]||'';
 if(['png','jpg','jpeg','gif','webp'].includes(ext))return 'image';
 if(ext==='pdf')return 'pdf';
 return null;
};

// Raccourcis et bibliothèque, chargés avec la fiche : mêmes règles que le serveur.
let LIB=new Map(),SHORT=new Map();
const nrm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
const fillClient=(body,who)=>String(body).split('{p}').join(who).replace(/\[([^\]]+)\]/g,(m0,k)=>LIB.has(nrm(k))?LIB.get(nrm(k)):m0);

// Volet de l’historique du client : ouvert au clic, fermé par Fermer, un clic à côté ou Échap.
let HIST_OPEN=false,LAST_TID=null;

// Refus d’envoi pour doublon : message affiché sous l’éditeur du ticket concerné, effacé à la frappe suivante.
let DUP=null; // { tid, text }

// ---------- Brouillon : enregistrement local à chaque frappe, puis synchronisation (module offline.js) ----------
let dirty=false,timer=null,pending=Promise.resolve();
// Envoie le brouillon local vers le serveur. Ne lève jamais d’erreur : l’état est affiché par offline.js.
function flush(){
 clearTimeout(timer);
 const ed=$('#dr');
 if(!dirty||!ed)return pending;
 dirty=false;
 pending=offline.pushDraft(Number(ed.dataset.tid));
 return pending;
}
// Chaque frappe est copiée localement (chiffrée) avant tout envoi ; l’envoi serveur suit après une courte pause.
const touched=()=>{
 const ed=$('#dr');
 // Une nouvelle frappe efface l’avertissement de doublon : le texte a changé.
 if(DUP){DUP=null;document.getElementById('dupnote')?.remove()}
 if(ed)offline.saveLocal(Number(ed.dataset.tid),ed.innerHTML,S.ticket?.draft_rev);
 dirty=true;clearTimeout(timer);timer=setTimeout(flush,800);
};
const inEd=t=>t&&t.closest&&t.closest('#dr');
document.addEventListener('input',e=>{if(inEd(e.target))touched()});
document.addEventListener('focusout',e=>{if(inEd(e.target))flush()});
// Les boutons de l’éditeur ne volent pas le focus : la sélection du texte est conservée.
document.addEventListener('mousedown',e=>{if(e.target.closest&&e.target.closest('.tools,.fmt,.emo,.pal'))e.preventDefault()});
// Raccourci de réponse : « /remb » suivi d’espace ou d’Entrée insère la macro correspondante.
document.addEventListener('keydown',e=>{
 if(!inEd(e.target)||(e.key!==' '&&e.key!=='Enter'))return;
 const sel=getSelection();if(!sel||!sel.rangeCount)return;
 const r=sel.getRangeAt(0),n=r.startContainer;
 if(!r.collapsed||n.nodeType!==3)return;
 const m=n.textContent.slice(0,r.startOffset).match(/(^|\s)\/([a-z0-9-]{2,20})$/i);
 if(!m)return;
 const body=SHORT.get(m[2].toLowerCase());
 if(body==null)return;
 e.preventDefault();
 const rr=document.createRange();
 rr.setStart(n,r.startOffset-(m[2].length+1));rr.setEnd(n,r.startOffset);
 sel.removeAllRanges();sel.addRange(rr);
 const tk=S.ticket||{};
 const nomClient=tk.greeting||tk.customer_name||'';
 ex('insertHTML',toHtml(fillClient(fillVars(body,tk,nomClient),nomClient)));
 touched();
});
// Saut de ligne : géré à partir de beforeinput, qui couvre le clavier physique, Shift+Entrée et les claviers virtuels
// (Android, IME) dont le keydown ne signale pas Entrée. Le navigateur n’insère donc jamais son propre bloc.
// Ctrl+Entrée reste réservé à l’envoi (géré dans core.js).
document.addEventListener('beforeinput',e=>{
 if(!inEd(e.target))return;
 if(e.inputType==='insertParagraph'||e.inputType==='insertLineBreak'){
  e.preventDefault();
  document.execCommand('insertLineBreak');
  touched();
 }
});
// Mémorise les tickets d’historique dépliés.
document.addEventListener('toggle',e=>{
 const d=e.target;
 if(!d||!d.classList)return;
 if(d.classList.contains('hx')){S.hopen=S.hopen||{};S.hopen[d.dataset.hid]=d.open}
},true);
// Échap ferme le volet de l’historique.
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&HIST_OPEN){HIST_OPEN=false;load()}
});

// ---------- Envoi programmé : compte à rebours, envoi à l’échéance, annulation ----------
// S.undo = { tid, pid, until, t } : un seul envoi en attente à la fois dans l’interface.
function armUndo(tid,pid,sendAt){
 if(S.undo)clearTimeout(S.undo.t);
 const until=new Date(sendAt).getTime();
 const t=setTimeout(()=>fire(tid,pid),Math.max(0,until-Date.now())+500);
 S.undo={tid,pid,until,t};
}

// Appelle le serveur à l’échéance. Si l’heure n’est pas encore atteinte côté serveur, on réessaie peu après.
async function fire(tid,pid){
 if(!S.undo||S.undo.pid!==pid)return;
 S.undo=null;
 let r;
 try{r=await api(`tickets?id=${tid}&action=flush`,{body:{id:pid}})}
 catch(e){toast(e.message,false);return load()}
 if(r.status==='waiting'){armUndo(tid,pid,r.send_at);return load()}
 if(r.status==='sent')toast(r.unchanged?'Message envoyé tel que proposé.':'Message envoyé.');
 else if(r.status==='failed')toast('Envoi impossible : '+r.error+'. Nouvelle tentative automatique.',false);
 else toast('Message envoyé.');
 return load();
}

// ---------- Liste enrichie, pagination et archives ----------
// Libellé relatif : « il y a 5 min », « il y a 3 h », « il y a 2 j ».
const relTime=iso=>{
 if(!iso)return '';
 const diff=Math.max(0,Date.now()-new Date(iso).getTime());
 const m=Math.floor(diff/60000);
 if(m<1)return 'à l’instant';
 if(m<60)return `il y a ${m} min`;
 const h=Math.floor(m/60);
 if(h<24)return `il y a ${h} h`;
 const d=Math.floor(h/24);
 return d<30?`il y a ${d} j`:fmtDate(iso);
};
// Classe visuelle du statut : couleur distincte selon l’état du ticket.
const statusClass=s=>({
 'Nouveau':'st-new','Brouillon prêt':'st-draft','Envoyé':'st-sent','Résolu':'st-done','Transmis à l’administrateur':'st-admin'
})[s]||'st-new';

// Ligne de ticket : avatar unique propre à l’adresse du client, nom, numéro, catégorie, aperçu, pastilles, statut.
const ticketRow=x=>{
 const when=x.status==='Résolu'&&x.resolved_at?x.resolved_at:x.updated_at;
 const preview=x.sensitive?'Aperçu masqué (ticket sensible)':(x.preview||'Aucun aperçu');
 const tags=[
  x.sensitive?'<span class="rt-tag rt-warn">Sensible</span>':'',
  x.urgent?'<span class="rt-tag rt-urgent">Urgent</span>':'',
  x.spam?'<span class="rt-tag">Spam</span>':'',
  x.owner?`<span class="rt-tag rt-owner">${esc(x.owner)}</span>`:'',
  ...(x.labels||[]).map(lb=>`<span class="rt-tag">${esc(lb)}</span>`)
 ].join('');
 return `<button class="rt" data-a="open" data-id="${x.id}">
  <span class="rt-av rt-av-pic" aria-hidden="true">${avatarSvg(x.customer_email,x.customer_name)}</span>
  <span class="rt-body">
   <span class="rt-head">
    <span class="rt-name">${esc(x.customer_name||x.customer_email||'Client')}</span>
    <span class="rt-num">#${x.number}</span>
    <span class="rt-cat">${esc(x.category)}</span>
   </span>
   <span class="rt-preview">${esc(preview)}</span>
   <span class="rt-meta">
    <span class="rt-when" title="${esc(fmtDate(when))}">${esc(relTime(when))}</span>
    ${dueTag(x.due_at)}
    ${tags}
   </span>
  </span>
  <span class="rt-status ${statusClass(x.status)}">${esc(x.status)}</span>
 </button>`;
};

// Barre de pages : flèche gauche, numéros, flèche droite. Affichée seulement s’il y a plusieurs pages.
// Les numéros affichés sont limités autour de la page courante, pour rester lisibles.
function pager(page,pages,action,extra=''){
 if(pages<=1)return '';
 const nums=[];
 for(let i=1;i<=pages;i++){
  if(i===1||i===pages||Math.abs(i-page)<=2)nums.push(i);
  else if(nums[nums.length-1]!=='…')nums.push('…');
 }
 const btns=nums.map(n=>n==='…'
  ?'<span class="pg-gap">…</span>'
  :`<button class="pg-num${n===page?' on':''}" data-a="${action}" data-p="${n}" ${extra}${n===page?' disabled':''}>${n}</button>`).join('');
 return `<nav class="pager" aria-label="Pages">
  <button class="pg-arrow" data-a="${action}" data-p="${page-1}" ${extra}${page<=1?' disabled':''} aria-label="Page précédente">←</button>
  ${btns}
  <button class="pg-arrow" data-a="${action}" data-p="${page+1}" ${extra}${page>=pages?' disabled':''} aria-label="Page suivante">→</button>
 </nav>`;
}

// Page courante de la liste des tickets (remise à 1 à chaque changement de filtre ou d’onglet).
let TPAGE=1;
let APAGE=1;
// Exporté : le tableau de bord remet la pagination à zéro lorsqu’il ouvre la liste filtrée par famille.
export const resetPages=()=>{TPAGE=1;APAGE=1};

reg.views.tickets=async()=>{
 const p=new URLSearchParams();
 if(S.status!=='Tous')p.set('status',S.status);
 if(S.owner)p.set('owner',S.owner);
 if(S.tab)p.set('tab',S.tab);
 if(S.q)p.set('q',S.q);
 if(S.category)p.set('category',S.category);
 p.set('page',String(TPAGE));
 const [l,t]=await Promise.all([api('tickets?'+p),api('team')]);
 TPAGE=l.page;
 const tabs=TABS.map(([k,n])=>`<button class="pill ${S.tab===k?'on':''}" data-a="tab" data-k="${k}">${n} (${l.counts[k]||0})</button>`).join('');
 const owners=`<option value="">Tous les tickets</option><option value="me" ${S.owner==='me'?'selected':''}>Mes tickets</option><option value="none" ${S.owner==='none'?'selected':''}>Non assignés</option>`+
 t.members.filter(m=>m.id!==S.me.id).map(m=>`<option value="${m.id}" ${S.owner===m.id?'selected':''}>${esc(m.name)}</option>`).join('');
 const statuses=['Tous',...STAT].map(s=>`<option ${S.status===s?'selected':''}>${esc(s)}</option>`).join('');
 const rows=l.items.map(ticketRow).join('')||'<div class="rt-empty"><p class="t">Aucun ticket pour ces critères.</p><p class="m">Modifiez le filtre ou la recherche pour élargir la liste.</p></div>';
 const count=l.total?`<p class="rt-count">${l.total} ticket(s) · page ${l.page} sur ${l.pages}</p>`:'';
 const famBanner=S.category
  ?`<div class="notice">Famille : <b>${esc(S.category)}</b> · ${l.total} ticket(s), tous statuts confondus
     <button class="g" data-a="famClear">Toutes les familles</button></div>`
  :'';
 return `<h1>Tickets</h1>${famBanner}${isOwner()?'<p class="hint"><a class="btn g" href="/api/admin?view=csv&scope=open">Exporter les tickets ouverts (CSV)</a></p>':''}<div class="tabs">${tabs}</div>
<div class="bar2"><select data-c="owner">${owners}</select><input value="${esc(S.q)}" placeholder="Rechercher un nom, un numéro, un mot" data-c="q"><select data-c="status">${statuses}</select></div>
<p class="hint">Les tickets résolus sont classés dans Archives. Une recherche les inclut.</p>
${count}
<div class="rt-list">${rows}</div>
${pager(l.page,l.pages,'tPage')}`;
};
reg.act.tPage=el=>{TPAGE=Number(el.dataset.p)||1;return load()};
reg.act.famClear=()=>{S.category='';resetPages();return load()};

reg.views.archives=async()=>{
 if(!S.archive){
  const d=await api('tickets?months=1');
  const rows=d.months.map(m=>`<button class="row" data-a="arcMonth" data-m="${esc(m.ym)}"><span>${esc(ymLabel(m.ym))}</span><span class="tag">${m.n} ticket(s)</span></button>`).join('');
  return `<h1>Archives</h1><div class="card"><p class="m">Les tickets résolus sont classés ici par mois de résolution. Si le client écrit de nouveau, le ticket sort des archives et revient dans Tickets.</p>${isOwner()?'<p class="hint"><a class="btn g" href="/api/admin?view=csv&scope=archives">Exporter toutes les archives (CSV)</a></p>':''}</div>
<div class="card">${rows||'<p class="m">Aucun ticket archivé pour le moment.</p>'}</div>`;
 }
 const l=await api('tickets?archive='+encodeURIComponent(S.archive)+'&page='+APAGE);
 APAGE=l.page;
 return `<h1>Archives · ${esc(ymLabel(S.archive))}</h1>
<div class="acts"><button class="g" data-a="arcBack">← Tous les mois</button>${isOwner()?`<a class="btn g" href="/api/admin?view=csv&scope=archives&month=${esc(S.archive)}">Exporter ce mois (CSV)</a>`:''}</div>
<p class="rt-count">${l.total} ticket(s) · page ${l.page} sur ${l.pages}</p>
<div class="rt-list">${l.items.map(ticketRow).join('')||'<div class="rt-empty"><p class="m">Aucun ticket ce mois-ci.</p></div>'}</div>
${pager(l.page,l.pages,'aPage')}`;
};
reg.act.arcMonth=el=>{S.archive=el.dataset.m;APAGE=1;return load()};
reg.act.arcBack=()=>{S.archive='';APAGE=1;return load()};
reg.act.aPage=el=>{APAGE=Number(el.dataset.p)||1;return load()};

// ---------- Fiche ticket ----------
reg.views.ticket=async()=>{
 await flush(); // envoie le brouillon en cours avant tout rechargement de la fiche
 // Changer de ticket referme le volet de l’historique, et libère les copies locales de l’ancien ticket.
 if(LAST_TID!==S.tid){
  HIST_OPEN=false;
  if(LAST_TID!==null)purgeLocalAtt();
  LAST_TID=S.tid;
 }
 const me=S.me;
 const [d,mac,t,lab]=await Promise.all([
  api(`tickets?id=${S.tid}${S.reveal?'&reveal=1':''}`),
  api('macros'),
  api('team'),
  api('labels')
 ]);
 const tk=d.ticket,mine=tk.owner_id===me.id,closed=tk.closed,adm=isOwner();
 S.ticket=tk;

 // Un envoi programmé sur le serveur (même depuis un autre appareil) reprend son compte à rebours ici.
 if(d.queued){
  if(!S.undo||S.undo.pid!==d.queued.id)armUndo(tk.id,d.queued.id,d.queued.send_at);
 }else if(S.undo&&S.undo.tid===tk.id){
  clearTimeout(S.undo.t);S.undo=null;
 }

 LIB=new Map((mac.library||[]).map(i=>[i.key,i.value]));
 SHORT=new Map(mac.macros.filter(m=>m.active&&m.shortcut).map(m=>[m.shortcut,m.body]));
 const macroOpts='<option value="">Aucune</option>'+mac.macros.filter(m=>m.active||m.id===tk.macro_id)
  .map(m=>`<option value="${m.id}" ${m.id===tk.macro_id?'selected':''}>${esc(m.name)}${m.active?'':' (désactivée)'}</option>`).join('');
 const canTake=!tk.owner_id&&!closed;
 const canMove=(adm||mine)&&!closed;
 const ownerBtns=(canTake?'<button class="g" data-a="claim">Prendre en charge</button>':'')+
 (canMove?`<select id="trs"><option value="">Transférer à…</option>${t.members.filter(m=>m.id!==tk.owner_id).map(m=>`<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select><button class="g" data-a="transfer">Transférer</button>`:'');
 const tl=tk.labels||[];
 const labs=tl.map(l=>`<span class="tag">${esc(l)}${closed?'':` <a href="#" class="x" data-a="unlabel" data-l="${esc(l)}">×</a>`}</span>`).join('');
 const freeLabs=lab.labels.filter(l=>!tl.includes(l));
 const addLab=!closed&&freeLabs.length?`<select data-c="label"><option value="">+ Étiquette</option>${freeLabs.map(l=>`<option>${esc(l)}</option>`).join('')}</select>`:'';

 // Signature : celle du membre connecté (page « Ma signature »), sinon la signature par défaut du service.
 const mySig=(t.me?.signature||'').trim();
 const sig=mySig?esc(mySig).replace(/\n/g,'<br>'):`${esc(me.name)} ${esc(me.surname||'')} · ${esc(S.sv?.name||'')}`;
 const sigTextPlain=mySig||`${me.name} ${me.surname||''} · ${S.sv?.name||''}`.trim();

 // Pièces jointes des messages : une image s’affiche en miniature cliquable ; un PDF ou un autre fichier en un bouton.
 // Un clic ouvre l’aperçu (ou, sur écran étroit pour un PDF, un nouvel onglet), sans étape intermédiaire.
 const files=m=>{
  const l=(m.attachments||[]).map(a=>{
   const base=`/api/tickets?id=${tk.id}&attachment=${a.id}${S.reveal?'&reveal=1':''}`;
   const kind=previewKind(a);
   if(!kind)return `<a class="att" href="${base}" target="_blank" rel="noopener">📎 ${esc(a.filename)} <span class="sz">${fmtSize(a.size)}</span></a>`;
   const url=`${base}&inline=1`;
   if(kind==='image')
    return `<button class="att-thumb" data-a="preview" data-k="image" data-url="${esc(url)}" data-dl="${esc(base)}" data-n="${esc(a.filename)}" title="Ouvrir ${esc(a.filename)}"><img src="${esc(url)}" alt="${esc(a.filename)}" loading="lazy"><span class="att-cap">👁 ${esc(a.filename)} <span class="sz">${fmtSize(a.size)}</span></span></button>`;
   return `<button class="att" data-a="preview" data-k="${kind}" data-url="${esc(url)}" data-dl="${esc(base)}" data-n="${esc(a.filename)}">👁 ${esc(a.filename)} <span class="sz">${fmtSize(a.size)}</span></button>`;
  }).join('');
  return (l?`<div class="atts">${l}</div>`:'')+(m.hidden_att?`<div class="atts"><span class="sz">${m.hidden_att} pièce(s) jointe(s) masquée(s) dans cette vue.</span></div>`:'');
 };
 // Avatar d’un message : celui du client, ou celui du membre de l’équipe.
 const av=(email,name)=>`<span class="msg-av" aria-hidden="true">${avatarSvg(email||'',name||'Support')}</span>`;
 const thread=d.messages.map(m=>{
  const len=(m.text||'').length;
  if(m.direction==='note'){
   // Note interne : pas de pixel. L’accusé « Vue par … » vient du serveur (note_viewed_by / note_viewed_at).
   return `<div class="note hi${m.html?' rich':''}"><small>Note interne · ${esc(m.author||'')} · ${fmtDate(m.at)}</small>${boxed(m.id,m.html?linkifyHtml(m.html):renderMailText(m.text||''),len)}${files(m)}${receiptHtml(m)}</div>`;
  }
  // Message reçu : avatar du client à droite, bulle à gauche. Aucun accusé côté équipe.
  if(m.direction==='in'){
   const body=m.text==null?'Message masqué dans cette vue.':(m.html?m.html:formatIncoming(m.text,!!m.quote_html));
   const quote=m.quote_html?quoteFrame(m.quote_html):'';
   return `<div class="rw r">${av(tk.customer_email,tk.customer_name)}<div class="bub bc${m.html?' rich':''}"><small>${esc(tk.customer_name||'Client')} · ${fmtDate(m.at)}</small>${mailMeta(m)}${boxed(m.id,body,len)}${quote}${files(m)}</div></div>`;
  }
  // Message envoyé par l’équipe : avatar du membre à gauche, bulle à droite de l’avatar. Accusé en bas de la bulle.
  const baseBody=m.html?linkifyHtml(m.html):renderMailText(m.text||'');
  const hasSig=sigTextPlain&&String(m.text||'').includes(sigTextPlain);
  const withSig=hasSig?baseBody:`${baseBody}<div class="mail-sig">— ${sig}</div>`;
  return `<div class="rw l">${av('',m.author||me.name)}<div class="bub bt${m.html?' rich':''}"><small>${esc(m.author||'Support')} · ${fmtDate(m.at)}</small>${boxed(m.id,withSig,len)}${files(m)}${receiptHtml(m)}</div></div>`;
 }).join('');
 const reveal=d.masked?'<div class="acts"><button class="g" data-a="reveal">Afficher le message complet</button></div>':'';

 // Notes du ticket non vues par l’agent courant : signalées au serveur après l’affichage (voir markNotesSeen).
 const unseenNotes=d.messages.filter(m=>m.direction==='note'&&m.receipt&&m.receipt.state==='none');
 if(unseenNotes.length)setTimeout(()=>markNotesSeen(tk.id,unseenNotes),0);

 const reqs=d.requests.map(r=>`<div class="note"><small>Demande à l’administrateur · ${esc(r.requested_by||'')} · ${fmtDate(r.created_at)}</small>${esc(r.situation)}</div>`+
 (r.answer
  ?`<div class="note hi"><small>Réponse de l’administrateur</small>${esc(r.answer)}</div>`+(adm?'':`<div class="acts"><button data-a="useAns" data-r="${r.id}">Utiliser comme base de réponse</button></div>`)
  :adm
  ?`<label class="fld">Votre réponse à l’agent<textarea id="ans-${r.id}"></textarea></label><div class="acts"><button data-a="adAns" data-r="${r.id}" data-t="${tk.id}">Envoyer la réponse</button></div>`
  :`<div class="acts"><button class="g" data-a="remind">Relancer l’administrateur</button></div>`)).join('');
 const askForm=!adm&&!closed?`<label class="fld">Situation et décision demandée<textarea id="sit">Situation : ${esc(tk.category)} (#${tk.number}).\nDécision demandée : </textarea></label><div class="acts"><button class="g" data-a="adReq">Transmettre à l’administrateur</button></div>`:'';
 const reqCard=(reqs||askForm)?`<div class="card"><p class="sec">Demandes à l’administrateur</p>${reqs}${askForm}</div>`:'';
 const dups=d.duplicates.map(x=>`<div class="kv"><span>#${x.number} · ${esc(x.category)}</span><button class="g" data-a="merge" data-from="${x.id}">Fusionner ici</button></div>`).join('');
 // Bandeau de doublon à la réception : le client a un autre ticket ouvert. Affiché seulement tant que ce ticket est ouvert.
 const firstDup=!closed?d.duplicates[0]:null;
 const dupBanner=firstDup
  ?`<div class="notice" role="status"><span>Ce client a un ticket ouvert depuis ${esc(depuis(firstDup.created_at))} : #${firstDup.number}.</span><button class="g" data-a="open" data-id="${firstDup.id}">Ouvrir le ticket #${firstDup.number}</button></div>`
  :'';
 // Actions de fin de traitement : toutes à la même hauteur. « Marquer résolu » clôt le ticket après la réponse.
 // « Régénérer le brouillon » n’apparaît pas sur un ticket sensible (rédaction manuelle) ni sur un ticket résolu.
 const acts=closed
  ?'<div class="acts"><button class="g" data-a="reopen">Rouvrir le ticket</button></div>'
  :`<div class="acts">
<button class="g" data-a="relance">Relancer</button>
${tk.sensitive?'':'<button class="g" data-a="regen">Régénérer le brouillon</button>'}
<button class="g" data-a="urgent">${tk.urgent?'Retirer l’urgence':'Marquer urgent'}</button>
<a class="btn g" href="${LB_LINK}" target="_blank" rel="noopener">Ouvrir l’administration LearnyBox</a>
${tk.spam?'<button class="g" data-a="notSpam">Ce n’est pas du spam</button>':''}
<button class="btn-ok" data-a="resolve">Marquer résolu et archiver</button>
</div>
<p class="hint">Une fois la réponse envoyée, « Marquer résolu et archiver » clôt le ticket et le range dans les archives du mois. Si le client écrit de nouveau, le ticket revient automatiquement dans Tickets.</p>`;

 // Brouillon : la copie locale (si elle est plus récente) est affichée ; un conflit est signalé, jamais résolu en silence.
 const serverDraft=tk.draft_html!=null?tk.draft_html:toHtml(tk.draft||'');
 const local=closed?null:await offline.reconcile({id:tk.id,draft_rev:tk.draft_rev,serverHtml:serverDraft});
 const draftHtml=local?local.html:serverDraft;
 // Brouillon local non synchronisé et versions concordantes : il est envoyé dès l’affichage.
 if(local?.push)setTimeout(()=>offline.pushDraft(tk.id),0);
 // Pièces en attente : toujours cliquables. L’aperçu passe par le serveur (route inline), que la copie locale
 // existe ou non. La copie locale ne sert qu’à l’aperçu instantané juste après le téléversement.
 const pend=d.pending.map(a=>{
  const url=`/api/tickets?id=${tk.id}&attachment=${a.id}&inline=1`;
  const kind=previewKind(a)||'download';
  const label=`${esc(a.filename)} · ${fmtSize(a.size)}`;
  const preview=kind==='download'
   ?`<a class="att att-pend" href="${esc(url.replace('&inline=1',''))}" target="_blank" rel="noopener" title="Télécharger ${esc(a.filename)}">📎 ${label}</a>`
   :`<button class="att att-pend" data-a="pendPreview" data-id="${a.id}" data-k="${kind}" data-n="${esc(a.filename)}" title="Voir ${esc(a.filename)} avant envoi">👁 ${label}</button>`;
  return `<span class="att-row" data-id="${a.id}">${preview}<button class="g att-del" data-a="attDel" data-id="${a.id}" title="Retirer ${esc(a.filename)}" aria-label="Retirer ${esc(a.filename)}">×</button></span>`;
 }).join('');

 const queuedBox=d.queued
  ?`<div class="note hi"><small>Envoi programmé · ${esc(d.queued.by)} · à ${hhmm(d.queued.send_at)}</small>${renderMailText(d.queued.text)}</div>
<div class="acts"><button class="g" data-a="undo">Annuler l’envoi et modifier</button></div>
<p class="hint">Le message partira à l’heure indiquée. Cliquez sur « Annuler l’envoi et modifier » pour le ramener dans l’éditeur.</p>`
  :'';

 // Avertissement de doublon d’envoi : affiché une seule fois, à l’endroit où l’agent écrit.
 const dupNote=DUP&&DUP.tid===tk.id
  ?`<div class="notice" id="dupnote" role="status">${esc(DUP.text)}</div>`
  :'';

 // Liste des pièces jointes en attente, pour l’aperçu du composeur : nom et taille, sans relecture ailleurs.
 const pendList=d.pending.length
  ?`<div class="note att-recap"><small>Pièces jointes à envoyer</small>${d.pending.map(a=>`<div class="att-recap-line">📎 ${esc(a.filename)} <span class="sz">${fmtSize(a.size)}</span></div>`).join('')}</div>`
  :'';

 // Sur ticket sensible, la consultation des pièces jointes est à confirmer avant envoi (en plus de la relecture du message).
 const attCheck=tk.sensitive&&d.pending.length
  ?'<label class="chk"><input type="checkbox" id="attok"> J’ai consulté les pièces jointes et vérifié qu’elles sont les bonnes</label>'
  :'';

 const editor=`
<label class="fld">Salutation<input id="gr" value="${esc(tk.greeting||'')}" placeholder="${esc(tk.customer_name||'')}" data-c="greet"></label>
${local?offline.conflictBox(local):''}
${dupNote}
<div class="tools">
<button class="g rnd" data-a="fmtToggle" title="Mise en forme du texte">T</button>
<button class="g rnd" data-a="emoToggle" title="Emojis">😊</button>
<button class="g rnd" data-a="attPick" title="Joindre un fichier (PDF, Word, Excel, images…)">📎</button>
<input type="file" id="fi" multiple hidden accept="${ACCEPT}" data-c="attFile">
</div>
<div class="fmt" id="fmt" ${S.fmt?'':'hidden'}>${FMT}</div>
<div class="pal" id="pal" hidden>${COLORS.map(c=>`<button class="sw" data-a="fxColor" data-col="${c}" style="background:${c}" title="${c}"></button>`).join('')}</div>
<div class="emo" id="emo" hidden>${EMOJIS.map(e=>`<button class="eb" data-a="emo" data-e="${e}">${e}</button>`).join('')}</div>
<div class="upl-panel" id="upl" role="status" aria-live="polite"></div>
<div class="att-pend-list" id="atl">${pend}</div>
<p class="fld">Votre réponse, à partir du brouillon généré</p>
<div id="dr" class="editor" contenteditable="true" role="textbox" aria-multiline="true" data-tid="${tk.id}" data-ph="Écrivez votre réponse…">${draftHtml}</div>
${local?offline.indicator(local):'<p class="hint" id="saved">Brouillon enregistré automatiquement · visible par vous seul</p>'}
<div class="foot"><label class="chk"><input type="checkbox" id="asnote"> Envoyer comme note interne (visible de l’équipe seulement)</label>${tk.sensitive?'<label class="chk"><input type="checkbox" id="lu"> J’ai relu le message complet du client</label>':''}${attCheck}</div>
<p class="hint">Signature : ${mySig?'votre signature personnelle':sig}</p>
<div class="acts"><button class="g" data-a="prev">Aperçu</button><button data-a="send">Envoyer</button></div>
<div id="prev" class="note rich" ${S.prevOpen?'':'hidden'}>${draftHtml}<div class="mail-sig">— ${sig}</div>${pendList}</div>
<p class="hint">Ctrl+Entrée pour envoyer. Le message part après ${SEND_DELAY} secondes, sauf annulation. Pièces jointes : 2,5 Mo par fichier, 8 Mo au total par message.</p>`;

 const sensitiveNotice=tk.sensitive&&!d.queued
  ?'<div class="notice">Ticket sensible : rédigez la réponse vous-même et relisez le message complet. Aucun brouillon automatique n’est généré.</div>'
  :'';

 const composer=closed
  ?`<p class="m">Ticket résolu${tk.resolved_at?' et archivé en '+esc(monthName(tk.resolved_at)):''}. Rouvrez-le pour répondre.</p>`
  :`${tk.owner_id&&!mine?`<p class="m"><b>${esc(tk.owner)}</b> a pris ce ticket en charge. Vous pouvez reprendre la prise en charge à l’envoi, après confirmation.</p>`:''}
${d.queued?queuedBox:`${sensitiveNotice}${editor}`}`;

 // Historique du client : contenu du volet, affiché seulement quand il est ouvert.
 const hist=d.history.map((x,i)=>{
  const open=(S.hopen&&S.hopen[x.id]!==undefined)?S.hopen[x.id]:i===0;
  const body=x.sensitive
   ?'<p class="m">Ticket sensible : contenu masqué ici. Ouvrez-le pour le consulter.</p>'
   :(x.messages||[]).map(m=>`<div class="hmsg ${m.direction==='in'?'cl':'sp'}"><small>${m.direction==='in'?'Client':'Support'} · ${fmtDate(m.at)}</small>${renderMailText(m.text||'')}</div>`).join('')||'<p class="m">Aucun message.</p>';
  return `<details class="hx" data-hid="${x.id}" ${open?'open':''}><summary><b>#${x.number}</b> · ${esc(x.category)} <span class="tag">${esc(x.status)}</span> <span class="sz">${fmtDate(x.created_at)}</span></summary>${body}<div class="acts"><button class="g" data-a="open" data-id="${x.id}">Ouvrir ce ticket</button></div></details>`;
 }).join('');
 const drawer=HIST_OPEN
  ?`<div class="hist-back" data-a="histClose"></div>
<aside class="hist-drawer" role="dialog" aria-label="Historique du client">
<div class="hist-head"><b>Historique du client</b><button class="g" data-a="histClose">Fermer</button></div>
<div class="hist-body"><p class="m">${esc(tk.customer_email)} · ${d.history.length?d.history.length+' échange(s) précédent(s)':'Premier échange avec ce client.'}</p>${hist}</div>
</aside>`
  :'';

 const events=d.events.map(e=>`<div class="kv"><span>${esc(e.label)}</span><span>${esc(e.actor)} · ${fmtDate(e.created_at)}</span></div>`).join('')||'<p class="m">Aucun événement.</p>';
 return `<h1>${esc(tk.customer_name||'Client')} · #${tk.number}</h1>
<p class="m">${esc(tk.subject)} · ${esc(tk.customer_email)}</p>
<div class="col">
<div class="card"><div class="facts">
<div><span>Catégorie</span>${esc(tk.category)}</div>
<div><span>Procédure du livret</span>${esc(tk.procedure)}</div>
<div><span>Niveau de confiance</span>${esc(tk.confidence)}</div>
<div><span>Pris en charge par</span>${tk.owner_id?`<b>${esc(tk.owner)}</b>`:'Non assigné'}</div>
<div><span>Macro source</span><select data-c="macro" ${closed?'disabled':''}>${macroOpts}</select></div>
</div>
<div class="acts"><span class="tag">${esc(tk.status)}</span>${closed?'':dueTag(tk.due_at)}${tk.sensitive?'<span class="tag o">Sensible</span>':''}${tk.urgent?'<span class="tag o">Urgent</span>':''}${labs}${addLab}</div>
<div class="acts">${ownerBtns}<button class="g" data-a="histOpen">Historique du client (${d.history.length})</button></div></div>
${dupBanner}
${acts}
${dups?`<div class="card"><p class="sec">Doublons possibles</p>${dups}</div>`:''}
${reqCard}
<div class="card"><p class="sec">Conversation</p>${thread}${reveal}<div class="sep"></div>${composer}</div>
<div class="card"><p class="sec">Journal du ticket</p>${events}</div>
</div>${drawer}`;
};

async function tact(name,body,ok,id=S.tid){
 try{await api(`tickets?id=${id}&action=${name}`,{body:body||{}});if(ok)say(ok)}
 catch(e){say(e.message,false)}
 return load();
}

// Demande d’envoi au serveur. Un message n’est jamais expédié tout de suite : il est programmé.
async function queueSend(body){
 try{return await api(`tickets?id=${S.tid}&action=queue`,{body})}
 catch(e){
  if(e.code==='owner'&&confirm(`${e.owner} a pris ce ticket en charge. Reprendre la prise en charge pour répondre ?`))
   return api(`tickets?id=${S.tid}&action=queue`,{body:{...body,takeover:true}});
  throw e;
 }
}

// Rappel avant envoi : la liste des pièces jointes en attente est affichée, et l’envoi attend une confirmation.
// Renvoie true si l’agent confirme. Sans pièce, aucune question n’est posée.
function confirmAttachments(){
 const pills=[...document.querySelectorAll('#atl .att-row')];
 if(!pills.length)return true;
 const names=pills.map(p=>{
  const btn=p.querySelector('.att-pend');
  return (btn?.textContent||'').replace(/\s+/g,' ').replace(/^👁\s*|^📎\s*/,'').trim();
 }).filter(Boolean);
 return confirm(`Envoyer ce message avec ${names.length} pièce(s) jointe(s) :\n\n• ${names.join('\n• ')}\n\nVérifiez que ce sont les bons fichiers.`);
}

async function draftAct(name,body,ok){
 await flush();
 try{await api(`tickets?id=${S.tid}&action=${name}`,{body});say(ok)}
 catch(e){
  if(e.code==='draft_modified'){
   if(confirm(e.message)){
    try{await api(`tickets?id=${S.tid}&action=${name}`,{body:{...body,force:true}});say(ok)}
    catch(e2){say(e2.message,false)}
   }else say('Opération annulée.',false);
  }else say(e.message,false);
 }
 return load();
}

reg.act.open=el=>go('ticket',{tid:+el.dataset.id});
reg.act.tab=el=>{S.tab=el.dataset.k;S.view='tickets';S.tid=null;resetPages();return load()};

// Volet de l’historique : ouverture et fermeture.
reg.act.histOpen=()=>{HIST_OPEN=true;return load()};
reg.act.histClose=()=>{HIST_OPEN=false;return load()};

// Message long : déplie ou replie le texte sans recharger la fiche.
reg.act.more=el=>{
 const id=el.dataset.id,box=el.previousElementSibling;
 const open=!OPEN.has(id);
 open?OPEN.add(id):OPEN.delete(id);
 box?.classList.toggle('open',open);
 el.textContent=open?'Réduire':'Voir la suite';
};

// Ouvre un PDF dans un nouvel onglet. Appelé directement depuis un clic : le navigateur accepte l'ouverture.
// Sur téléphone et tablette, c'est le seul rendu fiable pour un PDF (les navigateurs mobiles n'affichent pas
// un PDF dans un cadre et proposent un bouton « Ouvrir » à la place).
function openPdfTab(url){
 const w=window.open(url,'_blank','noopener');
 if(!w)say('Le navigateur a bloqué l’ouverture. Autorisez les fenêtres pour ce site, ou utilisez le bouton Télécharger.',false);
}

// Fenêtre d’aperçu commune. Sur écran étroit, la fenêtre prend tout l’écran avec une barre « ← Retour » bien visible
// (le bouton « Fermer » seul n’était pas repéré sur téléphone). La fermeture retire seulement la fenêtre :
// la vue n’est pas reconstruite, le défilement reste en place.
function openPreview({url,dl,name,kind,title,hint=''}){
 const narrow=isNarrow();
 const body=kind==='pdf'
  ?`<iframe class="prev-frame" src="${esc(url)}" title="${esc(name)}"></iframe>
    <p class="hint prev-fallback">Le document ne s’affiche pas ici ? <a href="${esc(url)}" target="_blank" rel="noopener">Ouvrir le document</a></p>`
  :`<div class="prev-img"><img src="${esc(url)}" alt="${esc(name)}"></div>`;
 const bar=narrow
  ?`<div class="prev-bar"><button class="g prev-back" data-a="closePreview" aria-label="Retour à la fiche">← Retour</button><span class="prev-title">${esc(title||name)}</span></div>`
  :'';
 openModal(`<div class="mbox preview">
<div class="mbody prev-body">
 ${bar}
 ${narrow?'':`<p class="t">${esc(title||name)}</p>`}
 ${hint?`<p class="hint">${esc(hint)}</p>`:''}
 ${body}
</div>
<div class="mfoot"><a class="btn" href="${esc(dl||url)}" download>Télécharger</a><button class="g" data-a="closePreview">Fermer</button></div>
</div>`);
 // Plein écran sur écran étroit : classe posée sur l’overlay, retirée à la fermeture.
 document.querySelector('#modal .overlay')?.classList.toggle('preview-full',narrow);
}

// Ferme l’aperçu sans recharger la vue : la position de défilement est conservée.
reg.act.closePreview=()=>{closeModal()};

// Aperçu d’une pièce déjà envoyée (fiche) : PDF ouvert dans un onglet sur écran étroit, sinon dans la fenêtre.
reg.act.preview=el=>{
 const kind=el.dataset.k;
 if(kind==='pdf'&&isNarrow())return openPdfTab(el.dataset.url);
 openPreview({url:el.dataset.url,dl:el.dataset.dl,name:el.dataset.n,kind});
};

// Aperçu d’une pièce en attente. La copie locale (juste après le téléversement) évite un aller-retour ;
// sinon l’aperçu est servi par le serveur. PDF : onglet sur écran étroit, fenêtre sinon.
reg.act.pendPreview=el=>{
 const id=Number(el.dataset.id),name=el.dataset.n,kind=el.dataset.k;
 const loc=LOCAL_ATT.get(id);
 const url=loc?loc.blobUrl:`/api/tickets?id=${S.tid}&attachment=${id}&inline=1`;
 if(kind==='pdf'&&isNarrow())return openPdfTab(url);
 openPreview({url,dl:`/api/tickets?id=${S.tid}&attachment=${id}`,name,kind,title:`Avant envoi : ${name}`,hint:'Vérifiez que c’est le bon document. Il sera envoyé avec le message, sauf annulation.'});
};

// ---------- Éditeur : mise en forme, emojis, pièces jointes ----------
const ex=(c,v=null)=>document.execCommand(c,false,v);
const block=tag=>{
 const cur=String(document.queryCommandValue('formatBlock')||'').toLowerCase().replace(/[<>]/g,'');
 ex('formatBlock',cur===tag?'<p>':`<${tag}>`);
};

// Le bouton T affiche ou masque la barre sans recharger la page (le texte saisi reste intact).
reg.act.fmtToggle=()=>{
 S.fmt=!S.fmt;
 $('#fmt')?.toggleAttribute('hidden',!S.fmt);
 if(!S.fmt)$('#pal')?.setAttribute('hidden','');
};
reg.act.emoToggle=()=>{$('#emo')?.toggleAttribute('hidden')};
reg.act.attPick=()=>{$('#fi')?.click()};

reg.act.fx=el=>{
 const ed=$('#dr');if(!ed)return;
 const k=el.dataset.cmd;
 if(k==='color'){$('#pal')?.toggleAttribute('hidden');return}
 ed.focus();
 switch(k){
  case 'h':block('h3');break;
  case 'quote':block('blockquote');break;
  case 'bold':case 'italic':case 'underline':ex(k);break;
  case 'ul':ex('insertUnorderedList');break;
  case 'ol':ex('insertOrderedList');break;
  case 'indent':case 'outdent':ex(k);break;
  case 'hr':ex('insertHorizontalRule');break;
  case 'code':{
   const s=String(getSelection()).replace(/\s+/g,' ').trim();
   ex('insertHTML',`<code>${esc(s||'code')}</code> `);
   break;
  }
  case 'table':{
   const sel=getSelection(),rng=sel.rangeCount?sel.getRangeAt(0).cloneRange():null;
   const v=prompt('Colonnes x lignes (par exemple 3x2) :','2x2');
   if(!v)return;
   const m=v.toLowerCase().match(/^\s*(\d{1,2})\s*[x×]\s*(\d{1,2})\s*$/);
   if(!m){alert('Format attendu : 3x2 (colonnes x lignes).');return}
   const c=Math.min(+m[1],6),r=Math.min(+m[2],12);
   ed.focus();
   if(rng){sel.removeAllRanges();sel.addRange(rng)}
   ex('insertHTML','<table><tbody>'+('<tr>'+'<td> </td>'.repeat(c)+'</tr>').repeat(r)+'</tbody></table><p><br></p>');
   break;
  }
 }
 touched();
};
reg.act.fxColor=el=>{
 const ed=$('#dr');if(!ed)return;
 ed.focus();
 ex('styleWithCSS',true);ex('foreColor',el.dataset.col);ex('styleWithCSS',false);
 $('#pal')?.setAttribute('hidden','');
 touched();
};
reg.act.emo=el=>{
 const ed=$('#dr');if(!ed)return;
 ed.focus();ex('insertText',el.dataset.e);touched();
};

// Téléversement : chaque fichier est envoyé à part, avec son propre panneau de progression.
// La vue n'est jamais reconstruite pendant l'envoi : la position de défilement reste en place.
// Un refus du stockage arrête la série ; un fichier refusé n'empêche pas les suivants d'être envoyés.
reg.chg.attFile=async el=>{
 const list=[...el.files];el.value='';
 if(!list.length)return;
 const tid=S.tid;
 // Le brouillon est sauvegardé avant l'envoi des fichiers, sans rechargement de la vue.
 dirty=true;await flush();
 let count=document.querySelectorAll('#atl .att-row').length;
 let total=[...document.querySelectorAll('#atl .att-row')].reduce((n,r)=>n+(Number(r.dataset.size)||0),0);
 let ok=0;
 for(const f of list){
  if(f.size>MAX_FILE){
   const row=uplRow(f.name);uplFinish(row,false,'Fichier trop volumineux (2,5 Mo maximum).');
   continue;
  }
  if(count>=MAX_PENDING){
   const row=uplRow(f.name);uplFinish(row,false,`Maximum ${MAX_PENDING} pièces jointes par message.`);
   break;
  }
  if(total+f.size>MAX_TOTAL){
   const row=uplRow(f.name);uplFinish(row,false,'Total des pièces jointes : 8 Mo maximum par message.');
   break;
  }
  const row=uplRow(f.name);
  try{
   const data=await readB64(f);
   const mime=f.type||'application/octet-stream';
   const r=await uploadWithProgress(tid,{filename:f.name,mime,data},pct=>uplSetProgress(row,pct));
   LOCAL_ATT.set(r.id,{filename:f.name,mime:r.mime||mime,size:f.size,blobUrl:URL.createObjectURL(f)});
   // La pastille est ajoutée à la liste sans reconstruire la vue.
   const chip=document.getElementById('atl');
   if(chip&&tid===S.tid){
    addPendingChip({id:r.id,filename:f.name,mime:r.mime||mime,size:f.size},tid);
    const last=chip.querySelector(`.att-row[data-id="${r.id}"]`);
    if(last)last.dataset.size=String(f.size);
   }
   ok++;count++;total+=f.size;
   uplFinish(row,true,'Envoyé.');
  }catch(e){
   if(e.code==='storage'){
    uplFinish(row,false,e.message);
    break;
   }
   uplFinish(row,false,e.message||'Envoi impossible.');
  }
 }
 if(ok>1)say(`${ok} fichiers joints.`);
};

// Retire une pièce en attente : la pastille disparaît du DOM, sans rechargement de la vue.
reg.act.attDel=async el=>{
 await flush();
 const id=Number(el.dataset.id);
 try{
  await api(`tickets?id=${S.tid}&action=attach-remove`,{body:{id}});
  purgeLocalAtt([id]);
  document.querySelector(`#atl .att-row[data-id="${id}"]`)?.remove();
  refreshAttRecap();
 }
 catch(e){say(e.message,false)}
};

// Envoi : une note part tout de suite ; une réponse est programmée côté serveur (annulable pendant SEND_DELAY secondes).
reg.act.send=async()=>{
 if(BUSY)return;
 const ed=$('#dr');
 const text=(ed?.innerText||'').trim();
 if(!text){say('Écrivez un message avant d’envoyer.',false);return load()}
 if(S.undo){say('Un envoi est déjà en attente.',false);return load()}
 const id=S.tid,note=!!$('#asnote')?.checked,read=!!$('#lu')?.checked,attOk=!!$('#attok')?.checked;
 // Rappel des pièces jointes avant envoi : l’agent doit confirmer les noms affichés (pas pour une note interne).
 if(!note&&!confirmAttachments())return;
 const html=ed.innerHTML;
 const sentIds=[...document.querySelectorAll('#atl .att-row')].map(p=>Number(p.dataset.id));
 BUSY=true;
 try{
  dirty=true;await flush();
  const r=await queueSend({html,note,read_confirmed:read,attachments_checked:attOk});
  if(r.note){say('Note interne ajoutée.');return load()}
  // Le message est pris en charge par le serveur : la copie locale du brouillon n’a plus d’objet.
  await offline.clear(id);
  // Les pièces jointes sont désormais dans la file d’envoi : leurs copies locales ne servent plus.
  purgeLocalAtt(sentIds);
  DUP=null;
  armUndo(id,r.id,r.send_at);
  say('');
  return load();
 }catch(e){
  // Doublon refusé par le serveur : le texte reste dans l’éditeur, avec un avertissement discret. Aucun texte client n’y figure.
  if(e.code==='duplicate'){DUP={tid:id,text:e.message};return load()}
  say(e.message,false);return load();
 }
 finally{BUSY=false}
};
let BUSY=false;

// Annulation : le texte revient dans l’éditeur du ticket, prêt à être corrigé.
reg.act.undo=async()=>{
 const u=S.undo;
 if(!u)return load();
 clearTimeout(u.t);S.undo=null;
 try{
  const r=await api(`tickets?id=${u.tid}&action=cancel`,{body:{id:u.pid}});
  say(r.gone?'Le message est déjà parti.':'Envoi annulé. Votre message est revenu dans l’éditeur pour être relu.',!r.gone);
 }catch(e){say(e.message,false)}
 if(S.view!=='ticket'||S.tid!==u.tid)return go('ticket',{tid:u.tid});
 return load();
};

reg.act.prev=async()=>{dirty=true;await flush();S.prevOpen=!S.prevOpen;return load()};
reg.act.reveal=()=>{S.reveal=true;return load()};
reg.act.relance=()=>draftAct('relance',{},'Relance préparée, à valider.');

// Régénération du brouillon. Si l’agent a modifié le brouillon, une confirmation est demandée avant de le remplacer.
reg.act.regen=async()=>{
 await flush();
 const run=body=>api(`tickets?id=${S.tid}&action=regenerate`,{body});
 try{
  const r=await run({});
  say(r.source?`Brouillon régénéré (${r.source}).`:'Brouillon régénéré.');
 }catch(e){
  if(e.code==='draft_modified'){
   if(confirm(e.message)){
    try{
     const r=await run({force:true});
     say(r.source?`Brouillon régénéré (${r.source}).`:'Brouillon régénéré.');
    }catch(e2){say(e2.message,false)}
   }else say('Opération annulée.',false);
  }else say(e.message,false);
 }
 return load();
};

reg.act.claim=()=>tact('claim',{},'Ticket pris en charge.');
reg.act.transfer=()=>{const to=$('#trs')?.value;if(!to){say('Choisissez un membre.',false);return load()}return tact('transfer',{to},'Ticket transféré.')};
reg.act.unlabel=el=>tact('label',{label:el.dataset.l,on:false},'Étiquette retirée.');
reg.act.urgent=()=>tact('urgent',{urgent:!S.ticket.urgent},S.ticket.urgent?'Urgence retirée.':'Ticket marqué urgent.');
reg.act.notSpam=()=>tact('not-spam',{},'Reclassé : pas du spam.');
reg.act.resolve=()=>confirm('Clore ce ticket comme résolu ? Il sera classé dans les archives du mois en cours. Un nouveau message du client le rouvrira automatiquement.')
 ?tact('resolve',{},'Ticket résolu et classé dans les archives de '+monthName(Date.now())+'.'):load();
reg.act.reopen=()=>tact('reopen',{},'Ticket rouvert.');
reg.act.merge=el=>confirm('Fusionner ce ticket dans celui-ci ?')?tact('merge',{from:+el.dataset.from},'Tickets fusionnés.'):load();
reg.act.adReq=()=>tact('admin-request',{situation:($('#sit')?.value||'').trim()},'Demande envoyée à l’administrateur.');
reg.act.remind=()=>tact('admin-remind',{},'Relance envoyée à l’administrateur.');
reg.act.useAns=el=>tact('use-answer',{request_id:+el.dataset.r},'Réponse copiée dans le brouillon.');
reg.act.adAns=async el=>{
 const r=el.dataset.r;
 try{
  await api(`tickets?id=${el.dataset.t}&action=admin-answer`,{body:{request_id:+r,answer:($('#ans-'+r)?.value||'').trim()}});
  say('Réponse envoyée à l’agent.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.chg.macro=el=>draftAct('macro',{macro_id:el.value===''?null:Number(el.value)},'Brouillon mis à jour avec la macro choisie.');
reg.chg.label=el=>{if(el.value)return tact('label',{label:el.value,on:true},'Étiquette ajoutée.')};
reg.chg.check=el=>tact('check',{index:+el.dataset.i,done:el.checked});
reg.chg.greet=el=>tact('greeting',{greeting:el.value});
reg.chg.gsearch=el=>{S.q=el.value.trim();S.tab='';S.status='Tous';S.owner='';resetPages();go('tickets')};
reg.chg.q=el=>{S.q=el.value.trim();resetPages();return load()};
reg.chg.status=el=>{S.status=el.value;resetPages();return load()};
reg.chg.owner=el=>{S.owner=el.value;resetPages();return load()};
