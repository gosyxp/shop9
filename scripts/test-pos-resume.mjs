import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './synthetic-db.mjs';

const db = await testDatabase({ seed: false });
async function consultar(sql, ...parametros) {
  const { rows } = await db.query(sql, parametros);
  assert.equal(rows.length, 1, 'A consulta deveria retornar uma única linha.');
  return rows[0];
}

async function verificarErro(operacao, mensagem) {
  await assert.rejects(operacao, erro => {
    assert.equal(erro.message, mensagem);
    console.log('  O banco retornou “' + erro.message + '”.');
    return true;
  });
}

try {
  const operador = randomUUID();
  await db.query('insert into auth.users(id) values ($1)', [operador]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [operador]);
  const { escopo } = await consultar(`
    select public.create_company_with_branch(
      'Loja modelo', 'Loja de teste', '00000000191', 'general', 'Matriz'
    ) as escopo`);
  const filial = [escopo.company_id, escopo.branch_id];
  const { id: caixa } = await consultar(
    "select public.open_cash_session($1, $2, 'Caixa de teste', 0) as id", ...filial);
  const { id: cliente } = await consultar(
    "select public.create_customer($1, $2, 'Cliente original', 0, gen_random_uuid()) as id", ...filial);
  const { id: produto } = await consultar(
    'select public.create_product_with_opening($1, $2, $3::jsonb, 10) as id',
    ...filial, JSON.stringify({
      name: 'Produto de teste', sku: 'PDV-01', unit: 'UN',
      sale_price_cents: 980, acquisition_cost_cents: 400,
    }));
  const item = { product_id: produto, discount_cents: 0, quantity: 1 };

  // Mesma chamada de src/app/pos-actions.ts, com um item e pagamento em dinheiro.
  async function venda(modo, { cadastro = null, nome = null, retomar = null, valor = 980, itens = [item], chave = randomUUID() } = {}) {
    return consultar(`
      select public.save_sale_with_seller(
        $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, 0, 0, null, $10, $9, null
      ) as id`,
    ...filial, caixa, modo, JSON.stringify(itens),
    JSON.stringify([{ method: 'cash', amount_cents: valor }]), cadastro, nome, retomar, chave);
  }

  console.log('1. Retomar uma venda e trocar o cliente cadastrado por um nome avulso');
  const suspensa = await venda('suspend', { cadastro: cliente });
  await verificarErro(() => venda('complete',{retomar:suspensa.id,nome:'Outro comprador'}),
    'customer cannot change on suspended sale');
  await verificarErro(() => consultar(
    "select public.save_sale($1,$2,$3,'complete',$4::jsonb,$5::jsonb,'Outro',0,0,null,gen_random_uuid(),$6)",
    ...filial, caixa, JSON.stringify([item]), JSON.stringify([{method:'cash',amount_cents:980}]), suspensa.id),
    'customer cannot change on suspended sale');
  assert.equal((await consultar('select status from sales where id=$1',suspensa.id)).status,'suspended');
  assert.equal((await venda('complete',{retomar:suspensa.id,cadastro:cliente})).id, suspensa.id);
  const registro = await consultar(`
    select s.status, s.customer_name, s.customer_id as cliente_venda, e.customer_id as cliente_financeiro
    from public.sales s
    join public.sale_payments p on p.sale_id = s.id
    join public.financial_entries e on e.sale_payment_id = p.id
    where s.id = $1`, suspensa.id);
  assert.equal(registro.status, 'completed');
  assert.equal(registro.customer_name, 'Cliente original');
  assert.equal(registro.cliente_venda, cliente);
  assert.equal(registro.cliente_financeiro, cliente);
  // Cadastro no momento da retomada de uma venda inicialmente sem identificação.
  const avulsa = await venda('suspend', {nome:'Avulso'});
  const tentativa = {retomar:avulsa.id, cadastro:cliente, chave:randomUUID()};
  assert.equal((await venda('complete',tentativa)).id, avulsa.id);
  assert.equal((await venda('complete',tentativa)).id, avulsa.id);
  assert.equal((await consultar(`select e.customer_id from financial_entries e
    join sale_payments p on e.sale_payment_id=p.id where p.sale_id=$1`, avulsa.id)).customer_id,cliente);

  const editarCliente = ativo => consultar(`select public.update_customer($1,$2,$3,
    'Nome corrigido',null,null,'regular','{}'::jsonb,0,$4)`,...filial,cliente,ativo);
  await editarCliente(true);
  assert.equal((await venda('complete',tentativa)).id,avulsa.id);
  await editarCliente(false);
  assert.equal((await venda('complete',tentativa)).id,avulsa.id);
  await verificarErro(()=>venda('complete',{...tentativa,valor:1000}),
    'idempotency key reused with different operation');
  await verificarErro(()=>venda('complete',{cadastro:cliente}),'customer unavailable');
  assert.deepEqual(await consultar(`select s.customer_name,count(*)::int as pagamentos
    from sales s join sale_payments p on p.sale_id=s.id where s.id=$1 group by s.customer_name`,avulsa.id),
    {customer_name:'Cliente original',pagamentos:1});

  console.log('2. Retomar após reajustar o produto de R$ 9,80 para R$ 10,50');
  const anterior = await venda('suspend');
  const { atual } = await consultar(`
    update public.products set sale_price_cents = 1050, updated_at = now()
    where company_id = $1 and branch_id = $2 and id = $3
    returning sale_price_cents::int as atual`, ...filial, produto);
  // A venda suspensa guarda o preço anterior, comparado com o catálogo na retomada.
  const { exibido } = await consultar(`
    select unit_price_cents::int as exibido from public.sale_lines where sale_id = $1`, anterior.id);
  assert.equal(exibido, 980);
  assert.equal(atual, 1050);
  await verificarErro(() => venda('complete', { retomar: anterior.id, valor: exibido }),
    'product price changed');
  const { status } = await consultar('select status from public.sales where id = $1', anterior.id);
  assert.equal(status, 'suspended');
  const linha = {...item, unit:'UN', unit_price_cents:exibido};
  await verificarErro(() => venda('complete',{retomar:anterior.id,itens:[linha],valor:atual}), 'product price changed');
  await verificarErro(() => venda('complete',{itens:[{...linha,unit:'KG',unit_price_cents:atual}],valor:atual}), 'product unit changed');
  const atualizado = {...linha,unit_price_cents:atual};
  const confirmacao = {retomar:anterior.id,itens:[atualizado],valor:atual,chave:randomUUID()};
  const ajustada = await venda('complete',confirmacao);
  assert.equal(ajustada.id, anterior.id);
  assert.equal((await consultar('select total_cents::int as valor from sales where id=$1',anterior.id)).valor,atual);

  await verificarErro(() => venda('complete',{...confirmacao,itens:[linha]}),
    'idempotency key reused with different operation');
  await verificarErro(() => venda('complete',{...confirmacao,itens:[{...atualizado,unit:'KG'}]}),
    'idempotency key reused with different operation');

  console.log('3. Reenviar a mesma venda de contingência depois de inativar o vendedor');
  const vendedor = (id, ativo) => consultar(`
    select public.upsert_salesperson($1, $2, $3, 'V01', 'Vendedor teste', '', $4, 0, 0, 0) as id`,
    ...filial, id, ativo);
  const { id: vendedorId } = await vendedor(null, true);
  const chave = randomUUID();
  const itens = JSON.stringify([{ ...item, unit_price_cents: atual }]);
  const sincronizar = (valor=atual, vendedor=vendedorId, tentativa=chave) => consultar(`
    select public.sync_cash_draft($1, $2, $3, $4::jsonb, $5, $6, $7) as id`,
    ...filial, caixa, itens, vendedor, valor, tentativa);
  const confirmada = await sincronizar();
  assert.equal((await sincronizar()).id, confirmada.id);
  await vendedor(vendedorId, false);
  assert.equal((await sincronizar()).id,confirmada.id);
  await verificarErro(()=>sincronizar(atual+1), 'idempotency key reused with different operation');
  await verificarErro(()=>sincronizar(atual,null), 'idempotency key reused with different operation');
  await verificarErro(()=>sincronizar(atual,vendedorId,randomUUID()), 'seller unavailable');
  await db.query('update public.products set sale_price_cents=1200 where id=$1',[produto]);
  assert.equal((await sincronizar()).id,confirmada.id);
  assert.equal((await venda('complete',confirmacao)).id,ajustada.id);
  const unica = await consultar('select id, status from public.sales where request_key = $1', chave);
  assert.equal(unica.id, confirmada.id);
  assert.equal(unica.status, 'completed');
  assert.equal((await consultar('select count(*)::int as n from sale_payments where sale_id=$1',unica.id)).n,1);
  assert.equal((await consultar('select quantity::int as n from stock_balances where product_id=$1',produto)).n,6);
  console.log('Cliente, preço, reenvio após inativação e pagamento único conferidos.');
} finally {
  await db.close();
}
