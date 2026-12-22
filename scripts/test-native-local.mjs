// Isolated integration test. Never accepts a database URL, existing cluster or fixed port.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, writeFile, unlink, rm } from 'node:fs/promises';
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
const upgrade = process.argv.includes('--upgrade');
let cluster = join(dir, 'data');
// Recreate the published V2 schema from its immutable SQL in this test's
// private folder. Never edit the source tree or take a user-supplied path.
async function previousInstaller() {
  const previous=join(dir,'v2');
  const files=await readdir('supabase/migrations');
  const installer=join(previous,'scripts','init-local-db.mjs');
  assert.ok(files.includes('202612100076_mobile_service.sql'));
  await cp('scripts/init-local-db.mjs',installer);
  await cp('local',join(previous,'local'),{recursive:true});
  for(const file of files.filter(f=>f.endsWith('.sql')&&f<'202612100077_')){
    await cp(join('supabase/migrations',file),join(previous,'supabase','migrations',file));
  }
  return installer;
}
// A stopped PostgreSQL cluster can be copied to a new directory with the
// same binaries. The previous directory stays untouched during the upgrade.
async function reopenCopy(folder){
  await closeClients();
  stop();
  const copy = join(dir,folder);
  await mkdir(copy,{mode:0o700});
  await cp(cluster,copy,{recursive:true});
  cluster=copy;
  start();
}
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
  const install=upgrade?await previousInstaller():'scripts/init-local-db.mjs';
  console.log(run(process.execPath,[install],{...adminEnv,TR_CONTROL_LOCAL_RUNTIME_PASSWORD:password}).trim());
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
  let previousTitle;
  if(upgrade){
    previousTitle=await sql("select public.create_financial_entry($1,$2,'expense','Despesa V2',14905,'2030-05-10',null,null,1,gen_random_uuid()) as value",args);
    await reopenCopy('restored-v2');
    const restored=await connect();
    await identify(restored);
    const old=await query(restored,`select to_regclass('public.operation_journal') is null as previous,
      (select count(*)::int from public.sales where status='completed') as sales,
      (select sum(amount_cents)::int from public.sale_payments) as paid,
      (select sum(quantity)::int from public.stock_balances where product_id=$1) as quantity,
      (select amount_cents::int from public.financial_entries where id=$2) as title`,[product,previousTitle]);
    assert.deepEqual(old,{previous:true,sales:1,paid:100,quantity:0,title:14905});
    await closeClients();
    const update=verified=>run(process.execPath,['scripts/init-local-db.mjs'],
      {...adminEnv,TR_CONTROL_LOCAL_BACKUP_VERIFIED:verified});
    assert.throws(()=>update('0'),error=>String(error.stderr).includes('backup restaurável'));
    update('1');
    update('1');
  }else{
    await closeClients();
    stop();
    start();
  }
  const reconnected = await connect();
  await identify(reconnected);
  const verification = await query(reconnected, `select
    (select count(*)::int from public.sales where status='completed') as sales,
    (select sum(quantity)::int from public.stock_balances where product_id=$1) as balance,
    (select count(*)::int from public.customers) as customers,
    (select sum(amount_cents)::int from public.sale_payments) as paid`, [product]);
  assert.deepEqual(verification,{sales:1,balance:0,customers:1,paid:100});
  if(upgrade){
    const {calendar}=await query(reconnected,'select public.finance_console($1,$2,$3) as calendar',
      [...args,{tab:'calendar',day:'2030-05-10',month:'2030-05-01'}]);
    assert.equal(calendar.entries.length,1);
    assert.equal(calendar.entries[0].id,previousTitle);
    assert.equal(calendar.entries[0].selected,14905);
    console.log('V2 restaurada e atualizada duas vezes. Venda, saldo, cliente, pagamento e despesa no novo calendário preservados.');
  }
  console.log('PostgreSQL nativo: inicialização, perfil local, última unidade disputada por duas conexões, persistência após reinício do banco e pagamento único conferidos.');

  const concurrent = await connect();
  await identify(concurrent);
  const createProduct = async (sku, qty) => (await query(reconnected,
    'select public.create_product_with_opening($1,$2,$3::jsonb,$4) as value',
    [...args,{name:'Produto '+sku,sku,unit:'UN',sale_price_cents:500,acquisition_cost_cents:200},qty])).value;
  const article = await createProduct('NATIVE-02',5);
  const key = randomUUID();
  const lines = JSON.stringify([{product_id:article,unit:'UN',quantity:1,unit_price_cents:500,discount_cents:0}]);
  const sync = client => query(client,
    'select public.sync_cash_draft($1,$2,$3,$4::jsonb,null,500,$5) as id',[...args,session,lines,key]);
  const [first,second] = await Promise.all([sync(reconnected),sync(concurrent)]);
  assert.equal(first.id,second.id);
  assert.deepEqual(await query(reconnected,`select
    (select count(*)::int from sale_payments where sale_id=$1) as payments,
    (select sum(quantity)::int from stock_balances where product_id=$2) as balance`,[first.id,article]),
  {payments:1,balance:4});

  // Two independent checkouts still showing the same approved quote.
  const customer = (await query(reconnected, 'select id from customers limit 1')).id;
  const quote = (await query(reconnected,`select public.create_quote_with_delivery(
    $1,$2,$3,current_date+7,$4::jsonb,0,0,0,'',gen_random_uuid(),null,'','') as id`,
  [...args,customer,JSON.stringify([{product_id:article,quantity:1,discount_cents:0}])])).id;
  await query(reconnected,"select public.transition_quote($1,'approved')",[quote]);
  const stamp = (await query(reconnected,
    "select public.commercial_document_detail($1,$2,$3,'quote')->>'updated_at' as stamp",[...args,quote])).stamp;
  const sell = client => query(client,
    "select public.manage_commercial_document($1,$2,$3,'quote',$4,'sell',$5,null) as id",[...args,quote,stamp,session]);
  const conversion = await Promise.allSettled([sell(reconnected),sell(concurrent)]);
  assert.equal(conversion.filter(r=>r.status==='fulfilled').length,1);
  assert.match(conversion.find(r=>r.status==='rejected').reason.message,/commercial document changed/);
  assert.deepEqual(await query(reconnected,`select count(*)::int as orders, count(p.id)::int as payments
    from commercial_documents d left join sale_payments p on p.sale_id=d.sale_id where source_quote_id=$1`,[quote]),
  {orders:1,payments:1});

  // Hold an uncommitted first balance until the other connection tries to close
  // the count. Wait for the database lock itself, not an arbitrary delay.
  const extra = await createProduct('NATIVE-03',0);
  const count = (await query(reconnected,
    "select public.open_inventory($1,$2,'Contagem concorrente',false) as id",args)).id;
  await reconnected.query(`select public.count_inventory_line(count_id,id,expected_quantity,false)
    from inventory_count_lines where count_id=$1`,[count]);
  const {location_id} = await query(reconnected,'select location_id from stock_balances where product_id=$1',[article]);
  await concurrent.query("set lock_timeout='10s'");
  await reconnected.query('begin');
  try {
    await reconnected.query(`select public.record_stock_movement($1,$2,$3,$4,'adjustment_in',
      3,null,'Movimento concorrente',null,gen_random_uuid())`,[...args,location_id,extra]);
    const closing = concurrent.query('select public.approve_inventory($1)',[count]).then(()=>null,error=>error);
    const deadline = Date.now()+5000;
    let waiting = false;
    while (!waiting && Date.now()<deadline) {
      waiting = (await query(reconnected,
        'select pg_backend_pid()=any(pg_blocking_pids($1)) as blocked',[concurrent.processID])).blocked;
      if (!waiting) await new Promise(resolve=>setTimeout(resolve,15));
    }
    await reconnected.query('commit');
    const result = await closing;
    assert.ok(waiting,'A aprovação deveria aguardar a gravação do estoque.');
    assert.match(result?.message??'',/stock changed during count/);
    assert.equal((await query(concurrent,'select status from inventory_counts where id=$1',[count])).status,'review');
  } catch (error) {
    await reconnected.query('rollback');
    throw error;
  }
  console.log('PostgreSQL nativo: reenvio simultâneo, conversão simultânea e inventário com entrada concorrente conferidos.');

  // V3 must also be correct with two real SQL sessions, including the case
  // where the first response is lost while the other terminal is retrying.
  await assert.rejects(query(concurrent,'select public.v3_practice($1,$2,true)',args),/demo only/);
  const stock=async(client,action,body,token=randomUUID())=>(await query(client,
    'select public.stock_operation($1,$2,$3,$4::jsonb,$5) as result',[...args,action,body,token])).result;
  const finance=async(client,action,body,token=randomUUID())=>(await query(client,
    'select public.finance_operation($1,$2,$3,$4::jsonb,$5) as result',[...args,action,body,token])).result;
  async function singleWinner(requests,reason){
    const results=await Promise.allSettled(requests);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.match(results.find(r=>r.status==='rejected').reason.message,reason);
    return results.find(r=>r.status==='fulfilled').value;
  }
  const sku=await createProduct('V3-NATIVE-ONE',2);
  const lot=await stock(reconnected,'lot',{product:sku,qty:1,lot:'ÚNICO',expires:'2099-10-10'});
  const lose=client=>stock(client,'loss',{product:sku,qty:1,kind:'damage',lotId:lot.id,reason:'Avaria conferida'});
  const lost=await singleWinner([lose(reconnected),lose(concurrent)],/insufficient lot/);
  const restore=client=>stock(client,'reverse',{movement:lost.id});
  await singleWinner([restore(reconnected),restore(concurrent)],/invalid reversal/);
  const catalog=async()=> (await query(concurrent,"select public.stock_console($1,$2,$3::jsonb) s",
    [...args,{product:sku}])).s.items[0];
  assert.equal((await catalog()).on_hand,2);
  const price=(client,price)=>stock(client,'prices',{rows:[{id:sku,old:500,price,cost:200}]});
  await singleWinner([price(reconnected,600),price(concurrent,700)],/price changed/);
  assert([600,700].includes((await catalog()).price));
  const token=randomUUID(),bill={kind:'expense',description:'Teste de concorrência',due:'2030-01-31',
    amount:923,parts:1,party:'Teste',category:'Teste'};
  const billA=client=>finance(client,'create',{rows:[bill]},token);
  const [x,y]=await Promise.all([billA(reconnected),billA(concurrent)]);
  assert.deepEqual(x,y);
  const {id:account}=await query(concurrent,"select id from financial_accounts where company_id=$1 and branch_id=$2 and kind='cash' limit 1",args);
  const batch=client=>finance(client,'settle',{kind:'expense',account,rows:[{id:x.id,due:bill.due,amount:923,expected:923}]});
  await singleWinner([batch(concurrent),batch(reconnected)],/entry changed/);
  const check=await query(reconnected,"select count(*)::int n,sum(paid_cents)::int paid from financial_entries where description=$1",[bill.description]);
  assert.deepEqual(check,{n:1,paid:923});
  console.log('V3 em duas conexões. Lote, estorno, preços, título repetido e baixa sem duplicação conferidos.');
  if(upgrade){
    const doc=randomUUID();
    const proof={name:'Exemplo.pdf',mime:'application/pdf',content:Buffer.from('%PDF-1.4\nSomente teste\n%%EOF').toString('base64')};
    await finance(concurrent,'document',{entry:x.id,...proof},doc);
    const before=await catalog();
    await reopenCopy('restored-v3');
    const restored=await connect();
    await identify(restored);
    const after=await query(restored,`select public.read_finance_document($1,$2,$3) as proof,
      public.stock_console($1,$2,$4::jsonb) as stock,
      (select paid_cents::int from public.financial_entries where id=$5) as paid`,
      [...args,doc,{product:sku},x.id]);
    assert.deepEqual(after.proof,proof);
    assert.deepEqual(after.stock.items[0],before);
    assert.equal(after.paid,923);
    assert.deepEqual(await billA(restored),x);
    console.log('Cópia V3 restaurada com preço, lote, comprovante, baixa e histórico contra duplicação.');
  }
} catch (error) {
  console.error(String(error.stderr || error.message).replaceAll(admin, '[redigido]').replaceAll(password,'[redigido]').slice(0,900));
  process.exitCode=1;
} finally {
  await closeClients();
  if (running || existsSync(join(cluster,'postmaster.pid'))) stop();
  if (!existsSync(join(cluster,'postmaster.pid')) && dir.startsWith(join(root,'native-check-')))
    await rm(dir,{recursive:true,force:true,maxRetries:4});
}
