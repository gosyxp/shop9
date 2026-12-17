import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { dumpSnapshot } from './backup-snapshot.mjs';

for (const failure of [false, true]) {
  test(failure ? 'dump failure releases the snapshot' : 'dump and metrics share one open snapshot', async () => {
    const sequence = [];
    const client = {
      async query(statement) {
        if (typeof statement === 'string') {
          sequence.push(statement.split(' ')[0]);
          if (statement.startsWith('BEGIN')) assert.match(statement, /REPEATABLE READ READ ONLY/);
          if (statement.includes('pg_export_snapshot')) return { rows: [{ cluster: '123', snapshot: '000A-1' }] };
          return;
        }
        assert.equal(statement.rowMode, 'array');
        assert.match(statement.text, /public\.sales/);
        sequence.push('metrics');
        return { rows: [['2', '10100', '4.500', '']] };
      }
    };
    const task = dumpSnapshot(client, async snapshot => {
      sequence.push('dump');
      assert.equal(snapshot, '000A-1');
      if (failure) throw new Error('dump failed');
    });
    if (failure) await assert.rejects(task, /dump failed/);
    else assert.deepEqual(await task, { sourceCluster: '123', snapshotMetrics: '2|10100|4.500|' });
    assert.deepEqual(sequence, ['BEGIN', 'SELECT', 'metrics', 'dump', 'ROLLBACK']);
  });
}

test('backup SQL covers the migrated local schema and preserves positional metrics', async () => {
  const db = new PGlite({ extensions: { pgcrypto, pg_trgm, unaccent } });
  try {
    await db.exec('create role authenticated; create schema local_control; create table local_control.schema_migrations(filename text primary key)');
    for (const directory of ['../local/', '../supabase/migrations/']) {
      const base = new URL(directory, import.meta.url);
      const names = (await readdir(base)).filter(name => name.endsWith('.sql')).sort();
      for (const name of names) {
        await db.exec(await readFile(new URL(name, base), 'utf8'));
        await db.query('insert into local_control.schema_migrations values ($1)', [name]);
      }
    }
    const sql = await readFile(new URL('backup-metrics.sql', import.meta.url), 'utf8');
    const { rows: [values] } = await db.query(sql, [], { rowMode: 'array' });
    assert.equal(values.length, 16);
    assert.equal(values[13], '');
    assert.ok(Number(values[14]) > 0 && Number(values[15]) > 0);
  } finally {
    await db.close();
  }
});
