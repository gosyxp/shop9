import { spawnSync } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { powerShell } from '../src/lib/powershell.mjs';

const root = resolve(import.meta.dirname, '..');
const appData = resolve(root,'.local-demo','test-certificate-store');
await mkdir(appData,{recursive:true});
const windows = process.platform === 'win32';
// Missing optional runtime is a skip. If installed but broken, its checks must fail.
const hasPowerShell = windows || spawnSync(powerShell, ['-NoProfile','-NonInteractive','-Command','exit 0'],
  {timeout:10000,stdio:'ignore'}).error?.code !== 'ENOENT';
const checks = ['homologate-db.mjs', ...(await readdir(import.meta.dirname))
  .filter(file => /^test-.*\.m[jt]s$/.test(file))
  .filter(file => !['test-demo-portable.mjs','test-native-local.mjs','test-lan-gateway.mjs','test-http-demo.mjs'].includes(file))
  .sort()];
const skipped = [], failed = [];
let passed = 0;
function check(file,command,args,options={}) {
  const started = performance.now();
  const result = spawnSync(command,args,{cwd:root,windowsHide:true,timeout:180000,encoding:'utf8',
    maxBuffer:10*1024*1024,...options});
  if (result.status === 0) {
    passed++;
    console.log('OK',file,Math.round(performance.now()-started)+'ms');
  } else {
    failed.push(file);
    console.error('FALHA',file,result.error?.message ?? result.signal ?? '',(result.stderr || result.stdout || '').slice(-1500));
  }
}
for (const file of checks) {
  const needsPowerShell = /^test-(fiscal-(provider|dfe|xsd)|nfe-150-items|r26-nfe-conference)\./.test(file);
  if ((file === 'test-fiscal-certificate.mjs' && !windows) || (needsPowerShell && !hasPowerShell)) {
    skipped.push(file);
    continue;
  }
  const env={...process.env};
  if (file==='test-fiscal-certificate.mjs') {
    env.LOCALAPPDATA=appData;
    delete env.TR_CONTROL_FISCAL_EVIDENCE_DIR;
  }
  check(file,process.execPath,['scripts/'+file],{env});
}
check('terminal',process.execPath,['--test','terminal/test/*.test.cjs']);
if (hasPowerShell) {
  // Windows PowerShell 5.1 must discover its own built-in modules when launched from pwsh 7.
  const env = { ...process.env };
  if (windows) delete env.PSModulePath;
  check('server-windows',powerShell,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File','scripts/test-server-windows.ps1'],{env});
}
else skipped.push('server-windows');
console.log(JSON.stringify({passed,failed,skipped}));
if (failed.length) process.exitCode=1;
