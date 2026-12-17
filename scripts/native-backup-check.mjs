// Optional, isolated Windows integration check. No existing DB URL, port, service or backup is accepted.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve, dirname } from 'node:path';
import pg from 'pg';

if(process.platform!=='win32')throw Error('Este teste usa PowerShell e DPAPI no Windows.');
const repo=resolve(import.meta.dirname,'..');
const bin=resolve(process.env.TR_TEST_PG_BIN || join(repo,'dist','TR-Control-Server','postgres','bin'));
const root=join(repo,'.local-demo');
const archive=resolve(process.env.TR_TEST_PG_ARCHIVE || join(root,'server-inputs','postgresql-17.12-4-windows-x64-binaries.zip'));
const pkg=await readFile(join(repo,'scripts','package-server-windows.ps1'),'utf8');
const sha=pkg.match(/\$expectedPg = '([0-9A-F]{64})'/)?.[1];
assert.ok(sha,'SHA-256 do PostgreSQL não encontrado no empacotador.');
const host='127.0.0.1';
const user='postgres';
// Let Windows PowerShell load its own built-in modules when invoked from pwsh.
const environment=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(PG|TR_CONTROL_|NODE_OPTIONS|PSModulePath)/i.test(key)));
const psArgs=['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned'];
const run=(program,args,extra={},quiet=false)=>execFileSync(program,args,{
  cwd:repo,windowsHide:true,stdio:quiet?'ignore':['ignore','pipe','pipe'],encoding:'utf8',timeout:90000,
  env:{...environment,PGHOSTADDR:host,PGCONNECT_TIMEOUT:'5',...extra},
});
const ps=(cmd,extra)=>run('powershell.exe',[...psArgs,'-Command',"$ErrorActionPreference='Stop'; "+cmd],extra);
const script=(name,...args)=>run('powershell.exe',[...psArgs,'-File',join(repo,'scripts',name),...args]);
const json=async file=>JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));

