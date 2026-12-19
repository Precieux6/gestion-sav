// Avatars uniques : une illustration par adresse e-mail, générée dans le navigateur.
// Même adresse = même avatar, à chaque message et sur chaque écran. Aucun appel externe, aucune photo, rien à stocker.
// Les illustrations sont des silhouettes stylisées, jamais des portraits réalistes.

// Empreinte stable (FNV-1a 32 bits) : une même chaîne donne toujours le même nombre.
const fnv=s=>{
 let h=0x811c9dc5;
 for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}
 return h>>>0;
};

// Générateur pseudo-aléatoire déterministe (mulberry32) : une graine donne toujours la même suite.
const rng=seed=>{
 let a=seed>>>0;
 return ()=>{
  a=(a+0x6D2B79F5)|0;
  let t=Math.imul(a^(a>>>15),1|a);
  t=(t+Math.imul(t^(t>>>7),61|t))^t;
  return ((t^(t>>>14))>>>0)/4294967296;
 };
};

const SKIN=['#F1C7A5','#E0AC80','#C68A5C','#A86B43','#8D5A37','#6B4128','#F6D7BC','#D9A27A'];
const HAIR=['#1F1611','#3B2A20','#5A3A22','#8A5A2B','#B58A4E','#2B2B2B','#7A2E1E','#D9C6A5','#4B3B6B'];
const CLOTH=['#E8702A','#2E7D32','#1565C0','#6A1B9A','#B3261E','#00838F','#AD6A00','#5D4037','#37474F','#C2185B','#558B2F','#283593'];
const BG=['#FBE3C8','#DDEBF7','#E6F2E8','#F1E4F7','#FFF0D6','#E0F4F4','#F5E1E1','#E9E5F5'];
const INK='#2B1B12';

// Coiffures : une partie est dessinée derrière le visage (back), l’autre devant (front).
const HAIR_STYLES=[
 {back:null,front:c=>`<path d="M19 27 Q18 11 32 10 Q46 11 45 27 Q41 19 32 18 Q23 19 19 27Z" fill="${c}"/>`},
 {back:c=>`<path d="M17 30 Q15 8 32 8 Q49 8 47 30 L47 47 Q32 51 17 47Z" fill="${c}"/>`,front:c=>`<path d="M19 26 Q21 13 32 13 Q43 13 45 26 Q38 19 32 19 Q26 19 19 26Z" fill="${c}"/>`},
 {back:c=>`<circle cx="32" cy="9" r="6" fill="${c}"/>`,front:c=>`<path d="M19 27 Q19 13 32 12 Q45 13 45 27 Q40 19 32 19 Q24 19 19 27Z" fill="${c}"/>`},
 {back:c=>`<circle cx="22" cy="14" r="6" fill="${c}"/><circle cx="32" cy="10" r="6" fill="${c}"/><circle cx="42" cy="14" r="6" fill="${c}"/>`,front:c=>`<path d="M19 26 Q20 16 32 16 Q44 16 45 26 Q40 20 32 20 Q24 20 19 26Z" fill="${c}"/>`},
 {back:null,front:c=>`<path d="M18 28 Q17 11 34 10 Q47 12 46 28 Q44 19 36 18 Q26 17 22 22 Q20 25 18 28Z" fill="${c}"/>`},
 {back:null,front:null}
];

const cache=new Map();

// Avatar SVG pour une adresse (ou, à défaut, un nom). Renvoie une chaîne HTML sûre : les couleurs viennent des listes ci-dessus.
export function avatarSvg(email,name){
 const key=String(email||name||'?').trim().toLowerCase();
 if(cache.has(key))return cache.get(key);

 const r=rng(fnv(key));
 const pick=a=>a[Math.floor(r()*a.length)];
 const skin=pick(SKIN),hair=pick(HAIR),cloth=pick(CLOTH),bg=pick(BG);
 const style=HAIR_STYLES[Math.floor(r()*HAIR_STYLES.length)];
 const smile=r()<0.6;
 const eyeGap=Math.round(4+r()*2);
 const ears=r()<0.5;
 const mouth=smile?'M28 36 Q32 39.5 36 36':'M28.5 36.5 L35.5 36.5';
 const back=style.back?style.back(hair):'';
 const front=style.front?style.front(hair):'';

 const svg=`<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Avatar">
<rect width="64" height="64" fill="${bg}"/>
<path d="M11 64 Q11 46 32 44 Q53 46 53 64Z" fill="${cloth}"/>
<rect x="28" y="37" width="8" height="9" rx="3" fill="${skin}"/>
${back}
<ellipse cx="32" cy="27" rx="12" ry="13.5" fill="${skin}"/>
${ears?`<ellipse cx="19.5" cy="28" rx="1.8" ry="2.6" fill="${skin}"/><ellipse cx="44.5" cy="28" rx="1.8" ry="2.6" fill="${skin}"/>`:''}
${front}
<circle cx="${32-eyeGap}" cy="27" r="1.6" fill="${INK}"/>
<circle cx="${32+eyeGap}" cy="27" r="1.6" fill="${INK}"/>
<path d="${mouth}" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>
</svg>`;

 cache.set(key,svg);
 return svg;
}
