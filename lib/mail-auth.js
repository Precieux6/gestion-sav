// Vérifie l’authenticité d’un courriel entrant (DKIM et DMARC), sans dépendre de l’adresse IP de l’expéditeur.
// Un message est « vérifié » si sa signature DKIM est valide et alignée sur le domaine de l’expéditeur affiché.
// Une erreur ou un dépassement de délai donne « non vérifié » : le ticket reste créé, mais l’agent doit confirmer l’expéditeur avant envoi.
import mailauth from 'mailauth';

const {authenticate}=mailauth;
const TIMEOUT_MS=6000;

// Deux domaines sont alignés s’ils sont identiques ou si l’un est sous-domaine de l’autre.
const aligned=(fromDom,sigDom)=>{
 if(!fromDom||!sigDom)return false;
 return fromDom===sigDom||fromDom.endsWith('.'+sigDom)||sigDom.endsWith('.'+fromDom);
};

export async function senderVerified(raw,fromAddr){
 const fromDom=String(fromAddr||'').split('@')[1]?.toLowerCase()||'';
 if(!fromDom)return false;
 let timer;
 try{
  const res=await Promise.race([
   authenticate(raw,{sender:fromAddr}),
   new Promise((_,rej)=>{timer=setTimeout(()=>rej(new Error('délai dépassé')),TIMEOUT_MS)})
  ]);
  // DMARC réussi : la signature DKIM est alignée (SPF n’est pas évalué sans adresse IP).
  if(res?.dmarc?.status?.result==='pass')return true;
  // Repli : une signature DKIM valide alignée sur le domaine affiché, même sans enregistrement DMARC.
  return (res?.dkim?.results||[]).some(r=>
   r?.status?.result==='pass'&&aligned(fromDom,String(r.signingDomain||'').toLowerCase()));
 }catch(e){
  console.error('authentification courriel :',e.message);
  return false;
 }finally{
  clearTimeout(timer);
 }
}
