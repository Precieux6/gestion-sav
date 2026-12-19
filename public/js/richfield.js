// Éditeur de texte enrichi réutilisable : raisons de demande, motifs de refus.
// Mise en forme, emojis, pièces jointes (listées avant envoi). Le HTML est nettoyé côté serveur (lib/rich.js).
import {esc,toast} from './core.js';

const EMOJIS=['😀','😊','🙂','😉','😍','🙏','👍','👏','💪','🎉','✅','❌','⚠️','📎','📧','📞','🕐','📅','🔑','🔒','🧾','📄','🎓','💻','❤️','🌟','👋','🤝','😢','😅'];
const TOOLS=[
 ['h','H','Titre'],['bold','<b>B</b>','Gras'],['italic','<i>I</i>','Italique'],['underline','<u>U</u>','Souligné'],
 ['insertUnorderedList','• Liste','Liste à puces'],['insertOrderedList','1. Liste','Liste numérotée'],
 ['outdent','⇤','Réduire le retrait'],['indent','⇥','Augmenter le retrait'],['quote','“ ”','Citation']
];
const ACCEPT='.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.txt,.csv,.png,.jpg,.jpeg,.gif,.webp';
const MAX_FILE=2*1024*1024, MAX_FILES=5, MAX_TOTAL=6*1024*1024;
// Documents en attente d’envoi, par éditeur : identifiant -> [{filename,mime,size,data}]
const FILES=new Map();

const edit=id=>document.getElementById('rf-'+id);
const listHtml=id=>(FILES.get(id)||[]).map((f,i)=>
 `<span class="tag att">📎 ${esc(f.filename)} <button type="button" class="rf-x" data-rf-rm="${id}" data-i="${i}" title="Retirer">×</button></span>`).join('');

export function richHtml(id,placeholder=''){
 return `<div class="rf">
  <div class="rf-bar">
   ${TOOLS.map(([c,l,t])=>`<button type="button" class="rf-btn" data-rf-cmd="${c}" data-rf-id="${id}" title="${t}">${l}</button>`).join('')}
   <button type="button" class="rf-btn" data-rf-emo="${id}" title="Emojis">😊</button>
   <button type="button" class="rf-btn" data-rf-attach="${id}" title="Joindre un document">📎</button>
   <input type="file" multiple hidden accept="${ACCEPT}" data-rf-file="${id}">
  </div>
  <div class="rf-emo" data-rf-emos="${id}" hidden>${EMOJIS.map(e=>`<button type="button" class="rf-eb" data-rf-ins="${id}" data-e="${e}">${e}</button>`).join('')}</div>
  <div class="rf-edit" id="rf-${id}" contenteditable="true" role="textbox" aria-multiline="true" data-ph="${esc(placeholder)}"></div>
  <div class="rf-files" data-rf-list="${id}">${listHtml(id)}</div>
 </div>`;
}

function run(cmd){
 const cur=()=>String(document.queryCommandValue('formatBlock')||'').toLowerCase().replace(/[<>]/g,'');
 switch(cmd){
  case 'h':document.execCommand('formatBlock',false,cur()==='h3'?'p':'h3');break;
  case 'quote':document.execCommand('formatBlock',false,cur()==='blockquote'?'p':'blockquote');break;
  default:document.execCommand(cmd,false,null);
 }
}

const b64=f=>new Promise((ok,ko)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=()=>ko(new Error('Lecture impossible.'));r.readAsDataURL(f)});

// Les boutons de mise en forme ne prennent pas le focus : la sélection du texte est conservée.
document.addEventListener('mousedown',e=>{if(e.target.closest?.('.rf-bar,.rf-emo'))e.preventDefault()});

document.addEventListener('click',e=>{
 const c=e.target.closest?.('[data-rf-cmd]');
 if(c){edit(c.dataset.rfId)?.focus();run(c.dataset.rfCmd);return}
 const em=e.target.closest?.('[data-rf-emo]');
 if(em){document.querySelector(`[data-rf-emos="${em.dataset.rfEmo}"]`)?.toggleAttribute('hidden');return}
 const ins=e.target.closest?.('[data-rf-ins]');
 if(ins){edit(ins.dataset.rfIns)?.focus();document.execCommand('insertText',false,ins.dataset.e);return}
 const at=e.target.closest?.('[data-rf-attach]');
 if(at){document.querySelector(`[data-rf-file="${at.dataset.rfAttach}"]`)?.click();return}
 const rm=e.target.closest?.('[data-rf-rm]');
 if(rm){const id=rm.dataset.rfRm,arr=FILES.get(id)||[];arr.splice(Number(rm.dataset.i),1);FILES.set(id,arr);paint(id)}
});

document.addEventListener('change',async e=>{
 const inp=e.target;
 if(!inp?.dataset?.rfFile)return;
 const id=inp.dataset.rfFile,picked=[...inp.files];inp.value='';
 const arr=FILES.get(id)||[];
 let total=arr.reduce((n,f)=>n+f.size,0);
 for(const f of picked){
  if(f.size>MAX_FILE){toast(`« ${f.name} » dépasse 2 Mo.`,false);continue}
  if(arr.length>=MAX_FILES){toast(`Maximum ${MAX_FILES} documents.`,false);break}
  if(total+f.size>MAX_TOTAL){toast('Total : 6 Mo maximum par demande.',false);break}
  try{arr.push({filename:f.name,mime:f.type||'application/octet-stream',size:f.size,data:await b64(f)});total+=f.size}
  catch{toast(`« ${f.name} » illisible.`,false)}
 }
 FILES.set(id,arr);paint(id);
});

function paint(id){
 const box=document.querySelector(`[data-rf-list="${id}"]`);
 if(box)box.innerHTML=listHtml(id);
}

// Contenu saisi : HTML brut (nettoyé par le serveur) et texte pour contrôler qu’il n’est pas vide.
export function richRead(id){
 const el=edit(id);
 return {html:el?el.innerHTML:'',text:el?(el.innerText||'').trim():''};
}
export const richFiles=id=>[...(FILES.get(id)||[])];
export function richReset(id){
 const el=edit(id);
 if(el)el.innerHTML='';
 FILES.delete(id);
 paint(id);
}
