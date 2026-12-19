// Thème serveur : le calcul des couleurs est partagé avec le navigateur (public/js/theme.js).
// Ce fichier y ajoute le contrôle des images du logo, qui doit se faire côté serveur.
import {effectiveTheme} from '../public/js/theme.js';
export * from '../public/js/theme.js';

export const LOGO_MAX_BYTES=120*1024;

// Signatures binaires : on ne se fie ni à l’extension ni au type annoncé par le navigateur. Le SVG n’y figure pas.
const SIGNATURES=[
 {mime:'image/png',ok:b=>b.length>=8&&b.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))},
 {mime:'image/jpeg',ok:b=>b.length>=3&&b[0]===0xff&&b[1]===0xd8&&b[2]===0xff},
 {mime:'image/webp',ok:b=>b.length>=12&&b.subarray(0,4).toString('latin1')==='RIFF'&&b.subarray(8,12).toString('latin1')==='WEBP'}
];
export function sniffImage(buf){const s=SIGNATURES.find(x=>x.ok(buf));return s?s.mime:null}

// Apparence de l’espace telle qu’elle est reçue par l’interface. customized=false : l’apparence par défaut s’applique.
export function themeInfo(sv){
 return {
  customized:!!sv.theme_primary,
  values:effectiveTheme({primary:sv.theme_primary,secondary:sv.theme_secondary,bg:sv.theme_bg,text:sv.theme_text})
 };
}
