import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import path from 'node:path';
import pg from 'pg';

const connectionString=process.env.TR_CONTROL_LOCAL_ADMIN_DATABASE_URL;
if(!connectionString)throw new Error('URL local de administração ausente.');
const client=new pg.Client({connectionString});
const script=path.resolve('scripts/Fiscal-Test-Certificate.ps1');
const helper=(action,scope)=>new Promise((resolve,reject)=>{
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',script,'-Action',action],{windowsHide:true,stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
 child.stdout.on('data',value=>stdout+=value);child.stderr.on('data',value=>stderr+=value);
 child.on('error',reject);child.on('close',code=>code===0?resolve(JSON.parse(stdout)):reject(new Error(stderr.trim()||`Certificate helper ${code}`)));
 child.stdin.end(JSON.stringify(scope),'utf8');
});
await client.connect();
let scope;
try{
 const {rows}=await client.query(`select cm.user_id,cm.company_id,b.id as branch_id
  from public.company_memberships cm join public.branches b on b.company_id=cm.company_id
  where cm.role='owner' and cm.status='active' order by cm.created_at limit 1`);
 if(rows.length!==1)throw new Error('Gestor sintético não identificado.');
 scope={company_id:rows[0].company_id,branch_id:rows[0].branch_id,storage_id:randomUUID()};
 const active=await client.query('select id from public.fiscal_test_certificates where company_id=$1 and branch_id=$2 and active',[scope.company_id,scope.branch_id]);
 if(active.rows.length){console.log('Certificado de teste R20.1 já presente; nenhuma substituição.');process.exitCode=0;}
 else{
  const cert=await helper('CreateTest',scope);
  try{
   const signed=await helper('SignTest',scope);
   if(!signed.signature_valid||!signed.tampering_rejected)throw new Error('Assinatura sintética inválida.');
   await client.query('begin');
   await client.query("select set_config('request.jwt.claim.sub',$1,false)",[rows[0].user_id]);
   await client.query('set local role authenticated');
   const result=await client.query('select public.register_fiscal_test_certificate($1,$2,$3,$4,$5,$6,$7,$8) as id',
    [scope.company_id,scope.branch_id,scope.storage_id,cert.thumbprint,cert.subject,cert.issuer,cert.not_before,cert.not_after]);
   await client.query('select public.record_fiscal_test_signature($1,$2)',[result.rows[0].id,'ok']);
   await client.query('commit');
   console.log('Certificado sintético R20.1 protegido por DPAPI, vinculado e assinatura local validada.');
  }catch(error){await client.query('rollback').catch(()=>{});await helper('RemoveTest',scope).catch(()=>{});throw error;}
 }
}finally{await client.end();}
