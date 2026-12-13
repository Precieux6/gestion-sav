const RESERVED=new Set(['admin','administrator','support','postmaster','abuse','noreply','no-reply','mailer-daemon','root','info','contact','hello','billing','security','dmarc','webmaster','hostmaster','sav','help','www','mail','smtp','api','test']);
export const cleanSlug=s=>String(s||'').toLowerCase().trim();
export function slugError(s){
 if(!/^[a-z][a-z0-9-]{2,23}$/.test(s)||s.endsWith('-')||s.includes('--'))return 'L’adresse doit faire 3 à 24 caractères : lettres minuscules, chiffres et tirets, en commençant par une lettre.';
 if(RESERVED.has(s))return 'Ce nom est réservé, choisissez-en un autre.';
 return null;
}
