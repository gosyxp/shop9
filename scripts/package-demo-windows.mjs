import { copyFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { prepareDemoApp } from './prepare-demo-app.mjs';

const repo = resolve(import.meta.dirname, '..');
const build = join(repo, '.next-package');
const out = resolve(process.argv[2] || join(repo, 'dist', 'TR-Control-Demo-Portable'));
const app = join(out, 'app');
const runtime = join(out, 'runtime');
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Empacote no Windows x64.');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 24 || (major === 24 && minor < 10)) throw new Error('Necessário Node.js 24.10 ou superior.');
if (out.startsWith(build + sep) || out === repo) throw new Error('Destino inválido.');
if ((await readdir(repo)).some(file => /^\.env(?:\.|$)/i.test(file) && !file.endsWith('.example')) ||
    Object.keys(process.env).some(name => /^NEXT_PUBLIC_SUPABASE/i.test(name) && process.env[name])) {
  throw new Error('Use uma cópia limpa sem .env ou configuração de Supabase e refaça o build.');
}
const { buildId, migrations, copyTo } = await prepareDemoApp(repo, '.next-package');

// Reserve a new directory exclusively. Never update or merge a previous demonstration.
await mkdir(dirname(out), { recursive: true });
await mkdir(out);
await mkdir(app);
await mkdir(runtime);
await copyFile(process.execPath, join(runtime, 'node.exe'));
for (const license of ['LICENSE', 'LICENSE.txt']) {
  try { await copyFile(join(dirname(process.execPath), license), join(runtime, 'NODE-LICENSE.txt')); break; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
await copyTo(app);

// Keep the local license notices next to dependencies traced by Next.
for (const item of await readdir(join(app, 'node_modules'), { recursive: true, withFileTypes: true })) {
  if (item.name !== 'package.json' || !item.isFile()) continue;
  const origin = join(repo, relative(app, item.parentPath));
  const notices = await readdir(origin).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  for (const name of notices.filter(name => /^(licen[cs]e|copying|notice)(\.(txt|md))?$/i.test(name))) {
    if ((await lstat(join(origin, name))).isFile()) await copyFile(join(origin, name), join(item.parentPath, name));
  }
}
await copyFile(join(repo, 'scripts', 'demo-portable.mjs'), join(out, 'demo-portable.mjs'));
await copyFile(join(repo, 'docs', 'demo-portatil.md'), join(out, 'LEIA-ME.md'));
await writeFile(join(out, 'INICIAR-DEMO.cmd'), [
  '@echo off', 'setlocal', 'set "NODE_OPTIONS="', 'set "NODE_PATH="', 'cd /d "%~dp0" || exit /b 1',
  '"%~dp0runtime\\node.exe" "%~dp0demo-portable.mjs"', 'if errorlevel 1 (', '  pause', '  exit /b 1', ')', ''
].join('\r\n'), 'ascii');

const files = {};
const paths = (await readdir(out, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile()).map(entry => relative(out, join(entry.parentPath, entry.name))).sort();
async function digest(item) {
  const file = join(out, item);
  return createHash('sha256').update(await readFile(file)).digest('hex');
}
for (let i = 0; i < paths.length; i += 12) {
  const group = paths.slice(i, i + 12);
  const hashes = await Promise.all(group.map(digest));
  group.forEach((item, index) => { files[item.split(sep).join('/')] = hashes[index]; });
}
const manifest = { format: 'tr-control-demo-1', buildId, node: process.version, migrations: migrations.length, files };
await writeFile(join(out, 'manifesto.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
if (!files['runtime/NODE-LICENSE.txt']) console.warn('A instalação local de Node não inclui LICENSE. Para redistribuição, inclua as licenças oficiais da versão ' + process.version + '.');
console.log(JSON.stringify({ out, buildId, migrations: migrations.length, files: Object.keys(files).length }));
