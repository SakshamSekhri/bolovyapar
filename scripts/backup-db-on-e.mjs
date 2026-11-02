import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, statSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve, sep, join } from 'node:path';

const workspace=resolve(import.meta.dirname,'..');
const target=resolve(process.argv[2]??join(workspace,'backups'));
if(!target.startsWith(workspace+sep)) throw new Error('Backups must stay inside the E: BoloVyapar workspace');
if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing from backend/.env');
const database=new URL(process.env.DATABASE_URL);
const bin=join(workspace,'.tools','pgsql17','bin','pg_dump.exe');
const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\..*/,'Z');
mkdirSync(target,{recursive:true});
const file=join(target,`bolovyapar-${stamp}.dump`);
const env={...process.env,PGHOST:database.hostname,PGPORT:database.port||'5432',
  PGDATABASE:database.pathname.slice(1),PGUSER:decodeURIComponent(database.username),
  PGPASSWORD:decodeURIComponent(database.password),PGSSLMODE:'verify-full',
  PGSSLROOTCERT:join(workspace,'backend','certs','supabase-root-2021.crt')};
await new Promise((done,reject)=>{
  const child=spawn(bin,['--format=custom','--no-owner','--no-acl','--file',file],{env,stdio:['ignore','ignore','pipe']});
  let errors='';child.stderr.on('data',(bytes)=>{errors+=bytes.toString();});
  child.on('error',reject);child.on('close',(exitCode)=>{
    if(exitCode!==0) reject(new Error(`pg_dump failed: ${errors.slice(-1200)}`)); else done();
  });
}).catch((error)=>{try{unlinkSync(file);}catch{}throw error;});
const hash=createHash('sha256');
for await(const chunk of createReadStream(file)) hash.update(chunk);
const manifest={created_at:new Date().toISOString(),size_bytes:statSync(file).size,sha256:hash.digest('hex')};
writeFileSync(`${file}.json`,JSON.stringify(manifest,null,2));
console.log(`Backup complete: ${file} (${manifest.size_bytes} bytes)`);
