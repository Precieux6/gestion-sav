// Worker Cloudflare : reçoit TOUS les e-mails du domaine (règle "Catch-all") et les transmet à la plateforme.
// Variables du Worker : INBOUND_URL = https://votre-projet.vercel.app/api/inbound   et   INBOUND_SECRET (type "Secret").
export default {
 async email(message, env) {
  if (message.rawSize > 4000000) { message.setReject('Message trop volumineux (4 Mo maximum)'); return; }
  const raw = await new Response(message.raw).arrayBuffer();
  const r = await fetch(env.INBOUND_URL, {method:'POST', headers:{'x-secret':env.INBOUND_SECRET,'x-recipient':message.to,'content-type':'application/octet-stream'}, body:raw});
  if (r.status === 404) message.setReject('Adresse inconnue');
  else if (!r.ok) message.setReject('Service momentanément indisponible, réessayez plus tard');
 }
};
