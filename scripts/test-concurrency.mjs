import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { acquireLocalDbLock } from '../src/lib/local-db-lock.mjs';

// Disposable probe of two independent processes against the same local PGlite directory.
const folder=path.resolve('.local-demo',`concurrency-check-${Date.now()}-${process.pid}`);
if(process.argv[2]==='worker'){
  let release;
  try{
    release=await acquireLocalDbLock(process.env.TR_CONTROL_CONCURRENCY_DIR);
    const db=new PGlite(process.env.TR_CONTROL_CONCURRENCY_DIR);
    await db.exec('begin');
    await db.exec('update probe set quantity=quantity-1 where id=1 and quantity>=1');
    await db.exec('commit');
    await new Promise(resolve=>setTimeout(resolve,1500));
    await db.close();
    process.send?.({ok:true});
  }catch(error){process.send?.({ok:false,reason:error instanceof Error?error.message.slice(0,200):'erro local'});}
  finally{release?.();}
}else{
  await mkdir(path.dirname(folder),{recursive:true});
  const db=new PGlite(folder);
  await db.exec('create table probe(id integer primary key,quantity integer not null check(quantity>=0)); insert into probe values(1,2)');
  await db.close();
  const run=()=>new Promise(resolve=>{
    const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'worker'],{
      env:{...process.env,TR_CONTROL_CONCURRENCY_DIR:folder},stdio:['ignore','ignore','ignore','ipc']});
    let result={ok:false,reason:'worker sem resposta'};
    const timer=setTimeout(()=>child.kill('SIGKILL'),30000);
    child.on('message',message=>{result=message;});
    child.on('exit',()=>{clearTimeout(timer);resolve(result);});
    child.on('error',error=>{clearTimeout(timer);resolve({ok:false,reason:error.message});});
  });
  const outcomes=await Promise.all([run(),run()]);
  const firstAccepted=outcomes.filter(o=>o.ok).length;
  const firstBlocked=outcomes.filter(o=>!o.ok&&o.reason.includes('já está aberta')).length;
  const next=await run();
  let quantity=null;
  try{
    const reopened=new PGlite(folder);
    try{quantity=(await reopened.query('select quantity from probe where id=1')).rows[0]?.quantity??null;}
    finally{await reopened.close();}
  }catch(error){console.error(`Reabertura falhou: ${error instanceof Error?error.message:'erro local'}`);}
  console.log(`Trava multiprocesso: primeira rodada ${firstAccepted} aceita, ${firstBlocked} bloqueada; tentativa posterior ${next.ok?'aceita':'falhou'}; saldo final ${quantity}.`);
  console.log(`Base sintética isolada preservada em ${folder}`);
  if(firstAccepted!==1||firstBlocked!==1||!next.ok||quantity!==0)process.exitCode=2;
}
