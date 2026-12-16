import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const required = ['TR_CONTROL_ENV', 'TR_CONTROL_SITE_URL', 'SUPABASE_HOMOLOG_PROJECT_REF', 'NEXT_PUBLIC_SUPABASE_URL', 'DATABASE_URL_HOMOLOG'];
const missing = required.filter(name => !process.env[name] || /STAGING_|YOUR_|<.*>/.test(process.env[name]));
if (!publicKey || /STAGING_|YOUR_|<.*>/.test(publicKey)) missing.push('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
if (missing.length) {
  console.error(`Configuração de homologação pendente: ${missing.join(', ')}.`);
  process.exit(2);
}
if (process.env.TR_CONTROL_ENV !== 'homolog') throw new Error('A verificação aceita somente TR_CONTROL_ENV=homolog.');
const siteUrl = new URL(process.env.TR_CONTROL_SITE_URL);
if (siteUrl.username || siteUrl.password || siteUrl.pathname !== '/' || siteUrl.search || siteUrl.hash
  || (siteUrl.protocol !== 'https:' && !(siteUrl.protocol === 'http:' && siteUrl.hostname === 'localhost'))) {
  throw new Error('TR_CONTROL_SITE_URL deve ser uma origem HTTPS ou localhost.');
}

const ref = process.env.SUPABASE_HOMOLOG_PROJECT_REF;
const apiUrl = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
const dbUrl = new URL(process.env.DATABASE_URL_HOMOLOG);
if (!/^[a-z0-9]{10,30}$/.test(ref) || apiUrl.protocol !== 'https:' || apiUrl.hostname !== `${ref}.supabase.co`) {
  throw new Error('URL da API não corresponde ao projeto Supabase de homologação.');
}
if (!['postgres:', 'postgresql:'].includes(dbUrl.protocol) || dbUrl.searchParams.get('sslmode') !== 'verify-full'
  || !(dbUrl.hostname.endsWith('.supabase.co') || dbUrl.hostname.endsWith('.supabase.com'))
  || !(dbUrl.hostname.includes(ref) || dbUrl.username.includes(`.${ref}`))) {
  throw new Error('Conexão PostgreSQL não corresponde à homologação ou não exige verificação TLS completa.');
}

const response = await fetch(new URL('/auth/v1/health', apiUrl), {
  headers: { apikey: publicKey },
  signal: AbortSignal.timeout(12000),
});
if (!response.ok) throw new Error(`Serviço Auth indisponível (HTTP ${response.status}).`);

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_HOMOLOG, connectionTimeoutMillis: 12000 });
try {
  await client.connect();
  await client.query('begin read only');
  const migrationDir = new URL('../supabase/migrations/', import.meta.url);
  const expected = [...new Set((await Promise.all((await readdir(migrationDir)).filter(name => name.endsWith('.sql')).map(async name =>
    [...(await readFile(new URL(name, migrationDir), 'utf8')).matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.([a-z_]+)/gi)].map(match => match[1])
  ))).flat())];
  const { rows: tables } = await client.query(`
    select c.relname, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = any($1) and c.relkind = 'r'
  `, [expected]);
  const protectedCount = tables.filter(row => row.relrowsecurity).length;
  const { rows: policies } = await client.query("select count(*)::int as total from pg_policies where schemaname in ('public','storage')");
  const { rows: indexes } = await client.query("select count(*)::int as total from pg_indexes where schemaname='public' and tablename = any($1)", [expected]);
  const { rows: functions } = await client.query("select to_regprocedure('public.create_company_with_branch(text,text,text,text,text)') is not null as company_rpc, to_regprocedure('public.create_branch_with_location(uuid,text)') is not null as branch_rpc, to_regprocedure('public.search_products(uuid,uuid,text,integer,integer)') is not null as search_rpc, to_regprocedure('public.stock_dashboard(uuid,uuid)') is not null as stock_rpc, to_regprocedure('public.stock_replenishment(uuid,uuid,integer)') is not null as replenishment_rpc, to_regprocedure('public.receive_purchase(uuid,numeric,uuid)') is not null as purchase_rpc, to_regprocedure('public.create_customer(uuid,uuid,text,bigint,uuid)') is not null as customer_rpc, to_regprocedure('public.save_sale_with_customer(uuid,uuid,uuid,text,jsonb,jsonb,uuid,bigint,bigint,date,uuid,uuid)') is not null as credit_rpc, to_regprocedure('public.executive_scope_summary(uuid,uuid,date,date)') is not null as executive_rpc, to_regprocedure('public.reconcile_bank_transaction(uuid,text,date,bigint,uuid)') is not null as reconciliation_rpc, to_regprocedure('public.create_recurring_expense(uuid,uuid,text,bigint,integer,date,date,text,text,uuid)') is not null as recurring_rpc, to_regprocedure('public.generate_recurring_expenses(uuid,uuid,date)') is not null as recurring_generate_rpc");
  const { rows: history } = await client.query("select to_regclass('supabase_migrations.schema_migrations') is not null as present");
  await client.query('rollback');
  if (protectedCount !== expected.length || Object.values(functions[0]).some(present => !present)) {
    throw new Error('Schema de homologação incompleto: tabelas RLS ou RPCs ausentes.');
  }
  console.log(`Homologação: Auth health OK, PostgreSQL OK, RLS ${protectedCount}/${expected.length}, políticas ${policies[0].total}, índices ${indexes[0].total}, histórico CLI ${history[0].present ? 'presente' : 'ausente'}.`);
} finally {
  await client.end().catch(() => {});
}
