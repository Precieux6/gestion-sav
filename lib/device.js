// Appareil d’envoi, déduit des en-têtes X-Mailer et User-Agent. Indicatif : beaucoup de webmails n’en envoient aucun.
const hv=(h,k)=>{const v=h?.get?.(k);return String(v&&typeof v==='object'&&'value' in v?v.value:v??'')};

export function deviceOf(headers){
 const s=(hv(headers,'x-mailer')+' '+hv(headers,'user-agent')).toLowerCase();
 if(!s.trim())return 'Non déterminé';
 if(/iphone|ipad|ipod/.test(s))return 'iPhone ou iPad';
 if(/android/.test(s))return 'Android';
 if(/mobile/.test(s))return 'Téléphone';
 if(/macintosh|mac os|macos|apple mail/.test(s))return 'Mac';
 if(/windows/.test(s))return 'Ordinateur (Windows)';
 if(/linux/.test(s))return 'Ordinateur (Linux)';
 if(/outlook|thunderbird|microsoft/.test(s))return 'Ordinateur (logiciel de messagerie)';
 return 'Non déterminé';
}
