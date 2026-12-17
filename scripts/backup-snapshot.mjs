import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';

const metricsSql = await readFile(new URL('backup-metrics.sql', import.meta.url), 'utf8');

// The exporting transaction must remain open until pg_dump imports its snapshot.
export async function dumpSnapshot(client, dump) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const { rows: [identity] } = await client.query(
      'SELECT pg_export_snapshot() AS snapshot, system_identifier::text AS cluster FROM pg_control_system()'
    );
    const { rows: [metrics] } = await client.query({ text: metricsSql, rowMode: 'array' });
    await dump(identity.snapshot);
    return { sourceCluster: identity.cluster, snapshotMetrics: metrics.join('|') };
  } finally {
    await client.query('ROLLBACK');
  }
}

if (import.meta.main) {
  if (process.argv[2] === '--check-runtime') {
    const modules = join(import.meta.dirname, '..', 'node_modules') + sep;
    for (const name of ['pg', 'zod']) {
      if (!fileURLToPath(import.meta.resolve(name)).startsWith(modules)) {
        throw new Error('Dependência fora do pacote: ' + name);
      }
    }
    const { z } = await import('zod');
    process.exit(typeof pg.Client === 'function' && typeof z.uuid === 'function' ? 0 : 1);
  }
  const [executable, port, database, target] = process.argv.slice(2);
  if (!isAbsolute(executable) || !isAbsolute(target) || !/^[a-z][a-z0-9_]*$/.test(database)
      || !Number.isInteger(Number(port)) || +port < 1024 || +port > 65535) {
    throw new Error('Dados da instância de backup inválidos.');
  }
  const host = '127.0.0.1';
  const user = 'postgres';
  const client = new pg.Client({ host, port: Number(port), user, database, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const result = await dumpSnapshot(client, snapshot => promisify(execFile)(executable, [
      '-w', '-h', host, '-p', port, '-U', user, '-d', database, '-Fc', '-f', target, '--snapshot=' + snapshot,
    ], { windowsHide: true, env: { ...process.env, PGHOSTADDR: host } }));
    console.log(JSON.stringify(result));
  } finally {
    await client.end();
  }
}
