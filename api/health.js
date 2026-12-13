import {q} from '../lib/db.js';
export default async function h(req,res){try{await q('select 1');res.json({ok:true,db:true})}catch(e){res.status(500).json({ok:false,db:false})}}
