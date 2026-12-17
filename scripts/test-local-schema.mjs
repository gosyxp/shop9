import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { tableFunctions } from '../src/lib/database-api.ts';

const db = new PGlite({ extensions: { pgcrypto, pg_trgm, unaccent } });
try {
  let migrationCount = 0;
  await db.exec('create role authenticated');
  await db.exec('create schema local_control');
  for (const directory of ['../local/', '../supabase/migrations/']) {
    const url = new URL(directory, import.meta.url);
    for (const file of (await readdir(url)).filter(name => name.endsWith('.sql')).sort()) {
      await db.exec(await readFile(new URL(file, url), 'utf8'));
      migrationCount++;
      if (file === '202612100001_foundation.sql') await db.exec(`
        grant select,insert,update,delete on all tables in schema public to authenticated;
        grant usage,select on all sequences in schema public to authenticated;
        grant select,insert,update,delete on storage.objects to authenticated;
      `);
    }
  }
  const userId = '00000000-0000-4000-8000-000000000101';
  await db.query('insert into auth.users(id) values($1)', [userId]);
  const fakeScope = '00000000-0000-4000-8000-000000000102';
  await assert.rejects(
    db.query(`insert into public.sale_payments(company_id,branch_id,sale_id,method,amount_cents,recorded_by)
      values($1,$1,$1,'pix',100,$2)`, [fakeScope, userId]),
    /electronic payment confirmation unavailable/,
    'Pix cannot be booked without provider confirmation',
  );
  await assert.rejects(
    db.query(`insert into public.sale_returns(company_id,branch_id,sale_id,actor_id,refund_method,
      refund_cents,reason,request_key,request_payload)
      values($1,$1,$1,$2,'credit_card',100,'Synthetic check',gen_random_uuid(),'{}')`,
    [fakeScope, userId]),
    /electronic refund confirmation unavailable/,
    'Electronic refunds cannot be booked without provider confirmation',
  );
  await db.query('insert into local_control.users(id,email,password_hash) values($1,$2,$3)', [userId, 'admin@local.test', 'test-placeholder']);
  await db.query("insert into local_control.sessions(token_hash,user_id,expires_at) values('test-hash',$1,now()+interval '1 hour')", [userId]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [userId]);
  const identity = await db.query('select auth.uid() as id');
  assert.equal(identity.rows[0].id, userId);
  let blocked = false;
  try { await db.query('select * from local_control.users'); } catch { blocked = true; }
  assert.equal(blocked, true, 'identidade local não é exposta ao papel comercial');
  await db.exec('reset role');
  const source = new URL('../src/', import.meta.url);
  const calls = new Set();
  for (const file of await readdir(source, { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue;
    const code = await readFile(new URL(file.replaceAll('\\', '/'), source), 'utf8');
    for (const match of code.matchAll(/\.rpc\(\s*['"]([a-z_0-9]+)['"]/g)) calls.add(match[1]);
  }
  const functions = (await db.query(`select proname, proretset from pg_proc
    where pronamespace='public'::regnamespace`)).rows;
  for (const name of calls) {
    const matches = functions.filter(item => item.proname === name);
    assert.ok(matches.length, 'RPC ausente no banco local: ' + name);
    for (const fn of matches) assert.equal(tableFunctions.has(name), fn.proretset, 'Retorno tabular incorreto: ' + name);
  }
  console.log('Contratos de retorno conferidos para ' + calls.size + ' funções locais.');
  const counts = await db.query(`select
    (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity) as rls,
    (select count(*)::int from pg_policies where schemaname in ('public','storage')) as policies`);
  const missing = (await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and not c.relrowsecurity order by c.relname`)).rows;
  assert.deepEqual(missing, [], 'Todas as tabelas públicas precisam de RLS.');
  assert.equal(counts.rows[0].rls, 64);
  assert.equal(counts.rows[0].policies, 75);
  console.log(`Esquema local compatível com ${migrationCount} migrações; identidade isolada; ${counts.rows[0].rls} tabelas RLS e ${counts.rows[0].policies} políticas.`);
} finally { await db.close(); }
