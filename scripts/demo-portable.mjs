// Copied to the root of the portable distribution. No third-party imports.
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const root = import.meta.dirname;
const app = join(root, 'app');
const data = join(root, 'dados-demo');
const marker = 'TR Control | PGlite | demo-portable-v1';
const verifyOnly = process.argv[2] === '--verificar';
const port = Number(verifyOnly ? '3167' : process.argv[2] || '3167');
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Porta local inválida.');

async function checkDirectory(folder) {
  const info = await lstat(folder);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('A demonstração exige pastas próprias sem links.');
  if ((await readdir(folder)).some(name => /^\.env(?:\.|$)/i.test(name))) {
    throw new Error('Remova os arquivos .env da cópia de demonstração antes de iniciar.');
  }
}

await checkDirectory(root);
await checkDirectory(app);
const manifest = JSON.parse(await readFile(join(root, 'manifesto.json'), 'utf8'));
if (manifest.format !== 'tr-control-demo-1') throw new Error('Manifesto de demonstração inválido.');
console.log(verifyOnly ? 'Verificando o pacote completo...' : 'Verificando os arquivos de inicialização...');
async function verifyFile([name, digest]) {
  if (/^\/|[:\\]|(^|\/)\.\.?(\/|$)/.test(name)) throw new Error('Caminho inválido no manifesto.');
  const file = resolve(root, name);
  if (!(await lstat(file)).isFile() || createHash('sha256').update(await readFile(file)).digest('hex') !== digest) {
    throw new Error('Arquivo da demonstração alterado: ' + name);
  }
}
const entries = Object.entries(manifest.files).filter(([name]) =>
  verifyOnly || !name.startsWith('app/') || name.startsWith('app/supabase/migrations/') ||
  name.startsWith('app/scripts/') || name === 'app/server.js' || name === 'app/.next-package/BUILD_ID');
for (let i = 0; i < entries.length; i += 12) await Promise.all(entries.slice(i, i + 12).map(verifyFile));
if (verifyOnly) {
  console.log(entries.length + ' arquivos conferidos com o manifesto local.');
  process.exit(0);
}

const ownership = join(data, 'origem.txt');
try {
  await mkdir(data);
  await writeFile(ownership, marker, { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  await checkDirectory(data);
  if (!(await lstat(ownership)).isFile() || await readFile(ownership, 'utf8') !== marker) {
    throw new Error('Pasta de dados desconhecida. Use uma nova cópia da demonstração.');
  }
}
const db = join(data, 'pgdata');
if ((await readdir(data)).some(name => name.toLowerCase() === 'pgdata')) await checkDirectory(db);

// Never inherit a commercial connection, gateway or alternative database directory.
for (const key of Object.keys(process.env)) {
  if (/^(TR_CONTROL_|SUPABASE_|NEXT_PUBLIC_|DATABASE_URL|PG[A-Z_]+$|NODE_PATH$)/i.test(key)) delete process.env[key];
}
Object.assign(process.env, {
  NODE_ENV: 'production', HOSTNAME: '127.0.0.1', PORT: String(port), NEXT_TELEMETRY_DISABLED: '1',
  TR_CONTROL_DEMO_PORTABLE: '1', TR_CONTROL_DEMO_DATA_DIR: db, TR_CONTROL_BUILD_DIST_DIR: '.next-package',
});
process.chdir(app);
console.log('TR Control | Demonstração local com dados sintéticos');
console.log('Abra http://127.0.0.1:' + port + '/app/companies quando o servidor estiver pronto.');
console.log('A primeira abertura cria a base e pode levar alguns minutos. Ctrl+C encerra.');
await import(pathToFileURL(join(app, 'server.js')).href);
