import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { acquireLocalDbLock } from '../src/lib/local-db-lock.mjs';

// Deliberately abort a child with a disposable database. Recovery directories are untouched.
const folder=path.resolve('.local-demo',`crash-check-${Date.now()}-${process.pid}`);
if(process.argv[2]==='worker'){
  await acquireLocalDbLock(process.env.TR_CONTROL_CRASH_CHECK_DIR);
  const db=new PGlite(process.env.TR_CONTROL_CRASH_CHECK_DIR);
  await db.exec('create table probe(id integer primary key,value text not null)');
  await db.exec("begin; insert into probe values(1,'committed before crash'); commit");
  process.send?.('COMMITTED');
  setInterval(()=>{},1000);
}else{
  await mkdir(path.dirname(folder),{recursive:true});
  const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'worker'],{
    env:{...process.env,TR_CONTROL_CRASH_CHECK_DIR:folder},stdio:['ignore','pipe','pipe','ipc'],
  });
  let stderr='';
  child.stderr.on('data',chunk=>{stderr+=String(chunk).slice(0,1000);});
  try{
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Tempo de preparação excedido.')),60000);
      child.once('message',message=>{clearTimeout(timer);if(message==='COMMITTED')resolve();else reject(new Error('Worker não confirmou commit.'));});
      child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('exit',code=>{clearTimeout(timer);reject(new Error(`Worker encerrou antes do commit (${code}): ${stderr}`));});
    });
    const stopped=new Promise(resolve=>child.once('exit',resolve));
    child.kill('SIGKILL');
    await stopped;
    const release=await acquireLocalDbLock(folder);
    const db=new PGlite(folder);
    try{
      const result=await db.query('select value from probe where id=1');
      assert.equal(result.rows[0]?.value,'committed before crash');
      console.log('Commit preservado após encerramento forçado e reabertura da base isolada.');
      console.log(`Base sintética preservada em ${folder}`);
    }finally{await db.close();release();}
  }finally{if(child.exitCode===null)child.kill('SIGKILL');}
}
