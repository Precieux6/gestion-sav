// Décide si un courrier entrant doit être ignoré (réponse automatique, absence, rapport d'échec, etc.)
const BAD_FROM=/^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?|notifications?)@/i;
const BAD_SUBJ=/^\s*(automatic reply|auto(matic)?[ -]?reply|autoreply|auto:|r[ée]ponse automatique|absence|out of office|undeliverable|delivery (status|failure)|returned mail|failure notice|mail delivery)/i;
const val=(h,k)=>{const v=h.get(k);return String(v&&typeof v==='object'&&'value' in v?v.value:v??'').toLowerCase()};
export function ignoreReason(m,supportEmail){
 const h=m.headers,from=(m.from?.value?.[0]?.address||'').toLowerCase();
 if(!from)return 'Expéditeur absent';
 if(from===String(supportEmail||'').toLowerCase())return 'Message venant de votre propre adresse';
 const as=val(h,'auto-submitted');
 if(as&&as!=='no')return 'Réponse automatique (Auto-Submitted)';
 if(h.has('x-auto-response-suppress'))return 'Réponse automatique (Exchange)';
 if(/bulk|junk|list|auto_reply/.test(val(h,'precedence')))return 'Courrier en masse ou automatique (Precedence)';
 if(h.has('x-autoreply')||h.has('x-autorespond'))return 'Réponse automatique (X-Autoreply)';
 if(h.has('list-id')||h.has('list-unsubscribe'))return 'Liste de diffusion ou newsletter';
 if(val(h,'content-type').startsWith('multipart/report'))return 'Rapport de livraison';
 if(BAD_FROM.test(from))return 'Adresse système ou « ne-pas-répondre »';
 if(BAD_SUBJ.test(m.subject||''))return 'Message d’absence ou automatique (objet)';
 return null;
}
