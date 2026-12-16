import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import pg from 'pg';

const file=process.argv[2];
if(!file)throw new Error('Informe um arquivo XML de resposta DF-e controlada.');
const url=new URL(process.env.TR_CONTROL_LOCAL_ADMIN_DATABASE_URL??'');
if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||url.port!=='55462'||
 !/^\/tr_control_r203_fiscal_integration_\d{8}$/.test(url.pathname))
 throw new Error('Importação permitida somente na base local R20.3 sintética.');
const xml=await readFile(path.resolve(file),'utf8');
if(Buffer.byteLength(xml,'utf8')>2000000)throw new Error('Resposta DF-e excede 2 MB.');
const parsed=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',
 path.resolve('scripts/Fiscal-Parse-Dfe-Response.ps1')],
 {input:xml,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:8*1024*1024});
if(parsed.status!==0)throw new Error(parsed.stderr.trim()||'Resposta DF-e recusada.');
const result=JSON.parse(parsed.stdout);
assert(['137','138','656'].includes(result.status));
const hash=value=>createHash('sha256').update(value,'utf8').digest('hex');
const documents=result.documents.map(doc=>({nsu:doc.nsu,schema:doc.schema,xml:doc.xml,sha256:hash(doc.xml),metadata:doc.metadata}));
const client=new pg.Client({connectionString:url.href,connectionTimeoutMillis:5000,statement_timeout:15000});
try{
 await client.connect();await client.query('begin');
 const scope=await client.query('select company_id,id as branch_id from public.branches order by created_at,id limit 2');
 if(scope.rows.length!==1)throw new Error('Base R20.3 não possui escopo demonstrativo único.');
 const {company_id,branch_id}=scope.rows[0];
 const recorded=await client.query('select public.record_controlled_dfe_response($1,$2,$3,$4,$5,$6,$7::jsonb) as inserted',
  [company_id,branch_id,result.status,result.ult_nsu,result.max_nsu,hash(xml),JSON.stringify(documents)]);
 for(const doc of documents){
  const m=doc.metadata;
  if(m?.availability!=='summary_only')continue;
  const updated=await client.query(`update public.fiscal_dfe_inbox set supplier_cnpj=$5,supplier_name=$6,
   access_key=$7,issued_at=$8,total_cents=$9,document_number=$10,series=$11,availability=$12,
   import_state=$13 where company_id=$1 and branch_id=$2 and environment='synthetic'
   and nsu=$3 and sha256=$4`,[company_id,branch_id,doc.nsu,doc.sha256,m.supplier_cnpj,
    m.supplier_name,m.access_key,m.issued_at,m.total_cents,m.number,m.series,m.availability,m.import_state]);
  if(updated.rowCount!==1)throw new Error('Resumo DF-e divergente ou não encontrado.');
 }
 await client.query('commit');
 console.log(JSON.stringify({environment:'synthetic',status:result.status,ult_nsu:result.ult_nsu,
  documents_added:recorded.rows[0].inserted,official_authorization:false}));
}catch(error){await client.query('rollback').catch(()=>{});throw error;}
finally{await client.end().catch(()=>{});}
