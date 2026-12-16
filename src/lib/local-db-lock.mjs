import { open, readFile, rename } from 'node:fs/promises';
import { readFileSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

// PGlite files cannot be written safely by independent Node processes.
// An atomic sidecar lock refuses a second writer. Stale locks are renamed, never deleted.
export async function acquireLocalDbLock(folder){
  const lockPath=`${folder}.tr-control.lock`;
  const token=randomUUID();
  for(let attempt=0;attempt<5;attempt++){
    try{
      const handle=await open(lockPath,'wx');
      try{await handle.writeFile(JSON.stringify({pid:process.pid,token,created_at:new Date().toISOString()}));}
      finally{await handle.close();}
      const release=()=>{
        try{
          const current=JSON.parse(readFileSync(lockPath,'utf8'));
          if(current.token===token)unlinkSync(lockPath);
        }catch{/* A failed lock cleanup must not erase another process's lock. */}
      };
      process.once('exit',release);
      return ()=>{process.removeListener('exit',release);release();};
    }catch(error){
      if(error?.code!=='EEXIST')throw error;
      let existing;
      try{existing=JSON.parse(await readFile(lockPath,'utf8'));}
      catch{
        if(attempt<3){await new Promise(resolve=>setTimeout(resolve,150));continue;}
        throw new Error('Trava da base local incompleta; examine a pasta antes de reiniciar.');
      }
      if(!Number.isInteger(existing.pid)||typeof existing.token!=='string')
        throw new Error('Trava da base local inválida; examine a pasta antes de reiniciar.');
      let alive=true;
      try{process.kill(existing.pid,0);}catch(check){if(check?.code==='ESRCH')alive=false;}
      if(alive)throw new Error('A base local já está aberta por outro processo. Encerre a outra instância.');
      try{await rename(lockPath,`${lockPath}.stale-${Date.now()}-${randomUUID()}`);}
      catch(renameError){if(renameError?.code!=='ENOENT')throw renameError;}
    }
  }
  throw new Error('Não foi possível obter acesso exclusivo à base local.');
}
