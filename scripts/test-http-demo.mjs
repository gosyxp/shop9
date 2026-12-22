import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { prepareDemoApp } from './prepare-demo-app.mjs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root=resolve(import.meta.dirname,'..');
const distDir=process.env.TR_CONTROL_BUILD_DIST_DIR || '.next';
const packaged=distDir==='.next-package' || process.env.TR_CONTROL_PACKAGE==='1';
const folder=await mkdtemp(join(tmpdir(),'tr-control-http-'));
const cwd=packaged?join(folder,'app'):root;
if(packaged){
  try {
    const demo=await prepareDemoApp(root,distDir);
    await mkdir(cwd);
    await demo.copyTo(cwd);
    console.log('Standalone isolado',demo.buildId,'com',demo.migrations.length,'migrações.');
  } catch(error) {
    await rm(folder,{recursive:true,force:true});
    throw error;
  }
}
const probe=createServer().listen(0,'127.0.0.1');
await once(probe,'listening');
const {port}=probe.address();
await new Promise(ok=>probe.close(ok));
const origin='http://127.0.0.1:'+port;
const args=packaged?['server.js']:['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)];
const child=spawn(process.execPath,args,{
  cwd,windowsHide:true,stdio:'inherit',env:{...process.env,NEXT_TELEMETRY_DISABLED:'1',PORT:String(port),NODE_PATH:'',
    HOSTNAME:'127.0.0.1',TR_CONTROL_MODE:'',TR_CONTROL_DEMO_PORTABLE:'1',TR_CONTROL_DEMO_DATA_DIR:join(folder,'pg'),
    NEXT_PUBLIC_SUPABASE_URL:'',NEXT_PUBLIC_SUPABASE_ANON_KEY:'',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'',
    TR_CONTROL_LOCAL_DATABASE_URL:'',TR_CONTROL_PACKAGE:'',TR_CONTROL_BUILD_DIST_DIR:distDir}});
const exited=once(child,'exit');
let passed=0;
const failures=[];
async function check(path,kind='html') {
  const res=await fetch(origin+path,{redirect:'manual',signal:AbortSignal.timeout(90000)});
  const content=Buffer.from(await res.arrayBuffer());
  const body=content.toString('utf8');
  try {
    assert.equal(res.status,200,'HTTP '+res.status+' '+(res.status===200?'':body.slice(0,100)));
    assert.ok(content.length>0);
    if(kind==='html'){
      assert.match(res.headers.get('content-type'),/text\/html/);
      assert.doesNotMatch(body,/data-dgst="|id="__next_error__"|NEXT_REDIRECT/);
      assert.doesNotMatch(body,/<(?:img|script|link)\b[^>]*\s(?:src|href)=["']https?:\/\//i,'Recurso de rede externo');
    } else if(kind==='pdf')assert.equal(body.slice(0,5),'%PDF-');
    else if(kind==='csv')assert.match(body,/Vendedor/);
    else if(kind==='search')assert.ok(JSON.parse(body).items.length);
    passed++;
  } catch(error) {failures.push([path,error.message.slice(0,180)]);}
  return body;
}
try {
  const end=Date.now()+75000;
  while(true){
    if(child.exitCode!==null || Date.now()>end)throw Error('O servidor de teste não iniciou.');
    try {const response=await fetch(origin+'/login');await response.text();break;}
    catch {await delay(400);}
  }
  const login=await check('/login');
  assert.match(login,/Explorar demonstra/);
  if(packaged){
    const css=login.match(/href="(\/_next\/static\/[^"]+\.css[^"]*)"/);
    assert.ok(css,'Faltam as folhas de estilo no HTML de login.');
    const asset=await fetch(origin+css[1]);
    assert.equal(asset.status,200);
    assert.match(asset.headers.get('content-type'),/text\/css/);
    assert.ok((await asset.text()).length>0);
  }
  const companies=await check('/app/companies');
  const links=[...new Set([...companies.matchAll(/href="(\/app\/[\da-f-]{36}\/[\da-f-]{36})"/g)].map(m=>m[1]))];
  assert.ok(links.length>=3,'Faltam filiais da demonstração');
  const base=links[0], [, ,company,branch]=base.split('/');
  const date=new Date().toISOString().slice(0,10);
  const start=date.slice(0,7)+'-01';
  const sections=['','overview','overview?tab=alerts','overview?tab=settings','overview?tab=history','overview?tab=history&group=audit',
    'search?q=PAD-004','stock/desk','stock/desk?tab=scan','stock/desk?tab=pricing','stock/desk?tab=buy','stock/desk?tab=analysis',
    'finance/desk','finance/desk?tab=summary&all=1','finance/desk?tab=calendar','finance/desk?tab=entries','finance/desk?tab=late',
    'finance/desk?tab=cards','finance/desk?tab=cash','finance/desk?tab=profit','products','products/new','products/import','products/catalog','products/labels','stock','stock/inventory',
    'stock/movements','stock/transfers','pos','pos/mobile','pos/mobile/service','pos/mobile/service?tab=sync','customers','salespeople','commercial','quotes','orders',
    'orders/new','orders/channels','finance','finance/control','finance/control?tab=centros','finance/control?tab=comissoes','finance/control?tab=banco','finance/control?tab=cobrancas','purchases','reports','fiscal','fiscal/inbox','fiscal/certificates','fiscal/queue',
    'nfe-imports','identity','stock?alert=stagnant','finance?page=2'];
  for(const section of sections){
    const path=base+(section?'/'+section:'');
    const html=await check(path);
    if(['pos','customers','orders','quotes','products'].includes(section)){
      const prefix=path+(section==='pos'?'/sales/':'/');
      const match=html.match(new RegExp('href="'+prefix+'([0-9a-f-]{36})"'));
      if(match){
        await check(prefix+match[1]);
        if(['pos','orders','quotes'].includes(section))await check(prefix+match[1]+'/pdf','pdf');
        if(section==='pos') for (const paper of [58,80]) await check(prefix+match[1]+'/pdf?paper='+paper,'pdf');
      }
    }
  }
  await check(base+'/salespeople/export?start='+start+'&end='+date,'csv');
  await check(base+'/reports/sales/pdf?from='+start+'&to='+date,'pdf');
  await check('/api/products/search?company='+company+'&branch='+branch+'&q=','search');
  for(const scope of [base,links[2]])await check(scope+'/stock/pdf','pdf');
  console.log({passed,failures});
  assert.equal(failures.length,0);
  if(process.argv.includes('--browser')){
    const {checkDemoBrowser}=await import('./check-demo-browser.mjs');
    await checkDemoBrowser(origin,links);
  }
} finally {
  if(child.exitCode===null)child.kill();
  await exited;
  await rm(folder,{recursive:true,force:true,maxRetries:3,retryDelay:250});
}
