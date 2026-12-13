import {promises as dns} from 'node:dns';
import {session} from '../lib/actor.js';

// Vérifie SPF, DKIM et DMARC du domaine de la plateforme. Lecture seule, propriétaire uniquement.
const txt=async name=>{try{return (await dns.resolveTxt(name)).map(p=>p.join(''))}catch{return []}};
const cname=async name=>{try{return await dns.resolveCname(name)}catch{return []}};

export default async function h(req,res){
 const s=await session(req,res);if(!s)return;
 if(s.me.role!=='owner')return res.status(403).json({error:'Réservé au propriétaire.'});
 if(req.method!=='GET')return res.status(405).end();
 const d=String(process.env.INBOUND_DOMAIN||'').toLowerCase();
 if(!d)return res.json({domain:'',spf:false,dkim:false,dmarc:false});
 try{
  const selector=process.env.DKIM_SELECTOR||'mail';
  const inc=(process.env.SPF_INCLUDE||'brevo').toLowerCase();
  const spfRecords=(await txt(d)).filter(v=>/^v=spf1\b/i.test(v));
  const spf=spfRecords.length===1&&spfRecords[0].toLowerCase().includes(inc);
  const dk=`${selector}._domainkey.${d}`;
  const dkim=(await txt(dk)).some(v=>/v=DKIM1/i.test(v))||(await cname(dk)).length>0;
  const dmarc=(await txt(`_dmarc.${d}`)).some(v=>/^v=DMARC1/i.test(v));
  return res.json({domain:d,spf,dkim,dmarc});
 }catch(e){
  console.error(e);
  res.status(500).json({error:'Vérification DNS impossible.'});
 }
}
