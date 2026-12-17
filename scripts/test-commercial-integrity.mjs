// Disposable, in-memory PostgreSQL. Never connects to the configured database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './synthetic-db.mjs';
import { z } from 'zod';
import { lineAmountCents } from '../src/lib/money.ts';
import { databaseApi } from '../src/lib/database-api.ts';
import { loadSaleHistory } from '../src/app/app/[companyId]/[branchId]/pos/sale-history.ts';

const db=await testDatabase({seed:false});
const one=async(sql,params=[])=>(await db.query(sql,params)).rows[0];
try{
  for(const [quantity,price] of [['1.005',100],['0.0001',5000],['0.0001',4999],['3.0000',199],['1.255',100],['999998.9999',8750000123]]){
    const {expected}=await one('select round($1::numeric(18,4)*$2::bigint)::bigint as expected',[quantity,price]);
    assert.equal(lineAmountCents(quantity,price),Number(expected));
    assert.equal(lineAmountCents(Number(quantity),String(price)),Number(expected));
  }
  assert.equal(lineAmountCents('1,005',100),101);
  for(const [quantity,price] of [[1.00001,100],[-1,100],[1,-1],[Infinity,1],[1,0.5],[999999,Number.MAX_SAFE_INTEGER]])
    assert.equal(lineAmountCents(quantity,price),null);

  const user=randomUUID();
  await db.query('insert into auth.users(id) values($1)',[user]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  const {scope}=await one("select public.create_company_with_branch('Loja sintética','Loja sintética Ltda','00000000191','general','Matriz') as scope");
  const tenant=[scope.company_id,scope.branch_id];
  const {id:session}=await one("select public.open_cash_session($1,$2,'Caixa sintético',1000) as id",tenant);
  for(const kind of ['withdrawal','supply']){
    const ids=new Set();
    for(let index=0;index<3;index++){
      const key=randomUUID();
      const record=()=>one("select public.record_cash_operation($1,$2,100,'Teste repetido',$3) as id",[session,kind,key]);
      const {id}=await record();
      ids.add(id);
      assert.equal((await record()).id,id);
    }
    assert.equal(ids.size,3);
  }
  const {id:product}=await one("select public.create_product_with_opening($1,$2,$3::jsonb,10) as id",
    [...tenant,JSON.stringify({name:'Produto por peso',sku:'T-01',unit:'KG',sale_price_cents:100,acquisition_cost_cents:50})]);
  const {id:customer}=await one("select public.create_customer($1,$2,'Cliente sintético',0,$3) as id",[...tenant,randomUUID()]);
  const items=JSON.stringify([{product_id:product,quantity:1.005,discount_cents:0}]);
  const {id:quote}=await one(`select public.create_quote_with_delivery($1,$2,$3,current_date+7,$4::jsonb,
    0,0,0,'',$5,null,'À vista','Retirada') as id`,[...tenant,customer,items,randomUUID()]);
  const snapshot=async(id,kind)=>(await one('select public.commercial_edit_snapshot($1,$2,$3,$4) as doc',[...tenant,id,kind])).doc;
  await db.exec('reset role');
  await db.query("update public.commercial_documents set updated_at='2026-01-01 00:00:00.123456+00' where id=$1",[quote]);
  await db.exec('set role authenticated');
  const original=await snapshot(quote,'quote');
  assert.equal(original.updated_at,'2026-01-01T00:00:00.123456Z');
  assert.equal(z.iso.datetime({offset:true}).parse(original.updated_at),original.updated_at);
  assert.deepEqual(original.lines,JSON.parse(items));
  assert.equal(await snapshot(quote,'order'),null);
  const save=stamp=>one(`select public.revise_quote_with_delivery($1,$2,$3,current_date+8,$4::jsonb,
    0,0,0,'Alterado',null,'À vista','Entrega') as id`,[quote,stamp,customer,items]);
  await assert.rejects(save(new Date(original.updated_at).toISOString()),/quote changed/);
  assert.equal((await save(original.updated_at)).id,quote);
  await assert.rejects(save(original.updated_at),/quote changed/);
  assert.equal((await snapshot(quote,'quote')).notes,'Alterado');
  await one("select public.transition_quote($1,'approved')",[quote]);
  const convert=async()=>(await one('select public.convert_quote_to_order_with_terms($1,current_date+7) as id',[quote])).id;
  const order=await convert();
  const draft=await snapshot(order,'order');
  const updateOrder=(version,lines)=>one(`select public.revise_pending_order($1,$2,$3,$4,$5,current_date+9,
    $6::jsonb,10,3,2,'Revisão',null,'Na entrega','Retirada') as id`,
    [...tenant,order,version,customer,lines]);
  const newItems=JSON.stringify([{product_id:product,quantity:1.005,discount_cents:1}]);
  await assert.rejects(updateOrder(draft.updated_at,'[]'),/invalid order revision/);
  await assert.rejects(updateOrder(draft.updated_at,newItems.replace(product,randomUUID())),/product unavailable/);
  assert.deepEqual(await snapshot(order,'order'),draft,'falha não modifica o pedido');
  assert.equal((await updateOrder(draft.updated_at,newItems)).id,order);
  await assert.rejects(updateOrder(draft.updated_at,newItems),/order changed/);
  assert.equal(await convert(),order);
  const revised=await snapshot(order,'order');
  assert.equal(revised.payment_terms,'Na entrega');
  assert.equal(revised.delivery_terms,'Retirada');
  assert.deepEqual(revised.lines,JSON.parse(newItems));
  assert.equal(Number((await one('select total_cents from public.commercial_documents where id=$1',[order])).total_cents),95);
  assert.equal(Number((await one('select quantity from public.stock_balances where product_id=$1',[product])).quantity),10);
  assert.equal((await one('select count(*)::int as n from public.sales')).n,0);
  await one("select public.transition_order($1,'confirmed')",[order]);
  assert.equal(await snapshot(order,'order'),null);
  await assert.rejects(updateOrder(revised.updated_at,newItems),/order changed/);
  const {id:sale}=await one('select public.convert_order_to_cash_sale_with_seller($1,$2) as id',[order,session]);
  assert.equal(Number((await one('select total_cents from public.sales where id=$1',[sale])).total_cents),95);
  assert.equal(Number((await one('select quantity from public.stock_balances where product_id=$1',[product])).quantity),8.995);
  const client=databaseApi(work=>work((sql,args)=>db.query(sql,args)));
  const {id:parked}=await one(`select public.save_sale($1,$2,$3,'suspend',$4::jsonb,'[]',null,
    0,0,null,gen_random_uuid(),null) as id`,[...tenant,session,items]);
  await db.query(`select public.save_sale($1,$2,$3,'suspend',$4::jsonb,'[]',null,
    0,0,null,gen_random_uuid(),null) from generate_series(1,31)`,[...tenant,session,items]);
  const filter={companyId:scope.company_id,branchId:scope.branch_id,manager:false,operatorId:user,resume:parked};
  const history=await loadSaleHistory(client,filter);
  assert.equal(history.sales.length,30);
  assert.ok(!history.sales.some(row=>row.id===parked));
  assert.ok(history.suspended.some(row=>row.id===parked));
  assert.equal(history.resumeSale.id,parked);
  assert.equal((await loadSaleHistory(client,{...filter,resume:sale})).resumeSale,null);
  assert.equal((await loadSaleHistory(client,{...filter,operatorId:randomUUID()})).resumeSale,null);
  console.log('OK: centavos, caixa, microssegundos, conflito concorrente, revisão, conversão, saldo e retomada após mais de 30 vendas.');
}finally{await db.close();}
