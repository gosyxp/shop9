import { access, copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { copyStandalone, copyTree } from './copy-standalone.mjs';

// The HTTP test and the portable installer must include the same files.
export async function prepareDemoApp(repo, distDir) {
  if (!/^\.[a-z0-9_-]+$/i.test(distDir)) throw new Error('Diretório de build inválido.');
  const build = join(repo, distDir);
  const standalone = join(build, 'standalone');
  const pgLite = join('node_modules', '@electric-sql', 'pglite');
  const buildId = (await readFile(join(build, 'BUILD_ID'), 'utf8')).trim();
  if (!buildId || (await readFile(join(standalone, distDir, 'BUILD_ID'), 'utf8')).trim() !== buildId) {
    throw new Error('O standalone não corresponde ao build concluído.');
  }
  const migrations = (await readdir(join(repo, 'supabase', 'migrations'))).filter(name => name.endsWith('.sql')).sort();
  if (!migrations.length) throw new Error('Migrações ausentes.');
  const scripts = ['Fiscal-Validate-Xml.ps1', 'Fiscal-Parse-Dfe-Response.ps1', 'Fiscal-Test-Certificate.ps1',
    'Fiscal-Verify-NFe-Signature.ps1', 'Parse-NFe-Xml.ps1'];
  for (const path of [join(standalone, 'server.js'), join(build, 'static'), join(repo, 'public', 'demo-products'),
    join(repo, pgLite, 'dist', 'pglite.wasm'), join(repo, pgLite, 'dist', 'pgcrypto.tar.gz')]) await access(path);

  async function copyTo(app) {
    await copyStandalone(standalone, app, distDir);
    await copyTree(join(build, 'static'), join(app, distDir, 'static'));
    for (const name of ['public', 'assets/fiscal-schemas', pgLite]) await copyTree(join(repo, name), join(app, name));
    const sql = join(app, 'supabase', 'migrations');
    await mkdir(sql, { recursive: true });
    for (const name of migrations) await copyFile(join(repo, 'supabase', 'migrations', name), join(sql, name));
    await mkdir(join(app, 'scripts'), { recursive: true });
    for (const name of scripts) await copyFile(join(repo, 'scripts', name), join(app, 'scripts', name));
  }
  return { buildId, migrations, copyTo };
}
