// Synthetic UI smoke fixture. Run only against an isolated demo database copy.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dataDir=path.resolve(process.argv[2]??path.join(root,'dist','candidates','r26','v3-smoke-pgdata'));
const parser=path.resolve(process.argv[3]??path.join(root,'scripts','Parse-NFe-Xml.ps1'));
const xml=await readFile(path.join(root,'scripts','fixtures','r26-v3-nfe-sintetica.xml'),'utf8');
const parsed=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',parser],
  {input:xml,encoding:'utf8',windowsHide:true});
if(parsed.status!==0)throw new Error(parsed.stderr);
const document=JSON.parse(parsed.stdout);
const db=new PGlite(dataDir,{extensions:{pgcrypto,pg_trgm,unaccent}});
try{
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",['00000000-0000-4000-8000-000000000099']);
  const scope=(await db.query('select company_id,branch_id from public.commercial_documents where id=$1',
    ['9933ecac-f257-4f3c-b563-9a7b25209691'])).rows[0];
  const result=await db.query('select public.stage_nfe_import_v3($1,$2,$3::jsonb,$4,$5) as id',
    [scope.company_id,scope.branch_id,JSON.stringify(document),xml,createHash('sha256').update(xml).digest('hex')]);
  const other=(await db.query('select id from public.branches where company_id=$1 and id<>$2 limit 1',
    [scope.company_id,scope.branch_id])).rows[0];
  console.log(JSON.stringify({companyId:scope.company_id,branchId:scope.branch_id,otherBranchId:other?.id,importId:result.rows[0].id}));
}finally{await db.close();}
