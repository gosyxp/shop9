import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {testDatabase} from './synthetic-db.mjs';
import {databaseApi} from '../src/lib/database-api.ts';
import {cashDraft, cashDraftArgs} from '../src/lib/cash-draft.ts';
import {localStation} from '../src/lib/local-station.ts';

const getHeaders = (overrides={}) => new Headers({host:'127.0.0.1:3107',...overrides});
const proof = randomBytes(32).toString('base64url');
const settings = {TR_CONTROL_LOCAL_HTTPS:'1', TR_CONTROL_GATEWAY_HOST:'loja.local:3443',TR_CONTROL_GATEWAY_TOKEN:proof};
const terminal = randomUUID(), branch=randomUUID();
const remote = {host:'loja.local:3443','x-forwarded-proto':'https',
  'x-tr-control-terminal-id':terminal,'x-tr-control-branch-id':branch};
assert.equal(localStation(getHeaders(remote),settings),null);
assert.equal(localStation(getHeaders({...remote,'x-tr-control-gateway':proof}),{}),null);
assert.deepEqual(localStation(getHeaders({...remote,'x-tr-control-gateway':proof}),settings),{terminal,branch,secure:true});
assert.deepEqual(localStation(getHeaders(),settings),{terminal:null,branch:null,secure:false});
assert.equal(localStation(getHeaders({'x-tr-control-terminal-id':terminal}),settings),null);

const db=await testDatabase({seed:false});
try {
  const query=async(sql,params=[]) => (await db.query(sql,params)).rows[0];
  const operatorId=randomUUID();
  await db.query('insert into auth.users(id) values($1)',[operatorId]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[operatorId]);
  const {scope}=await query("select public.create_company_with_branch('Teste','Teste de venda','00000000191','general','Matriz') as scope");
  const args=[scope.company_id,scope.branch_id];
  const {id:sessionId}=await query("select public.open_cash_session($1,$2,'Caixa 01',0) as id",args);
  const {id:product_id}=await query("select public.create_product_with_opening($1,$2,$3::jsonb,1) as id",
    [...args,JSON.stringify({name:'Produto',sku:'CA1',unit:'UN',sale_price_cents:500,acquisition_cost_cents:200})]);
  const row=cashDraft.parse({companyId:scope.company_id,branchId:scope.branch_id,sessionId,operatorId,
    sellerId:null,totalCents:500,requestKey:randomUUID(),savedAt:new Date().toISOString(),
    items:[{name:'Produto',product_id,unit_price_cents:500,quantity:1,discount_cents:0}]});
  assert.equal('name' in row.items[0],false);
  assert.equal(cashDraft.safeParse({...row,totalCents:490}).success,false);
  const api=databaseApi(work=>work((sql,params)=>db.query(sql,params.map(p=>Array.isArray(p)?JSON.stringify(p):p))));
  const replay=body=>api.rpc('sync_cash_draft',cashDraftArgs(body));
  const priceConflict=await replay({...row,totalCents:400,items:[{...row.items[0],unit_price_cents:400}]});
  assert.match(priceConflict.error.message,/price changed/);
  const withUnit=unit=>cashDraft.parse({...row,items:[{...row.items[0],unit}]});
  assert.match((await replay(withUnit('KG'))).error?.message??'',/unit changed/);
  const sold=await replay(withUnit('UN'));
  assert.equal(sold.error,null);
  assert.ok(sold.data);
  assert.deepEqual(await replay(row),sold,'pendências antigas sem unidade continuam compatíveis');
  assert.deepEqual(await replay(withUnit('UN')),sold);
  assert.match((await replay(withUnit('KG'))).error.message,/different operation/);
  assert.match((await replay({...row,requestKey:randomUUID()})).error.message,/insufficient stock/);
  const totals=await query(`select (select count(*)::int from public.sales) as sales,
    (select sum(amount_cents)::int from public.sale_payments) as total,
    (select sum(quantity)::int from public.stock_balances) as stock`);
  assert.deepEqual(totals,{sales:1,total:500,stock:0});
  console.log('Estação local e LAN, preço alterado, reenvio, conflito de estoque e confirmação única validados.');
} finally { await db.close(); }
