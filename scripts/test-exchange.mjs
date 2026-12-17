import {strict as assert} from 'node:assert';
import {testDatabase} from './synthetic-db.mjs';
import {randomUUID as uuid} from 'node:crypto';
const db=await testDatabase();
try{
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const one=async(sql,args)=>(await rows(sql,args))[0];
  const {co,br,prod}=await one("select company_id co,branch_id br,id prod from products limit 1");
  await rows("update products set wholesale_from=3,wholesale_price_cents=900 where id=$1",[prod]);
  await db.exec("set role authenticated");
  const {session}=await one("select open_cash_session($1,$2,'Caixa da loja',5000) as session",[co,br]);
  const cash=async()=>Number((await one('select sum(delta_cents) n from cash_movements where session_id=$1',[session])).n);
  const {customer}=await one("select create_customer($1,$2,'Cliente do teste',100000,gen_random_uuid()) as customer",[co,br]);
  const sell=async(payments,q=1,credit=false,basis=null)=> (await one(
    "select save_sale_with_seller($1,$2,$3,'complete',$4,$5,$6,null,0,0,current_date+7,$7,null,null) as id",
    [co,br,session,JSON.stringify([{product_id:prod,quantity:q,unit:'UN',unit_price_cents:basis?900:980,...(basis?{price_basis:basis}:{})}]),
      JSON.stringify(payments),credit?customer:null,uuid()])).id;
  const refund=async(sale,qty,method='on_account',k=uuid())=>{
    const {id}=await one("select id from sale_lines where sale_id=$1",[sale]);
    return (await one("select return_sale($1,$2,$3,$4,$5,'Troca por tamanho', $6) id",
      [sale,JSON.stringify([{sale_line_id:id,quantity:qty}]),method,980*qty,method==='voucher'?null:session,k])).id;
  };
  const account=async sale=>one("select e.id,e.amount_cents,e.paid_cents,e.status from financial_entries e join sale_payments p on p.id=e.sale_payment_id where p.sale_id=$1 and p.method='on_account'",[sale]);
  const before=await cash();
  const first=await sell([{method:'on_account',amount_cents:1960}],2,true);
  await assert.rejects(refund(first,1,'cash'),/offset/);
  const key=uuid();
  assert.equal(await refund(first,1,'on_account',key),await refund(first,1,'on_account',key));
  assert.equal(Number((await account(first)).amount_cents),980);
  await refund(first,1);
  assert.equal((await account(first)).status,'cancelled');
  assert.equal(await cash(),before);
  const mixed=await sell([{method:'on_account',amount_cents:1660},{method:'cash',amount_cents:300}],2,true);
  const {id:cashId}=await one("select id from financial_accounts where branch_id=$1 and kind='cash' limit 1",[br]);
  await rows('select settle_financial_entry($1,$2,550,0,0,gen_random_uuid())',[(await account(mixed)).id,cashId]);
  const ret=await refund(mixed,2);
  assert.equal(Number((await account(mixed)).amount_cents),550);
  assert.equal((await account(mixed)).status,'settled');
  assert.equal(Number((await one('select credit_offset_cents n from sale_returns where id=$1',[ret])).n),1110);
  assert.equal(await cash(),before-550);
  const paid=await sell([{method:'cash',amount_cents:1960}],2);
  const a=await cash();
  const retId=await refund(paid,2,'voucher');
  const {voucher_code}=await one('select voucher_code from sale_returns where id=$1',[retId]);
  const pay=[{method:'voucher',amount_cents:980,voucher_code}];
  await sell(pay);await sell(pay);await assert.rejects(sell(pay),/voucher exceeds/);
  assert.equal(await cash(),a);
  await assert.rejects(sell([{...pay[0],voucher_code:uuid()}]),/invalid exchange/);
  await assert.rejects(sell([{method:'cash',amount_cents:900}],1,false,'wholesale'),/price changed/);
  const bulk=await sell([{method:'cash',amount_cents:2700}],3,false,'wholesale');
  assert.equal(Number((await one('select total_cents from sales where id=$1',[bulk])).total_cents),2700);
  console.log('Abatimento, baixa parcial com saldo em dinheiro, vale fracionado, recusa de reuso e atacado OK.');
}finally{await db.close()}
