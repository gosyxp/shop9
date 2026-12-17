import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { registerDevice, revokeDevice } from './lan-device.mjs';

const dir = await mkdtemp(join(tmpdir(), 'tr-registry-'));
const registry = join(dir,'devices.json');
const branchId = randomUUID(), stationId = randomUUID();
const station = { stationId, name:'Caixa 01', branchId };
const devices = async () => JSON.parse(await readFile(registry,'utf8')).devices;
const run = (...args) => promisify(execFile)(process.execPath,['scripts/lan-device.mjs',...args],{
  windowsHide:true, timeout:20000,
});
try {
  const pair = join(dir,'first.json');
  await registerDevice(registry,station,pair);
  const previous = JSON.parse(await readFile(pair,'utf8'));
  await assert.rejects(registerDevice(registry,station,join(dir,'duplicate.json')), /já cadastrada/);

  // Separate processes and same-process callers must not lose a writer's changes.
  const others = Array.from({length:6},()=>randomUUID());
  const results = await Promise.allSettled([
    run('revoke',registry,stationId),
    ...others.map((id,i)=>run('register',registry,id,'Caixa '+(i+2),branchId,join(dir,id+'.json'))),
  ]);
  for (const result of results) if (result.status==='rejected') throw result.reason;
  const list = await devices();
  assert.equal(list.length,7);
  assert.equal(list.find(item=>item.id===stationId).active,false);
  assert.equal(list.filter(item=>item.active).length,6);
  assert.ok(!JSON.stringify(list).includes(previous.key));
  await Promise.all(others.map(id=>revokeDevice(registry,id)));
  assert.ok((await devices()).every(item=>!item.active && item.revokedUtc));

  const next=join(dir,'new.json');
  await writeFile(next,'preserve');
  await assert.rejects(registerDevice(registry,station,next),{code:'EEXIST'});
  assert.equal(await readFile(next,'utf8'),'preserve');
  const replacement=join(dir,'repaired.json');
  await registerDevice(registry,station,replacement);
  assert.notEqual(previous.key,JSON.parse(await readFile(replacement,'utf8')).key);
  const current=await devices();
  assert.equal(current.filter(item=>item.id===stationId).length,1);
  assert.equal(current.filter(item=>item.active).length,1);
  console.log('Cadastro e revogação concorrentes, chave renovada e arquivos preservados.');
} finally {
  await rm(dir,{recursive:true,force:true});
}
