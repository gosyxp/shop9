import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import pg from 'pg';

const adminUrl = process.env.TR_CONTROL_LOCAL_ADMIN_DATABASE_URL;
const runtimePassword = process.env.TR_CONTROL_LOCAL_RUNTIME_PASSWORD;
if (!adminUrl) {
  console.error('Configure TR_CONTROL_LOCAL_ADMIN_DATABASE_URL para o PostgreSQL local.');
  process.exit(1);
}
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(adminUrl).hostname)) {
  console.error('Inicialização recusada: PostgreSQL deve estar no próprio servidor local.');
  process.exit(1);
}
const db = new pg.Client({ connectionString: adminUrl, connectionTimeoutMillis: 5000 });
const checksum = text => createHash('sha256').update(text).digest('hex');
try {
  await db.connect();
  const state = await db.query(`select
    to_regclass('local_control.schema_migrations') is not null as tracked,
    (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p')) as public_tables`);
  const { tracked, public_tables } = state.rows[0];
  if (public_tables > 0 && !tracked) throw new Error('Banco não vazio sem histórico local. Instalação automática recusada; faça plano de migração e backup.');
  if (!tracked && (!runtimePassword || runtimePassword.length < 24))
    throw new Error('Configure TR_CONTROL_LOCAL_RUNTIME_PASSWORD com ao menos 24 caracteres para a instalação inicial.');
  if (tracked && process.env.TR_CONTROL_LOCAL_BACKUP_VERIFIED !== '1') {
    const count = await db.query('select count(*)::int as total from local_control.schema_migrations');
    if (count.rows[0].total > 0) throw new Error('Atualização recusada sem backup restaurável verificado (TR_CONTROL_LOCAL_BACKUP_VERIFIED=1).');
  }
  await db.query('begin');
  try {
    await db.query('select pg_advisory_xact_lock(73917201)');
    if (!tracked) {
      const role = await db.query("select 1 from pg_roles where rolname='authenticated'");
      if (!role.rowCount) await db.query('create role authenticated nologin');
      const runtime = await db.query("select 1 from pg_roles where rolname='tr_control_runtime'");
      if (runtime.rowCount) throw new Error('Papel tr_control_runtime já existe sem histórico local; instalação recusada.');
      const statement = await db.query("select format('create role tr_control_runtime login noinherit password %L', $1::text) as sql", [runtimePassword]);
      await db.query(statement.rows[0].sql);
      await db.query('grant authenticated to tr_control_runtime');
      await db.query('create schema if not exists local_control');
      await db.query(`create table local_control.schema_migrations (
        filename text primary key, sha256 text not null, applied_at timestamptz not null default now()
      )`);
    }
    const runtimeAttributes = await db.query(`select rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit
      from pg_roles where rolname='tr_control_runtime'`);
    const role = runtimeAttributes.rows[0];
    if (!role || role.rolsuper || role.rolbypassrls || role.rolcreaterole || role.rolcreatedb || role.rolreplication || role.rolinherit)
      throw new Error('Papel de execução local tem privilégios excessivos ou está ausente.');
    const files = [
      ...((await readdir(new URL('../local/', import.meta.url))).filter(name => name.endsWith('.sql')).sort().map(name => ({ name, url: new URL(`../local/${name}`, import.meta.url) }))),
      ...((await readdir(new URL('../supabase/migrations/', import.meta.url))).filter(name => name.endsWith('.sql')).sort().map(name => ({ name, url: new URL(`../supabase/migrations/${name}`, import.meta.url) }))),
    ];
    for (const file of files) {
      const sql = await readFile(file.url, 'utf8');
      const hash = checksum(sql);
      const previous = await db.query('select sha256 from local_control.schema_migrations where filename=$1', [file.name]);
      if (previous.rowCount) {
        if (previous.rows[0].sha256 !== hash) throw new Error(`Migração aplicada foi modificada: ${file.name}`);
        continue;
      }
      await db.query(sql);
      if (file.name === '202612100001_foundation.sql') {
        await db.query(`grant select, insert, update, delete on all tables in schema public to authenticated;
          grant usage, select on all sequences in schema public to authenticated;
          grant select, insert, update, delete on storage.objects to authenticated;`);
      }
      await db.query('insert into local_control.schema_migrations(filename,sha256) values($1,$2)', [file.name, hash]);
    }
    await db.query(`grant connect on database ${pg.escapeIdentifier((await db.query('select current_database() as name')).rows[0].name)} to tr_control_runtime`);
    await db.query('grant usage on schema local_control to tr_control_runtime');
    await db.query('grant select, update on local_control.users to tr_control_runtime');
    await db.query('grant select, insert, update on local_control.sessions to tr_control_runtime');
    await db.query('grant insert on local_control.access_log to tr_control_runtime');
    await db.query('grant usage, select on sequence local_control.access_log_id_seq to tr_control_runtime');
    await db.query('commit');
  } catch (error) { await db.query('rollback'); throw error; }
  console.log('Banco local inicializado; migrations versionadas e papéis restritos configurados.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Falha na inicialização local.');
  process.exitCode = 1;
} finally { await db.end(); }
