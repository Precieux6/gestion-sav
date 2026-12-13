import jwt from 'jsonwebtoken';
export const sign=u=>jwt.sign({id:u.id,sid:u.service_id,role:u.role,name:u.name,email:u.email},process.env.JWT_SECRET,{expiresIn:'7d'});
export const setCookie=(res,t)=>res.setHeader('Set-Cookie',`sav=${t}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`);
export function user(req){const m=(req.headers.cookie||'').match(/(?:^|; )sav=([^;]+)/);if(!m)return null;try{return jwt.verify(m[1],process.env.JWT_SECRET)}catch{return null}}

// Anti-CSRF en complément de SameSite=Lax : une écriture dont l’en-tête Origin vient d’un autre site est refusée.
function sameOrigin(req){
 if(['GET','HEAD','OPTIONS'].includes(req.method))return true;
 const o=req.headers.origin;
 if(!o)return true;
 const host=String(req.headers['x-forwarded-host']||req.headers.host||'').split(',')[0].trim();
 try{return new URL(o).host===host}catch{return false}
}

export function need(req,res,role){
 if(!sameOrigin(req)){res.status(403).json({error:'Origine non autorisée'});return null}
 const u=user(req);
 if(!u){res.status(401).json({error:'Non connecté'});return null}
 if(role&&u.role!==role){res.status(403).json({error:'Réservé au propriétaire'});return null}
 return u;
}
