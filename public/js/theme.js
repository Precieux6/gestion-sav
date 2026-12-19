// Thème par équipe : calcul des couleurs et contrôle du contraste. Fichier pur (sans DOM, sans import) :
// le serveur (lib/theme.js) et le navigateur (aperçu, application du thème) utilisent exactement le même calcul.

// Couleurs par défaut : celles de la feuille de style (app.css). Un espace qui n’a rien choisi les garde.
export const DEFAULT_THEME={primary:'#E8702A',secondary:'#6B4A36',bg:'#F5EBDD',text:'#3B2A20'};
// Seuil minimal du texte sur son fond (WCAG AA).
export const MIN_CONTRAST=4.5;
const LABEL={primary:'couleur principale',secondary:'couleur secondaire',bg:'fond',text:'texte'};
const WHITE='#FFFFFF',BLACK='#000000';

export const isHex=s=>typeof s==='string'&&/^#[0-9a-fA-F]{6}$/.test(s);
const toRgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const toHex=c=>'#'+c.map(v=>Math.round(Math.min(255,Math.max(0,v))).toString(16).padStart(2,'0')).join('').toUpperCase();
// Mélange deux couleurs : t=0 donne a, t=1 donne b.
const mix=(a,b,t)=>{const A=toRgb(a),B=toRgb(b);return toHex(A.map((v,i)=>v+(B[i]-v)*t))};
const lin=v=>{const x=v/255;return x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4)};
// Luminance relative (WCAG) et rapport de contraste entre deux couleurs.
export const luminance=h=>{const[r,g,b]=toRgb(h).map(lin);return 0.2126*r+0.7152*g+0.0722*b};
export const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};

// Éclaircit ou assombrit c, par petits pas, jusqu’à atteindre le contraste voulu face au fond other.
function adjust(c,other,min){
 const towards=luminance(other)>0.5?BLACK:WHITE;
 let out=c;
 for(let i=0;i<100&&contrast(out,other)<min;i++)out=mix(out,towards,0.04);
 return out;
}
// Noir ou blanc, selon celui qui contraste le plus avec le fond. Le résultat est toujours au-dessus de 4,5:1.
const pickText=bg=>contrast(WHITE,bg)>=contrast(BLACK,bg)?WHITE:BLACK;

// Complète une saisie partielle avec les couleurs par défaut, en mettant les valeurs en majuscules.
export function effectiveTheme(input){
 const v={...DEFAULT_THEME};
 for(const k of Object.keys(DEFAULT_THEME))if(isHex(input?.[k]))v[k]=input[k].toUpperCase();
 return v;
}

// Variables CSS des modes clair et sombre, dérivées des quatre couleurs de l’espace.
export function buildVars(input){
 const {primary:p,secondary:s,bg,text}=effectiveTheme(input);
 // Mode clair
 const card=mix(bg,WHITE,0.55);
 const light={
  '--bg':bg,'--card':card,'--card2':mix(bg,BLACK,0.05),'--cl':mix(bg,BLACK,0.1),'--line':mix(bg,BLACK,0.2),
  '--tx':text,'--m':adjust(mix(text,bg,0.3),card,MIN_CONTRAST),
  '--br':adjust(s,card,MIN_CONTRAST),'--cr':pickText(adjust(s,card,MIN_CONTRAST)),
  '--or':adjust(p,card,MIN_CONTRAST),'--orb':adjust(p,WHITE,MIN_CONTRAST),
  '--in':WHITE
 };
 // Mode sombre : fond assombri, texte éclairci jusqu’au contraste voulu, accents éclaircis si besoin.
 const dbg=mix(bg,BLACK,0.85),dcard=mix(dbg,WHITE,0.06);
 const dtx=adjust(mix(bg,WHITE,0.88),dcard,MIN_CONTRAST);
 const dbr=adjust(s,dcard,MIN_CONTRAST);
 const dark={
  '--bg':dbg,'--card':dcard,'--card2':mix(dbg,WHITE,0.1),'--cl':mix(dbg,WHITE,0.16),'--line':mix(dbg,WHITE,0.24),
  '--tx':dtx,'--m':adjust(mix(dtx,dbg,0.35),dcard,MIN_CONTRAST),
  '--br':dbr,'--cr':pickText(dbr),
  '--or':adjust(p,dbg,MIN_CONTRAST),'--orb':light['--orb'],
  '--in':mix(dbg,WHITE,0.12)
 };
 return {light,dark};
}

// Contrôle d’un thème saisi. Tout ou rien : une seule couleur invalide refuse l’ensemble.
export function checkTheme(input){
 const value={};
 for(const k of Object.keys(LABEL)){
  if(!isHex(input?.[k]))return {ok:false,error:`Couleur invalide (${LABEL[k]}) : utilisez le format #RRGGBB.`};
  value[k]=input[k].toUpperCase();
 }
 const ratio=contrast(value.text,value.bg);
 if(ratio<MIN_CONTRAST)return {ok:false,ratio,value,
  error:`Contraste insuffisant entre le texte et le fond : ${ratio.toFixed(2).replace('.',',')}:1 (minimum 4,5:1).`};
 return {ok:true,ratio,value};
}

// Déclarations CSS « --nom:valeur » à partir d’un objet de variables.
export const declOf=o=>Object.entries(o).map(([k,v])=>`${k}:${v}`).join(';');

// Feuille complète du thème : le mode clair sur :root, le mode sombre sur [data-theme=dark].
export function cssFor(input){
 const {light,dark}=buildVars(input);
 return `:root{${declOf(light)}}\n[data-theme=dark]{${declOf(dark)}}`;
}
