import {strict as assert} from 'node:assert';
import {testDatabase} from './synthetic-db.mjs';
import {prepareDemoProfile} from '../src/lib/demo-profile.ts';
import {randomUUID as uuid} from 'node:crypto';
const db=await testDatabase();
try{
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const one=async(sql,args)=>(await rows(sql,args))[0];
  const {co,br,prod}=await one("select company_id co,branch_id br,id prod from products where sku='R26-TEST' limit 1");
  const {session}=await one("select open_cash_session($1,$2,'Turno de teste',5000) as session",[co,br]);
  await one("select create_financial_account($1,$2,'Pix · demonstração','other')",[co,br]);
  await one("select create_financial_account($1,$2,'TEF débito · demonstração','bank')",[co,br]);
  const order=(method='pix')=>({p_company_id:co,p_branch_id:br,p_session_id:session,p_request_key:uuid(),p_mode:'complete',
    p_items:[{product_id:prod,unit:'UN',quantity:2,unit_price_cents:980,discount_cents:0}],p_payments:[{method,amount_cents:1960}],
    p_discount_cents:0,p_surcharge_cents:0,installments:method==='credit_card'?3:1});
  const charge=async(payload,action,id=null)=>(await one('select demo_tender($1,$2,$3) t',[payload,action,id])).t;
  await db.exec('set role authenticated');
  await assert.rejects(charge(order(),'begin'),/demonstration unavailable/);
  await assert.rejects(rows('select public.is_demo_ledger()'),/permission denied/);
  await db.exec('reset role');
  await prepareDemoProfile(db);
  await db.exec('set role authenticated');
  const stock=async()=>Number((await one('select sum(quantity) q from stock_balances where product_id=$1',[prod])).q);
  const initial=await stock();
  const direct=()=>rows("select save_sale($1,$2,$3,'complete',$4,$5,null,0,0,null,gen_random_uuid(),null)",
    [co,br,session,JSON.stringify(order().p_items),JSON.stringify(order().p_payments)]);
  await assert.rejects(direct(),/confirmation unavailable/);
  for(const outcome of ['declined','expired','cancelled']){
    const payload=order();
    const a=await charge(payload,'begin');
    assert.equal(a.status,'pending');
    assert.deepEqual(await charge(payload,'begin'),a);
    await assert.rejects(charge(payload,'post',a.id),/unapproved/);
    assert.equal((await charge(payload,outcome,a.id)).status,outcome);
    await assert.rejects(charge(payload,'post',a.id),/unapproved/);
    assert.equal(await stock(),initial);
  }
  for(const method of ['pix','debit_card','credit_card']){
    const payload=order(method);
    const {id}=await charge(payload,'begin');
    await assert.rejects(charge({...payload,p_discount_cents:1},'approved',id),/mismatch/);
    await charge(payload,'approved',id);
    await assert.rejects(direct(),/confirmation unavailable/);
    const sale=await charge(payload,'post',id);
    assert.equal(sale.status,'posted');
    assert.equal((await charge(payload,'post',id)).sale_id,sale.sale_id);
    assert.equal(await stock(),initial-2);
    const [{n}]=await rows(`select count(*)::int n from financial_transactions t join financial_entries e on e.id=t.entry_id
      join sale_payments p on p.id=e.sale_payment_id join financial_accounts a on a.id=t.account_id
      where p.tender_id=$1 and t.delta_cents=1960 and a.kind='bank' and a.pos_method=p.method`,[id]);
    assert.equal(n,1);
    const line=await one('select id from sale_lines where sale_id=$1',[sale.sale_id]);
    const refund=(method,qty=1,k=uuid())=>rows("select return_sale($1,$2,$3,$4,null,'Devolução de teste',$5)",[
      sale.sale_id,JSON.stringify([{sale_line_id:line.id,quantity:qty}]),method,980*qty,k]);
    await assert.rejects(refund(method==='pix'?'credit_card':'pix'),/exceeds/);
    const k=uuid();await refund(method,1,k);await refund(method,1,k);
    assert.equal(await stock(),initial-1);
    await refund(method);
    assert.equal(await stock(),initial);
    assert.equal(Number((await one("select sum(refund_cents) cents from sale_returns where tender_id=$1",[id])).cents),1960);
  }
  const mixed=order();
  mixed.p_payments=[{method:'cash',amount_cents:500},{method:'pix',amount_cents:1460}];
  const {id}=await charge(mixed,'begin');
  await charge(mixed,'approved',id);
  const sale=await charge(mixed,'post',id);
  assert.equal((await rows('select id from sale_payments where sale_id=$1',[sale.sale_id])).length,2);
  const mixedLine=(await one('select id from sale_lines where sale_id=$1',[sale.sale_id])).id;
  const reversalKey=uuid();
  const reverse=(q,cash=null,key=reversalKey)=>rows("select return_sale($1,$2,'pix',$3,$4,'Retorno misto',$5)",[
    sale.sale_id,JSON.stringify([{sale_line_id:mixedLine,quantity:q}]),q*980,cash,key]);
  await assert.rejects(reverse(2),/open cash session/);
  assert.equal(await stock(),initial-2);
  await reverse(1,null,uuid());await reverse(1,session);await reverse(1,session);
  const entry=await one('select id,electronic_cents,refund_cents from sale_returns where request_key=$1',[reversalKey]);
  assert.equal(Number(entry.refund_cents),980);assert.equal(Number(entry.electronic_cents),480);
  const movements=await rows(`select t.delta_cents cents,a.kind from financial_transactions t join financial_entries e on e.id=t.entry_id
    join financial_accounts a on a.id=t.account_id where e.sale_return_id=$1 order by a.kind`,[entry.id]);
  assert.deepEqual(movements.map(m=>[m.kind,Number(m.cents)]),[['bank',-480],['cash',-500]]);
  assert.equal(Number((await one("select delta_cents from cash_movements where request_key=$1 and kind='refund_cash'",[entry.id])).delta_cents),-500);
  assert.equal(await stock(),initial);
  const all={...mixed,p_request_key:uuid()};
  const next=await charge(all,'begin');await charge(all,'approved',next.id);
  const full=await charge(all,'post',next.id);
  const sold=await one('select id from sale_lines where sale_id=$1',[full.sale_id]);
  const fullKey=uuid();
  await rows("select return_sale($1,$2,'pix',1960,$3,'Estorno e caixa juntos',$4)",[
    full.sale_id,JSON.stringify([{sale_line_id:sold.id,quantity:2}]),session,fullKey]);
  assert.equal(Number((await one('select electronic_cents from sale_returns where request_key=$1',[fullKey])).electronic_cents),1460);
  assert.equal(await stock(),initial);
  console.log('Pix, cartões, misto, duplicata, recusa, cancelamento, expiração, crédito bancário, devoluções e bloqueio de produção OK.');
}finally{await db.close()}
