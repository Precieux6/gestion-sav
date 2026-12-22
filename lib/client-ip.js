// Adresse IP du client, pour les limites d’inscription et de connexion.
// Sur Vercel, le dernier élément de X-Forwarded-For est ajouté par la plateforme elle-même :
// les éléments précédents peuvent être fournis par le client, donc on ne retient que le dernier.
// À vérifier une fois en production (voir la note dans la réponse).
export function clientIp(req){
 const xff=String(req.headers['x-forwarded-for']||'')
  .split(',').map(s=>s.trim()).filter(Boolean);
 const ip=xff[xff.length-1]||req.socket?.remoteAddress||'inconnue';
 return String(ip).slice(0,64);
}
