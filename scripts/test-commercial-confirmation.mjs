import assert from 'node:assert/strict';
import { testDatabase } from './synthetic-db.mjs';

const banco = await testDatabase();
const consultar = async (sql, parametros = []) => (await banco.query(sql, parametros)).rows;
const umaLinha = async (sql, parametros = []) => {
  const linhas = await consultar(sql, parametros);
  assert.equal(linhas.length, 1, 'O cenário exige exatamente um registro');
  return linhas[0];
};
try {
  const origem = await umaLinha("select * from commercial_documents where kind='order' limit 1");
  const escopo = [origem.company_id, origem.branch_id];
  const { id: produto } = await umaLinha(
    'select id from products where company_id=$1 and branch_id=$2', escopo,
  );
  await banco.exec('set role authenticated');
  const { id: caixa } = await umaLinha(
    "select public.open_cash_session($1,$2,'Caixa teste',0) as id", escopo,
  );
  const item = (id, quantidade) => ({ product_id: id, quantity: quantidade, discount_cents: 0 });

  const detalhe = async (id, tipo) => (await umaLinha(
    'select public.commercial_document_detail($1,$2,$3,$4) as doc', [...escopo, id, tipo],
  )).doc;
  const acao = (doc, nome, filial = escopo[1]) => umaLinha(
    'select public.manage_commercial_document($1,$2,$3,$4,$5,$6,$7,current_date+1) as id',
    [escopo[0], filial, doc.id, doc.kind, doc.updated_at, nome, caixa],
  );

  async function prepararOrcamento(itens) {
    const { id: orcamento } = await umaLinha(
      `select public.create_quote_with_delivery($1,$2,$3,current_date+7,$4::jsonb,
        0,0,0,'',gen_random_uuid(),$5,'','') as id`,
      [...escopo, origem.customer_id, JSON.stringify(itens), origem.seller_id],
    );
    const rascunho = await detalhe(orcamento, 'quote');
    assert.match(rascunho.updated_at, /[.]\d{6}Z$/);
    assert.equal(rascunho.customer.name, 'Cliente teste');
    assert.equal(rascunho.lines.length, itens.length);
    await acao(rascunho, 'approved');
    await assert.rejects(acao(rascunho, 'cancelled'), /commercial document changed/);
    return detalhe(orcamento, 'quote');
  }

  async function prepararPedido(itens) {
    const doc = await prepararOrcamento(itens);
    const { id: pedido } = await acao(doc, 'order');
    return { orcamento:doc.id, pedido, doc };
  }

  // Duas telas são simuladas por chamadas sucessivas às mesmas funções usadas pelo aplicativo.
  const primeiro = await prepararPedido([item(produto, 1)]);
  const pendente = await detalhe(primeiro.pedido, 'order');
  const { versao } = await umaLinha(
    "select public.commercial_edit_snapshot($1,$2,$3,'order')->>'updated_at' as versao",
    [...escopo, primeiro.pedido],
  );
  const { id: clienteB } = await umaLinha(
    "select public.create_customer($1,$2,'Outro cliente',0,gen_random_uuid()) as id", escopo,
  );
  await umaLinha(
    `select public.revise_pending_order($1,$2,$3,$4,$5,current_date+1,
      $6::jsonb,0,0,0,'',$7,'','')`,
    [...escopo, primeiro.pedido, versao, clienteB, JSON.stringify([item(produto, 4)]), origem.seller_id],
  );
  const antes = await umaLinha(
    `select o.total_cents as original, p.total_cents as revisado, p.status
       from commercial_documents o join commercial_documents p on p.source_quote_id=o.id
       where o.id=$1`, [primeiro.orcamento],
  );
  assert.equal(antes.status, 'pending');

  assert.equal(Number(antes.original), 980);
  assert.equal(Number(antes.revisado), 3920);
  await assert.rejects(acao(primeiro.doc, 'sell'), /commercial document changed/);
  await assert.rejects(acao(pendente, 'confirmed'), /commercial document changed/);
  const vendaAntiga = () => umaLinha(
    'select public.convert_quote_to_cash_sale_with_seller($1,$2) as id', [primeiro.orcamento, caixa],
  );
  await assert.rejects(vendaAntiga(), /quote already converted/);
  const revisado = await detalhe(primeiro.pedido, 'order');
  assert.equal(revisado.customer.name, 'Outro cliente');
  assert.equal(revisado.lines[0].quantity, 4);
  assert.equal(revisado.sale_id, null);
  assert.equal(revisado.status, 'pending');
  await assert.rejects(acao(revisado, 'confirmed', '00000000-0000-4000-8000-000000000000'), /denied|changed/);
  await acao(revisado, 'confirmed');
  await assert.rejects(vendaAntiga(), /quote already converted/);
  const confirmado = await detalhe(primeiro.pedido, 'order');
  const { id: venda } = await acao(confirmado, 'sell');
  assert.equal((await umaLinha('select customer_id from sales where id=$1',[venda])).customer_id, clienteB);
  await assert.rejects(acao(confirmado, 'sell'), /commercial document changed/);
  const direta = await prepararOrcamento([item(produto, 1)]);
  const resultado = await acao(direta, 'sell');
  assert.equal((await umaLinha('select public.convert_quote_to_cash_sale_with_seller($1,$2) as id',
    [direta.id, caixa])).id, resultado.id);
  const saldos = async () => umaLinha(`
    select (select count(*) from sales) as vendas,
      (select count(*) from sale_payments) as pagamentos,
      (select sum(quantity) from stock_balances) as saldo,
      (select count(*) from financial_entries) as financeiro`);
  // Os dois preços mudam em sentidos opostos e o total permanece idêntico.
  const { id: outro } = await umaLinha(
    'select public.create_product_with_opening($1,$2,$3::jsonb,100) as id',
    [...escopo, JSON.stringify({
      name: 'Produto controle 2', sku: 'R26-TEST-2', unit: 'UN',
      sale_price_cents: 1200, acquisition_cost_cents: 475,
    })],
  );
  const segundo = await prepararPedido([item(produto, 1), item(outro, 1)]);
  await umaLinha("select public.transition_order($1,'confirmed')", [segundo.pedido]);
  // A alteração simula a atualização do catálogo após a confirmação.
  await banco.exec('reset role');
  await consultar(
    'update products set sale_price_cents=case when id=$1 then 1180 else 1000 end where id in ($1,$2)',
    [produto, outro],
  );
  await banco.exec('set role authenticated');

  const saldosAnteriores = await saldos();
  const pedido = await detalhe(segundo.pedido, 'order');
  await assert.rejects(acao(pedido, 'sell'), /product prices changed/);
  assert.deepEqual(await saldos(), saldosAnteriores);
  assert.equal((await detalhe(segundo.pedido,'order')).status, 'confirmed');
  console.log('Versões, cliente, preços por linha, repetição e atomicidade das conversões conferidos.');
} finally {
  await banco.close();
}
