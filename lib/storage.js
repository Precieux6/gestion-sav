import {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand} from '@aws-sdk/client-s3';
import {randomUUID} from 'node:crypto';

// Stockage des pièces jointes dans Cloudflare R2 (API compatible S3).
// Si une variable manque, storageEnabled() renvoie false et tout reste dans la base.
const cfg=()=>({
 acc:process.env.R2_ACCOUNT_ID,
 key:process.env.R2_ACCESS_KEY_ID,
 secret:process.env.R2_SECRET_ACCESS_KEY,
 bucket:process.env.R2_BUCKET
});

export const storageEnabled=()=>{const c=cfg();return !!(c.acc&&c.key&&c.secret&&c.bucket)};

let client=null;
function s3(){
 if(!client){
  const c=cfg();
  client=new S3Client({
   region:'auto',
   endpoint:`https://${c.acc}.r2.cloudflarestorage.com`,
   credentials:{accessKeyId:c.key,secretAccessKey:c.secret},
   forcePathStyle:true
  });
 }
 return client;
}

// Clé d’objet : un dossier par service, un nom aléatoire (aucun nom client dans l’adresse).
export const newKey=sid=>`svc/${sid}/${randomUUID()}`;

export async function putBytes(key,buf,mime){
 await s3().send(new PutObjectCommand({
  Bucket:cfg().bucket,Key:key,Body:buf,ContentType:mime||'application/octet-stream',ContentLength:buf.length
 }));
}

export async function getBytes(key){
 const r=await s3().send(new GetObjectCommand({Bucket:cfg().bucket,Key:key}));
 const chunks=[];
 for await(const c of r.Body)chunks.push(c);
 return Buffer.concat(chunks);
}

export async function deleteBytes(key){
 await s3().send(new DeleteObjectCommand({Bucket:cfg().bucket,Key:key}));
}
