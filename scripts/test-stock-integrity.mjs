import assert from 'node:assert/strict';
import { databaseApi } from '../src/lib/database-api.ts';
import { loadPurchasePage, loadTransferPage, purchaseDetails, pageNumber } from '../src/lib/receiving-pages.ts';
import { testDatabase } from './synthetic-db.mjs';

const db = await testDatabase();
const one = async (sql, ...args) => (await db.query(sql, args)).rows[0];
try {
  await db.exec('set role authenticated');
  const { company_id: empresa } = await one('select company_id from public.products order by company_id limit 1');
  const filial = async nome => (await one(
    'select public.create_branch_with_location($1,$2) as id', empresa, nome,
  )).id;
  const produto = async (loja, name, sku, saldo) => (await one(
    'select public.create_product_with_opening($1,$2,$3::jsonb,$4) as id', empresa, loja,
    JSON.stringify({ name, sku, unit: 'UN', sale_price_cents: 5000, acquisition_cost_cents: 1000 }), saldo,
  )).id;
  const saldo = async id => Number((await one(
    'select coalesce(sum(quantity),0) as qtd from public.stock_balances where product_id=$1', id,
  )).qtd);

  // 1. A única entrada que deve permanecer é a compra de 10 unidades a R$ 30.
  const loja = await filial('Loja de teste');
  const arroz = await produto(loja, 'Arroz', 'ARROZ', 10);
  const abertura = await one(
    "select id,location_id from public.stock_movements where product_id=$1 and kind='opening'", arroz,
  );
  const valor = async () => Number((await one(
    'select known_value_cents from public.stock_dashboard($1,$2)', empresa, loja,
  )).known_value_cents);
  assert.equal(await valor(), 10000);
  const fornecedor = await one("select public.create_supplier($1,$2,'Fornecedor de teste') as id", empresa, loja);
  const pedido = await one(
    "select public.create_purchase_request($1,$2,$3,10,'manual',gen_random_uuid()) as id", empresa, loja, arroz,
  );
  const cotacao = await one('select public.quote_purchase($1,$2,3000) as id', pedido.id, fornecedor.id);
  await one("select public.advance_purchase($1,'approve',$2)", pedido.id, cotacao.id);
  await one("select public.advance_purchase($1,'order')", pedido.id);
  await one('select public.receive_purchase($1,10,gen_random_uuid())', pedido.id);
  assert.equal(await valor(), 40000);
  await one("select public.record_stock_movement($1,$2,$3,$4,'reversal',-10,null,'Estorno',null,gen_random_uuid(),$5)",
    empresa, loja, abertura.location_id, arroz, abertura.id);
  const qtd = await saldo(arroz);
  const painel = await valor();
  // A leitura do custo dos movimentos exige o papel da base de teste.
  await db.exec('reset role');
  const livro = Number((await one(
    'select sum(sign(quantity_delta) * total_cost_cents) as total from public.stock_movements where product_id=$1', arroz,
  )).total);
  await db.exec('set role authenticated');

  assert.equal(qtd,10);
  assert.equal(painel,30000);
  assert.equal(painel,livro);
  // 2. Um produto sem saldo inicial recebe três unidades durante o inventário.
  const cafe = await produto(loja, 'Café', 'CAFE', 0);
  const inventario = await one("select public.open_inventory($1,$2,'Contagem',false) as id", empresa, loja);
  const linhas = await one(
    'select count(*)::int as n from public.inventory_count_lines where count_id=$1', inventario.id,
  );
  await db.query('select public.count_inventory_line(count_id,id,expected_quantity,false) from public.inventory_count_lines where count_id=$1',
    [inventario.id]);
  await one("select public.record_stock_movement($1,$2,$3,$4,'adjustment_in',3,null,'Ajuste inicial',null,gen_random_uuid())",
    empresa, loja, abertura.location_id, cafe);
  assert.equal(await saldo(cafe), 3);

  assert.equal(linhas.n,1);
  await assert.rejects(one('select public.approve_inventory($1)',inventario.id),/stock changed/);
  assert.equal((await one('select status from inventory_counts where id=$1',inventario.id)).status,'review');
  const atual = await one("select public.cancel_inventory($1,$2,$3,'Novo saldo',true) as id",empresa,loja,inventario.id);
  const contagem = await db.query('select public.count_inventory_line(count_id,id,expected_quantity,false) from inventory_count_lines where count_id=$1',[atual.id]);
  assert.equal(contagem.rows.length,2);
  await one('select public.approve_inventory($1)',atual.id);
  assert.equal((await one('select status from inventory_counts where id=$1',atual.id)).status,'closed');
  // 3. Duas lojas com produtos distintos na mesma unidade e sem vínculo cadastrado.
  const origem = await filial('Origem da transferência');
  const destino = await filial('Destino da transferência');
  const de = await produto(origem, 'Arroz', 'ARROZ', 10);
  const para = await produto(destino, 'Detergente', null, 0);

  const transferir = (a,b) => one(
    'select public.request_stock_transfer($1,$2,$3,$4,$5,1) as id', empresa, origem, destino, a, b);
  await assert.rejects(transferir(de,para), /incompatible/);
  const semCodigo = await produto(origem,'Produto sem SKU',null,5);
  await assert.rejects(transferir(semCodigo,para), /incompatible/);
  const equivalente = await produto(destino,'Arroz', 'ARROZ',0);
  await assert.rejects(transferir(semCodigo,equivalente), /incompatible/);
  assert.equal(await saldo(para),0);
  const opcoes = busca => db.query('select * from public.stock_transfer_options($1,$2,$3,$4,0)',
    [empresa,origem,destino,busca]);
  assert.deepEqual((await opcoes('Arróz')).rows.map(item=>[item.from_id,item.to_id]),[[de,equivalente]]);
  assert.equal((await opcoes('Detergente')).rows.length,0);
  const { id } = await transferir(de,equivalente);
  const avancar = acao => one('select public.advance_stock_transfer($1,$2) as status',id,acao);
  await avancar('approve');
  await avancar('pick');
  const renomear = sku => db.query('update products set sku=$1 where id=$2',[sku,equivalente]);
  await renomear('DIFERENTE');
  assert.equal((await opcoes('')).rows.length,0);
  await assert.rejects(avancar('ship'), /incompatible/);
  assert.equal(await saldo(de),10);
  await renomear('ARROZ');
  await avancar('ship');

  // Old open operations must remain reachable after many more recent closed ones.
  const pendente = await one(
    "select public.create_purchase_request($1,$2,$3,5,'manual',gen_random_uuid()) as id",empresa,loja,arroz);
  const proposta = await one('select public.quote_purchase($1,$2,1000) as id',pendente.id,fornecedor.id);
  await one("select public.advance_purchase($1,'approve',$2)",pendente.id,proposta.id);
  await one("select public.advance_purchase($1,'order')",pendente.id);
  await one('select public.receive_purchase($1,1,gen_random_uuid())',pendente.id);
  await db.exec('reset role');
  await db.query(`insert into public.purchase_requests
    (company_id,branch_id,product_id,quantity,origin,status,requested_by,request_key)
    select $1,$2,$3,1,'manual','cancelled',auth.uid(),gen_random_uuid() from generate_series(1,101)`,
    [empresa,loja,arroz]);
  await db.query(`insert into public.stock_transfers
    (company_id,from_branch_id,to_branch_id,from_product_id,to_product_id,quantity,status,correlation_id,requested_by)
    select $1,$2,$3,$4,$5,1,'cancelled',gen_random_uuid(),auth.uid() from generate_series(1,51)`,
    [empresa,origem,destino,de,equivalente]);
  await db.exec('set role authenticated');
  const client=databaseApi(work=>work((sql,params)=>db.query(sql,params)));
  const filter={companyId:empresa,branchId:loja,page:1,pending:true};
  const pedidos=await loadPurchasePage(client,filter);
  assert.ifError(pedidos.error);
  assert.equal(pedidos.count,1);
  assert.equal(pedidos.data[0].id,pendente.id);
  assert.equal(pedidos.data[0].products.name,'Arroz');
  const [propostas,recebimentos]=await purchaseDetails(client,empresa,loja,[pendente.id]);
  assert.equal(propostas[0].id,proposta.id);
  assert.equal(Number(recebimentos[0].quantity),1);
  const historico=await loadPurchasePage(client,{...filter,page:3,pending:false});
  assert.equal(historico.count,103);
  assert.ok(historico.data.some(item=>item.id===pendente.id));
  const recebido=await loadTransferPage(client,{...filter,branchId:destino});
  assert.equal(recebido.count,1);
  assert.equal(recebido.data[0].id,id);
  const enviado=await loadTransferPage(client,{...filter,branchId:origem,page:2,pending:false});
  assert.equal(enviado.count,52);
  assert.ok(enviado.data.some(item=>item.id===id));
  assert.equal(pageNumber('-3'),1);
  assert.equal(pageNumber('1.5'),1);
  assert.equal(pageNumber('3'),3);
  await renomear(null);
  await assert.rejects(avancar('receive'), /incompatible/);
  assert.equal(await saldo(equivalente),0);
  await renomear('ARROZ');
  await avancar('receive');
  assert.equal((await avancar('complete')).status,'completed');
  assert.equal(await saldo(de),9);
  assert.equal(await saldo(equivalente),1);
  // Rounding a 20 g opening before removing it changes the cost of the 120 g left.
  const balanca = await filial('Mercado por peso');
  const granel = (await one(
    'select public.create_product_with_opening($1,$2,$3::jsonb,0.02) as id',empresa,balanca,
    JSON.stringify({name:'Item a granel',sku:'KG-1',unit:'KG',sale_price_cents:500,acquisition_cost_cents:101})
  )).id;
  const inicial = await one("select id,location_id from stock_movements where product_id=$1 and kind='opening'",granel);
  const local = [empresa,balanca,inicial.location_id,granel];
  await one("select public.record_stock_movement($1,$2,$3,$4,'adjustment_in',0.12,254,'Entrada fracionada',null,gen_random_uuid())",...local);
  await one("select public.record_stock_movement($1,$2,$3,$4,'reversal',-0.02,null,'Estorno',null,gen_random_uuid(),$5)",...local,inicial.id);
  assert.equal(await saldo(granel),0.12);
  assert.equal(Number((await one('select known_value_cents from stock_dashboard($1,$2)',empresa,balanca)).known_value_cents),30);
  await db.exec('reset role');
  const custoFracionado=await one(`select sum(sign(quantity_delta)*total_cost_cents)::int as total
    from stock_movements where product_id=$1`,granel);
  assert.equal(custoFracionado.total,30);
  console.log('Custo do estorno, alteração de escopo do inventário e equivalência entre filiais conferidos.');
} finally {
  await db.close();
}