// Confirm the official archive and compare local executables with it before running them.
ps(`
  if ((Get-FileHash -LiteralPath $env:TEST_ZIP).Hash -ne $env:TEST_SHA) { throw 'ZIP divergente' }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip=[IO.Compression.ZipFile]::OpenRead($env:TEST_ZIP)
  try {
    foreach ($name in @('initdb','postgres','pg_ctl','pg_dump','pg_restore','psql','createdb')) {
      $entry=$zip.GetEntry('pgsql/bin/'+$name+'.exe')
      $stream=$entry.Open()
      try { $hash=(Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
      finally { $stream.Dispose() }
      if ((Get-FileHash -LiteralPath (Join-Path $env:TEST_BIN ($name+'.exe'))).Hash -ne $hash) {
        throw "Executável divergente: $name"
      }
    }
  }finally{$zip.Dispose()}
`,{TEST_ZIP:archive,TEST_SHA:sha,TEST_BIN:bin});
console.log('Arquivo EDB e sete executáveis validados.');
await mkdir(root,{recursive:true});
const dir=await mkdtemp(join(root,'native-backup-'));
const instances=[];
const passwords=[];
const secret=()=>{
  const value=randomBytes(32).toString('hex');
  passwords.push(value);
  return value;
};
async function freshPort(){
  const server=createServer();
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,host,ok));
  const port=server.address().port;
  await new Promise(ok=>server.close(ok));
  assert.ok(port>=1024 && instances.every(instance=>instance.port!==port));
  return port;
}
function ctl(instance,...args){
  run(join(bin,'pg_ctl.exe'),['-D',instance.data,'-w','-t','50',...args],{},true);
}
async function provision(label){
  const folder=join(dir,label);
  const data=join(folder,'data');
  const credentials=join(folder,'secrets');
  const port=await freshPort();
  const password=secret();
  const instance={folder,data,port,password};
  instances.push(instance);
  await mkdir(credentials,{recursive:true});
  await writeFile(join(folder,'instance.json'),JSON.stringify({Port:port,PgBin:bin,Database:'postgres'}),{flag:'wx'});
  ps(`ConvertTo-SecureString -String $env:TEST_PASSWORD -AsPlainText -Force | ConvertFrom-SecureString |
    Set-Content -LiteralPath $env:TEST_SECRET -Encoding ASCII -NoNewline`,
    {TEST_PASSWORD:password,TEST_SECRET:join(credentials,'postgres.dpapi')});
  const pwFile=join(folder,'initial.txt');
  await writeFile(pwFile,password+'\n',{mode:0o600,flag:'wx'});
  try{
    // Skip the initial fsync pass only for these disposable test directories.
    run(join(bin,'initdb.exe'),['-D',data,'--no-sync','--username='+user,'--auth=scram-sha-256','--encoding=UTF8','--locale=C','--pwfile='+pwFile]);
  }finally{await unlink(pwFile);}
  ctl(instance,'-l',join(folder,'server.log'),'-o','-h '+host+' -p '+port,'start');
  run(process.execPath,['scripts/init-local-db.mjs'],{
    TR_CONTROL_LOCAL_ADMIN_DATABASE_URL:`postgresql://${user}:${password}@${host}:${port}/postgres`,
    TR_CONTROL_LOCAL_RUNTIME_PASSWORD:secret(),
  });
  console.log('Cluster de teste pronto:',label);
  return instance;
}
async function withClient(instance,database,work){
  const client=new pg.Client({host,user,database,password:instance.password,port:instance.port,ssl:false,
    connectionTimeoutMillis:5000,statement_timeout:15000});
  await client.connect();
  try{return await work(client);}finally{await client.end();}
}
const sql=async(client,query,...args)=>(await client.query(query,args)).rows[0];
try{
  const source=await provision('source');
  const target=await provision('target');
  const backup=join(dir,'backup');
  const actor=randomUUID();
  const metricsSql=await readFile(join(repo,'scripts','backup-metrics.sql'),'utf8');
  const metrics=async client=>(await client.query({text:metricsSql,rowMode:'array'})).rows[0].join('|');
  const before=await withClient(source,'postgres',async client=>{
    await client.query('insert into auth.users(id) values($1)',[actor]);
    await client.query('set role authenticated');
    await client.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
    const {scope}=await sql(client,"select public.create_company_with_branch('Backup teste','Backup teste','52998224725','general','Matriz') as scope");
    const ids=[scope.company_id,scope.branch_id];
    const {product}=await sql(client,'select public.create_product_with_opening($1,$2,$3::jsonb,5) as product',...ids,
      {name:'Produto de teste',sku:'TESTE-01',unit:'UN',sale_price_cents:329,acquisition_cost_cents:130});
    const {session}=await sql(client,"select public.open_cash_session($1,$2,'Teste',0) as session",...ids);
    await sql(client,"select public.save_sale($1,$2,$3,'complete',$4::jsonb,$5::jsonb,null,0,0,null,gen_random_uuid(),null)",
      ...ids,session,JSON.stringify([{product_id:product,quantity:2,discount_cents:0}]),JSON.stringify([{method:'cash',amount_cents:658}]));
    await client.query('reset role');
    return metrics(client);
  });
  // Exercise the actual snapshot and verification wrappers, including DPAPI and the archive manifest.
  script('backup-native.ps1','-InstanceRoot',source.folder,'-BackupDir',backup);
  const files=await readdir(backup);
  const dump=join(backup,files.find(f=>f.endsWith('.dump')));
  const manifest=join(backup,files.find(f=>f.endsWith('.json')));
  const initial=await json(manifest);
  assert.equal(initial.restoreVerified,false);
  assert.equal(initial.snapshotMetrics,before);
  assert.equal(initial.sha256,createHash('sha256').update(await readFile(dump)).digest('hex').toUpperCase());
  ctl(source,'-m','fast','stop');
  script('verify-native-backup.ps1','-Archive',dump,'-TargetInstanceRoot',target.folder);
  const verified=await json(manifest);
  assert.equal(verified.restoreVerified,true);
  assert.match(verified.restoredDatabase,/^tr_control_verify_[a-f0-9]{12}$/);
  await withClient(target,verified.restoredDatabase,async client=>{
    assert.notEqual((await sql(client,'select system_identifier::text as id from pg_control_system()')).id,verified.sourceCluster);
    assert.equal(await metrics(client),before);
    assert.deepEqual(await sql(client,`select
      (select count(*)::int from public.sales where status='completed') as sales,
      (select sum(amount_cents)::int from public.sale_payments) as paid,
      (select sum(quantity)::int from public.stock_balances) as stock`),{sales:1,paid:658,stock:3});
  });
  console.log('Backup e restauração em dois clusters independentes aprovados.',verified.pgDumpVersion);
  console.log('Métricas conferidas:',before,'Bytes:',verified.bytes);
}catch(error){
  let message=String(error.stderr || error.message);
  for(const password of passwords)message=message.replaceAll(password,'[redigido]');
  console.error(message.slice(0,1000));
  process.exitCode=1;
}finally{
  for(const instance of instances){
    if(!existsSync(join(instance.data,'postmaster.pid')))continue;
    try{ctl(instance,'-m','fast','stop');}
    catch{console.error('Verifique o encerramento do cluster de teste em',instance.folder);process.exitCode=1;}
  }
  if(dirname(dir)===root && dir.startsWith(join(root,'native-backup-')) &&
      instances.every(instance=>!existsSync(join(instance.data,'postmaster.pid'))))
    await rm(dir,{recursive:true,force:true,maxRetries:5});
}
