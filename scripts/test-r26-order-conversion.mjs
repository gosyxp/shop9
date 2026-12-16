import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dataDir=path.join(root,'dist','candidates','r26','order-conversion-pgdata-v2');
const userId='00000000-0000-4000-8000-000000000099';
const orderId='9933ecac-f257-4f3c-b563-9a7b25209691';
const bakery='0fb330d1-1032-4d34-9bc0-575ecc6cb894';
const one=async(db,sql,args=[])=>{const result=await db.query(sql,args);return result.rows[0];};
const db=new PGlite(dataDir,{extensions:{pgcrypto,pg_trgm,unaccent}});
try{
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[userId]);
  const order=await one(db,"select company_id,branch_id,status,total_cents,seller_id from public.commercial_documents where id=$1 and kind='order'",[orderId]);
  assert.equal(order.status,'pending');
  assert.equal(Number(order.total_cents),2940);
  assert.ok(order.seller_id);
  const before=await db.query('select product_id,quantity from public.stock_balances where company_id=$1 and branch_id=$2',[order.company_id,order.branch_id]);
  const stockBefore=new Map(before.rows.map(row=>[row.product_id,Number(row.quantity)]));
  const lines=(await db.query('select product_id,quantity from public.commercial_document_lines where document_id=$1',[orderId])).rows;
  const bakeryBefore=await one(db,"select count(*)::int as n from public.sales where company_id=$1 and status='completed'",[bakery]);
  const salesBefore=await one(db,"select count(*)::int as n from public.sales where company_id=$1 and branch_id=$2 and status='completed'",[order.company_id,order.branch_id]);
  const session=await one(db,'select public.open_cash_session($1,$2,$3,$4) as id',[order.company_id,order.branch_id,'Caixa Sintético R26',0]);
  await db.query('select public.transition_order($1,$2)',[orderId,'confirmed']);
  const sale=await one(db,'select public.convert_order_to_cash_sale_with_seller($1,$2) as id',[orderId,session.id]);
  assert.ok(sale.id);
  const repeat=await one(db,'select public.convert_order_to_cash_sale_with_seller($1,$2) as id',[orderId,session.id]);
  assert.equal(repeat.id,sale.id,'repetição não pode criar outra venda');
  const saved=await one(db,'select status,total_cents,seller_id from public.sales where id=$1',[sale.id]);
  assert.equal(saved.status,'completed');
  assert.equal(Number(saved.total_cents),2940);
  assert.equal(saved.seller_id,order.seller_id);
  const converted=await one(db,'select status,sale_id from public.commercial_documents where id=$1',[orderId]);
  assert.equal(converted.status,'converted');
  assert.equal(converted.sale_id,sale.id);
  for(const line of lines){
    const balance=await one(db,'select quantity from public.stock_balances where company_id=$1 and branch_id=$2 and product_id=$3',[order.company_id,order.branch_id,line.product_id]);
    assert.equal(Number(balance.quantity),stockBefore.get(line.product_id)-Number(line.quantity));
  }
  const payment=await one(db,"select id,amount_cents,method from public.sale_payments where sale_id=$1",[sale.id]);
  assert.equal(Number(payment.amount_cents),2940);
  assert.equal(payment.method,'cash');
  const entry=await one(db,"select amount_cents,status from public.financial_entries where sale_payment_id=$1 and source_kind='sale_payment'",[payment.id]);
  assert.equal(Number(entry.amount_cents),2940);
  assert.equal(entry.status,'settled');
  const salesAfter=await one(db,"select count(*)::int as n from public.sales where company_id=$1 and branch_id=$2 and status='completed'",[order.company_id,order.branch_id]);
  assert.equal(salesAfter.n,salesBefore.n+1);
  const bakeryAfter=await one(db,"select count(*)::int as n from public.sales where company_id=$1 and status='completed'",[bakery]);
  assert.equal(bakeryAfter.n,bakeryBefore.n,'venda não pode aparecer na Padaria');
  console.log(`Pedido R25.2 convertido em venda sintética ${sale.id}; estoque, vendedor, caixa, financeiro, idempotência e isolamento conferidos.`);
}finally{await db.close();}
