// Sauvegarde des macros (propriétaire) : export JSON, puis import avec essai obligatoire avant écriture.
import {esc,S,api,reg,say,load,NAV,download} from './core.js';

// Entrée de menu réservée au propriétaire, placée avant « Journal ». Ajoutée ici pour ne pas modifier core.js.
const at=NAV.findIndex(n=>n[0]==='journal');
if(!NAV.some(n=>n[0]==='transferts'))NAV.splice(at<0?NAV.length:at,0,['transferts','Sauvegarde des macros',1]);

let PREVIEW=null; // résultat du dernier essai, affiché avant confirmation
let FILE=null;    // contenu du fichier vérifié, envoyé tel quel à l’import

const readText=f=>new Promise((ok,ko)=>{
 const r=new FileReader();
 r.onload=()=>ok(String(r.result));
 r.onerror=()=>ko(new Error('Lecture du fichier impossible.'));
 r.readAsText(f,'utf-8');
});

function previewHtml(p){
 const c=p.counts;
 const sk=(p.skipped||[]).map(s=>`<li>${esc(s)}</li>`).join('');
 return `<div class="note hi"><small>Essai · aucune donnée n’a été modifiée</small>
  <div class="kv"><span>Macros créées</span><span>${c.macros_created}</span></div>
  <div class="kv"><span>Macros mises à jour</span><span>${c.macros_updated}</span></div>
  <div class="kv"><span>Fiches créées</span><span>${c.kb_created}</span></div>
  <div class="kv"><span>Fiches mises à jour</span><span>${c.kb_updated}</span></div>
  <div class="kv"><span>Liens macro ↔ fiche</span><span>${c.links}</span></div>
  <div class="kv"><span>Éléments de bibliothèque</span><span>${c.library}</span></div>
  ${sk?`<p class="sec">Points d’attention</p><ul class="how">${sk}</ul>`:''}
 </div>
 <div class="acts"><button data-a="trApply">Importer maintenant</button><button class="g" data-a="trCancel">Annuler</button></div>`;
}

reg.views.transferts=async()=>`<h1>Sauvegarde des macros</h1>
 <div class="card"><p class="sec">Exporter</p>
  <p class="m">Télécharge un fichier JSON avec vos macros, votre base de connaissances (fiches et liens) et votre bibliothèque. Les documents de référence, les tickets et les membres ne sont pas inclus.</p>
  <div class="acts"><button data-a="trExport">Télécharger la sauvegarde</button></div>
 </div>
 <div class="card"><p class="sec">Importer</p>
  <p class="m">Choisissez un fichier exporté depuis cette plateforme. Un essai montre ce qui sera créé ou mis à jour avant toute écriture. L’import ne supprime rien : les macros et fiches de même nom sont mises à jour, les autres sont créées.</p>
  <div class="acts"><input type="file" id="trf" accept="application/json,.json"><button class="g" data-a="trPreview">Vérifier le fichier</button></div>
  ${PREVIEW?previewHtml(PREVIEW):''}
 </div>`;

reg.act.trExport=async()=>{
 try{
  const doc=await api('team?module=transfert&action=export');
  download(`sav-macros-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify(doc,null,2));
  say('Sauvegarde téléchargée.');
 }catch(e){say(e.message,false)}
 return load();
};

reg.act.trPreview=async()=>{
 const f=document.getElementById('trf')?.files?.[0];
 if(!f){say('Choisissez un fichier.',false);return load()}
 if(f.size>3*1024*1024){say('Fichier trop volumineux : 3 Mo maximum.',false);return load()}
 try{
  FILE=JSON.parse(await readText(f));
  PREVIEW=await api('team?module=transfert&action=import',{body:{data:FILE,dry:true}});
  say('Essai terminé. Vérifiez le détail avant d’importer.');
 }catch(e){
  PREVIEW=null;FILE=null;
  say(e instanceof SyntaxError?'Ce fichier n’est pas un JSON valide.':e.message,false);
 }
 return load();
};

reg.act.trApply=async()=>{
 if(!FILE){say('Vérifiez d’abord le fichier.',false);return load()}
 if(!confirm('Importer ce fichier ? Les macros et fiches de même nom seront mises à jour.'))return load();
 try{
  const r=await api('team?module=transfert&action=import',{body:{data:FILE,dry:false}});
  const c=r.counts;
  say(`Import terminé : ${c.macros_created} macro(s) créée(s), ${c.macros_updated} mise(s) à jour, ${c.kb_created+c.kb_updated} fiche(s), ${c.library} élément(s) de bibliothèque.`);
  PREVIEW=null;FILE=null;
 }catch(e){say(e.message,false)}
 return load();
};

reg.act.trCancel=()=>{PREVIEW=null;FILE=null;return load()};
