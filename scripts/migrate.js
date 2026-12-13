import fs from 'node:fs';import pg from 'pg';
const c=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
await c.connect();await c.query(fs.readFileSync(new URL('../db/schema.sql',import.meta.url),'utf8'));await c.end();console.log('Base prête.');
