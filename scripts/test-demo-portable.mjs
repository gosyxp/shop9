import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const source = resolve(process.argv[2] || join(import.meta.dirname, '..', 'dist', 'TR-Control-Demo-Portable'));
const manifest = JSON.parse(await readFile(join(source, 'manifesto.json'), 'utf8'));
assert.equal(manifest.format, 'tr-control-demo-1');
assert.ok(!(await readdir(source)).includes('dados-demo'), 'Teste somente pacotes ainda sem uso.');
const files = Object.keys(manifest.files);
assert.ok(!files.some(file => /(^|\/)(\.env|postgres\/bin|service\/TRControl|dados-demo\/)/i.test(file)));
assert.equal(files.filter(file => /^app\/supabase\/migrations\/.+\.sql$/.test(file)).length, manifest.migrations);
assert.equal(files.filter(file => file.endsWith('.xsd')).length, 26);

// Copy outside the project so missing modules cannot resolve through the repository.
const work = await mkdtemp(join(tmpdir(), 'trc-demo-'));
console.log('Ensaio de demonstração em', work);
await cp(source, work, { recursive: true });
console.log('Cópia isolada pronta. Iniciando o servidor local.');
const socket = createServer();
socket.listen(0, '127.0.0.1');
await once(socket, 'listening');
const { port } = socket.address();
await new Promise(resolve => socket.close(resolve));
const origin = 'http://127.0.0.1:' + port;
const child = spawn(join(work, 'runtime', 'node.exe'), ['demo-portable.mjs', String(port)], {
  cwd: work, stdio: 'inherit', windowsHide: true,
  env: { ...process.env, TR_CONTROL_MODE: 'local', TR_CONTROL_DEMO_DATA_DIR: join(work, 'forbidden'),
    TR_CONTROL_LOCAL_DATABASE_URL: 'invalid', NODE_PATH: '', NODE_OPTIONS: '' },
});
const exit = once(child, 'exit');
try {
  const deadline = Date.now() + 240_000;
  let ready = false;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const response = await fetch(origin + '/login', { signal: AbortSignal.timeout(10_000) });
      await response.text();
      ready = response.ok;
      if (ready) break;
    } catch { /* The manifest is verified before the server listens. */ }
    await delay(500);
  }
  assert.ok(ready, 'A demonstração não iniciou.');
  const status = await fetch(origin + '/api/local/status');
  assert.equal(status.status, 404, 'O servidor comercial não pode estar ativo.');
  const result = await fetch(origin + '/app/companies', { signal: AbortSignal.timeout(150_000) });
  const html = await result.text();
  assert.equal(result.status, 200);
  for (const company of ['Mercadinho Horizonte', 'Padaria Pão da Casa', 'Elétrica Central', 'Móveis Aurora']) {
    assert.ok(html.includes(company), 'Ausente: ' + company);
  }
  const routes = new Set(html.match(/\/app\/[a-f0-9-]{36}\/[a-f0-9-]{36}/gi));
  assert.equal(routes.size, 8, 'Filiais disponíveis');
  for (const page of ['', '/pos', '/products', '/stock', '/finance', '/quotes', '/orders', '/products/labels', '/nfe-imports']) {
    const response = await fetch(origin + [...routes][0] + page, { signal: AbortSignal.timeout(30_000) });
    assert.equal(response.status, 200, page);
    assert.doesNotMatch(await response.text(), /NEXT_HTTP_ERROR_FALLBACK|Application error|não foi possível carregar/i);
  }
  assert.ok((await readdir(join(work, 'dados-demo', 'pgdata'))).length > 0);
  assert.ok(!(await readdir(work)).includes('forbidden'));
  assert.ok(!(await readdir(source)).includes('dados-demo'));
  console.log('Demonstração portátil aprovada em loopback. 4 empresas, 8 filiais, painel e 8 módulos.');
} finally {
  if (child.exitCode === null) child.kill();
  await exit;
}
