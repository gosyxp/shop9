import assert from 'node:assert/strict';
import { testDatabase } from './synthetic-db.mjs';
import { databaseApi } from '../src/lib/database-api.ts';

const db = await testDatabase();
const api = databaseApi(work => work((sql, params) => db.query(sql, params)));
const one = async (sql, ...args) => (await db.query(sql, args)).rows[0];
function conferir(cenario, esperado, observado) {
  assert.deepEqual(observado, esperado, cenario);
}
// A conta bancária é criada antes da primeira venda da filial.
async function contaDinheiro(empresa) {
  const { id: filial } = await one(
    "select public.create_branch_with_location($1,'Filial de teste') as id", empresa);
  await one("select public.create_financial_account($1,$2,'Dinheiro','bank')", empresa, filial);
  await one("select public.create_financial_account($1,$2,'Dinheiro (PDV)','bank')", empresa, filial);
  const { id: caixa } = await one(
    "select public.open_cash_session($1,$2,'Caixa teste',0) as id", empresa, filial);
  const produto = { name: 'Produto de teste', sku: 'TEST01', unit: 'KG',
    sale_price_cents: 500, acquisition_cost_cents: 100 };
  const { id: produtoId } = await one(
    'select public.create_product_with_opening($1,$2,$3::jsonb,20) as id',
    empresa, filial, JSON.stringify(produto));
  const { id: venda } = await one(
    "select public.save_sale($1,$2,$3,'complete',$4::jsonb,$5::jsonb,null,0,0,null,gen_random_uuid(),null) as id",
    empresa, filial, caixa, JSON.stringify([{ product_id: produtoId, quantity: 1, discount_cents: 0 }]),
    JSON.stringify([{ method: 'cash', amount_cents: 500 }]));
  const pagamento = await one(
    'select method,amount_cents from public.sale_payments where sale_id=$1', venda);
  assert.equal(pagamento.method, 'cash');
  assert.equal(Number(pagamento.amount_cents), 500);
  const automatica = await one(`select a.id,a.kind,a.pos_default from financial_accounts a
    join financial_transactions t on a.id=t.account_id where t.branch_id=$1`,filial);
  assert.equal(automatica.kind,'cash');
  assert.equal(automatica.pos_default,true);
  await one(
    "select public.save_sale($1,$2,$3,'complete',$4::jsonb,$5::jsonb,null,0,0,null,gen_random_uuid(),null) as id",
    empresa, filial, caixa, JSON.stringify([{product_id:produtoId,quantity:1,discount_cents:0}]),
    JSON.stringify([{method:'cash',amount_cents:500}]));
  const entradas=await one(`select count(*)::int as n, sum(delta_cents)::int as total
    from financial_transactions where account_id=$1`,automatica.id);
  assert.deepEqual(entradas,{n:2,total:1000});
  const pendencias = await one(
    'select count(*)::int as quantidade, coalesce(sum(delta_cents),0)::int as centavos ' +
    'from public.unreconciled_bank_transactions($1,$2,50)', empresa, filial);
  conferir('Venda em espécie de R$ 5,00 com uma conta bancária chamada Dinheiro. ' +
    'Pendências na conciliação bancária', { quantidade: 0, centavos: 0 }, pendencias);
}

async function devolucao(empresa, filial) {
  const { id: caixa } = await one(
    "select public.open_cash_session($1,$2,'Caixa de devolução',2000) as id", empresa, filial);
  const { venda, linha } = await one(
    'select s.id as venda, l.id as linha from public.sales s join public.sale_lines l on s.id=l.sale_id ' +
    "where s.company_id=$1 and s.branch_id=$2 and s.status='completed' and s.total_cents=980 limit 1",
    empresa, filial);
  const { id } = await one(
    "select public.return_sale($1,$2::jsonb,'cash',980,$3,'Teste de devolução',gen_random_uuid()) as id",
    venda, JSON.stringify([{ sale_line_id: linha, quantity: 1 }]), caixa);
  const baixa = await one(
    'select e.status,e.paid_cents,t.delta_cents,a.kind from public.financial_entries e ' +
    'join public.financial_transactions t on e.id=t.entry_id ' +
    'join public.financial_accounts a on a.id=t.account_id where e.sale_return_id=$1', id);
  assert.equal(baixa.status, 'settled');
  assert.equal(Number(baixa.paid_cents), 980);
  assert.equal(Number(baixa.delta_cents), -980);
  assert.equal(baixa.kind, 'cash');
  const pesquisar = async filtro => (await one(
    "select public.expense_insights($1,$2,'Devolução','','',$3,null,null,100) as dados",
    empresa, filial, filtro)).dados;
  const todos = await pesquisar('all');
  assert.equal(todos.total_count, 1);
  conferir('Reembolso em espécie de R$ 9,80 já liquidado na pesquisa de despesas',
    { forma: 'cash', pendentes: 0, dinheiro: 1 },
    { forma: todos.rows[0].payment_kind, pendentes: (await pesquisar('open')).total_count,
      dinheiro: (await pesquisar('cash')).total_count });
}


async function periodo(empresa,filial,pedido) {
  const contagem=async dia=>{
    const {data,error}=await api.rpc('commercial_period_counts',{
      p_company_id:empresa,p_branch_id:filial,p_from:dia,p_to:dia,
    });
    assert.ifError(error);
    return data;
  };
  assert.deepEqual(await contagem('2026-12-17'),{orders:1,quotes:0,approved:0});
  assert.equal((await contagem('2026-12-18')).orders,0);
  await db.exec('reset role');
  await db.query(`update commercial_documents set created_at='2026-12-18T03:00:00Z' where id=$1`,[pedido]);
  await db.query(`insert into commercial_documents
    (company_id,branch_id,kind,status,customer_id,valid_until,total_cents,created_by,created_at)
    select company_id,branch_id,'quote',case when n<=543 then 'approved' else 'draft' end,customer_id,
      '2027-01-01',total_cents,created_by,'2026-12-17 03:00:00+00'
      from commercial_documents cross join generate_series(1,1002) n where id=$1`,[pedido]);
  await db.exec('set role authenticated');
  assert.deepEqual(await contagem('2026-12-17'),{orders:0,quotes:1002,approved:543});
  assert.equal((await contagem('2026-12-18')).orders,1);
  await db.exec('reset role');
  await db.query("update company_settings set timezone='America/Manaus' where company_id=$1",[empresa]);
  await db.exec('set role authenticated');
  assert.deepEqual(await contagem('2026-12-17'),{orders:1,quotes:0,approved:0});
  assert.equal((await contagem('2026-12-16')).quotes,1002);
  await assert.rejects(one("select public.commercial_period_counts($1,$2,'2026-12-18','2026-12-17')",empresa,filial),/invalid period/);
}
try {
  const { empresa, filial, pedido } = await one(
    "select company_id as empresa, branch_id as filial, id as pedido from public.commercial_documents where kind='order' limit 1");
  await one("update public.company_settings set timezone='America/Sao_Paulo' where company_id=$1", empresa);
  await one("update public.commercial_documents set created_at='2026-12-17 22:30:00-03' where id=$1", pedido);
  await db.exec('set role authenticated');
  await contaDinheiro(empresa);
  await devolucao(empresa, filial);
  await periodo(empresa,filial,pedido);
  console.log('Conta de caixa, devolução, fuso, limites diários e contagem acima de 1.000 documentos conferidos.');
} finally {
  await db.close();
}
