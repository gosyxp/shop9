// Isolated integration test. Never accepts a database URL, existing cluster or fixed port.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile, unlink, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import pg from 'pg';

const bin = process.env.TR_TEST_PG_BIN;
if (!bin) throw Error('Informe TR_TEST_PG_BIN com a pasta de binários do PostgreSQL de teste.');
const run = (exe, args, env = {}) => execFileSync(exe, args, {
  windowsHide: true, timeout: 90000, encoding: 'utf8', env: { ...process.env, ...env },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const portCheck = createServer();
await new Promise((ok, fail) => portCheck.once('error', fail).listen(0, '127.0.0.1', ok));
const port = portCheck.address().port;
await new Promise(ok => portCheck.close(ok));
const root = resolve('.local-demo');
await mkdir(root, {recursive:true});
const dir = await mkdtemp(join(root, 'native-check-'));
const cluster = join(dir, 'data');
const pwFile = join(dir, 'initial.txt');
const secret = () => randomBytes(32).toString('hex');
const admin = secret(), password = secret();
const url = (name, pwd) => 'postgresql://' + name + ':' + pwd + '@127.0.0.1:' + port + '/postgres';
const adminEnv = { TR_CONTROL_LOCAL_ADMIN_DATABASE_URL: url('test_admin', admin) };
const exe = name => join(bin, name + (process.platform === 'win32' ? '.exe' : ''));
// Do not pass Node pipes to the long-lived postmaster on Windows.
const ctl = (...args) => execFileSync(exe('pg_ctl'), ['-D',cluster,'-w', ...args], {
  windowsHide:true, stdio:'ignore', timeout:90000,
});
let running = false;
function start() {
  ctl('-l',join(dir, 'server.log'),'-o', '-h 127.0.0.1 -p ' + port, 'start');
  running = true;
}
function stop() {
  ctl('-m','fast','stop');
  running = false;
}
const clients = [];
async function connect() {
  const client = new pg.Client({ connectionString:url('tr_control_runtime',password),connectionTimeoutMillis:5000 });
  await client.connect();
  clients.push(client);
  return client;
}
async function closeClients() {
  await Promise.all(clients.splice(0).map(client => client.end()));
}
try {
  await writeFile(pwFile, admin+'\n', {flag:'wx',mode:0o600});
  try {
    run(exe('initdb'), ['-D', cluster, '--username=test_admin', '--auth=scram-sha-256',
      '--encoding=UTF8','--locale=C','--pwfile='+pwFile]);
  } finally { await unlink(pwFile); }
  start();
  console.log(run(process.execPath,['scripts/init-local-db.mjs'],{...adminEnv,TR_CONTROL_LOCAL_RUNTIME_PASSWORD:password}).trim());
  run(process.execPath,['scripts/local-admin.mjs','create','test@local.test'],{...adminEnv,TR_CONTROL_LOCAL_ADMIN_PASSWORD:secret()});
  const operator = await connect();
  const query = async (client, sql, params=[]) => (await client.query(sql,params)).rows[0];
  const id = (await query(operator, 'select id from local_control.users')).id;
  async function identify(client) {
    await client.query('set role authenticated');
    await client.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  }
  await identify(operator);
  const sql = async (stmt, args) => (await query(operator, stmt, args)).value;
  const scope = await sql("select public.create_company_with_branch('Teste local','Teste local','52998224725','general','Matriz') as value");
  const args=[scope.company_id, scope.branch_id];
  const product = await sql('select public.create_product_with_opening($1,$2,$3::jsonb,1) as value',
    [...args,{name:'Item único', sku:'NATIVE-01', unit:'UN',sale_price_cents:100,acquisition_cost_cents:40}]);
  await sql("select public.create_customer($1,$2,'Cliente sintético',0,gen_random_uuid()) as value", args);
  const session = await sql("select public.open_cash_session($1,$2,'Caixa de teste',0) as value",args);
  const other = await connect();
  await identify(other);
  const claim = client => query(client, "select public.save_sale($1,$2,$3,'complete',$4::jsonb,$5::jsonb,null,0,0,null,$6,null) as value",
    [...args,session,JSON.stringify([{product_id:product,quantity:1,discount_cents:0}]),
      JSON.stringify([{method:'cash',amount_cents:100}]),randomUUID()]);
  const attempts=await Promise.allSettled([claim(operator),claim(other)]);
  assert.equal(attempts.filter(result=>result.status==='fulfilled').length,1);
  assert.match(attempts.find(result=>result.status==='rejected').reason.message,/insufficient stock/);
  await closeClients();
  stop();
  start();
  const reconnected = await connect();
  await identify(reconnected);
  const verification = await query(reconnected, `select
    (select count(*)::int from public.sales where status='completed') as sales,
    (select sum(quantity)::int from public.stock_balances where product_id=$1) as balance,
    (select count(*)::int from public.customers) as customers,
    (select sum(amount_cents)::int from public.sale_payments) as paid`, [product]);
  assert.deepEqual(verification,{sales:1,balance:0,customers:1,paid:100});
  console.log('PostgreSQL nativo: inicialização, perfil local, última unidade disputada por duas conexões, persistência após reinício do banco e pagamento único conferidos.');
} catch (error) {
  console.error(String(error.stderr || error.message).replaceAll(admin, '[redigido]').replaceAll(password,'[redigido]').slice(0,900));
  process.exitCode=1;
} finally {
  await closeClients();
  if (running || existsSync(join(cluster,'postmaster.pid'))) stop();
  if (!existsSync(join(cluster,'postmaster.pid')) && dir.startsWith(join(root,'native-check-')))
    await rm(dir,{recursive:true,force:true,maxRetries:4});
}
