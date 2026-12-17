import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { testDatabase } from './synthetic-db.mjs';

const db = await testDatabase({before:'202612100062',seed:false});
const one = async (sql,...args) => (await db.query(sql,args)).rows[0];
const identity = id => one("select set_config('request.jwt.claim.sub',$1,false)",id);
const manager = randomUUID(), cashier = randomUUID();
try {
  await db.query('insert into auth.users(id) values ($1),($2)',[manager,cashier]);
  await db.exec('set role authenticated');
  await identity(manager);
  const {company_id,branch_id} = (await one(`select public.create_company_with_branch(
    'Loja sintética','Teste de aprovação','00000000191','general','Matriz') as scope`)).scope;
  const scope = [company_id,branch_id];
  const product = async (sku,price) => (await one(
    'select public.create_product_with_opening($1,$2,$3::jsonb,20) as id',...scope,
    JSON.stringify({name:'Item '+sku,sku,unit:'UN',sale_price_cents:price,acquisition_cost_cents:100}))).id;
  const first = await product('AAA',980), second = await product('BBB',1050);
  await db.exec('reset role');
  await db.query("insert into public.company_memberships(company_id,user_id,role) values ($1,$2,'operator')",[company_id,cashier]);
  await db.query('insert into public.branch_memberships(company_id,branch_id,user_id) values ($1,$2,$3)',[...scope,cashier]);
  await db.exec('set role authenticated');
  await identity(cashier);
  const {id:session} = await one("select public.open_cash_session($1,$2,'Caixa',0) as id",...scope);
  const lines = [
    {product_id:first,quantity:1,discount_cents:300,unit:'UN',unit_price_cents:980},
    {product_id:second,quantity:1,discount_cents:0,unit:'UN',unit_price_cents:1050},
  ];
  const checkout = async (cart,resume=null,payment=1730,extra=0) => (await one(`
    select public.save_sale_with_seller($1,$2,$3,$4,$5::jsonb,$6::jsonb,null,null,0,$7,null,
      gen_random_uuid(),$8,null) as id`,...scope,session,resume?'complete':'suspend',JSON.stringify(cart),
    JSON.stringify(resume?[{method:'cash',amount_cents:payment}]:[]),extra,resume)).id;
  const approve = id => one('select public.approve_sale_discount($1) as id',id);
  async function park() {
    const id = await checkout(lines);
    await assert.rejects(approve(id),/discount approval denied/);
    await identity(manager);
    const approval = await approve(id);
    assert.deepEqual(await approve(id),approval);
    await identity(cashier);
    return id;
  }
  const prices = async (a,b) => {
    await identity(manager);
    await db.query(`update public.products set sale_price_cents=case id when $1::uuid then $3::bigint else $4::bigint end
      where id in ($1,$2)`,[first,second,a,b]);
    await identity(cashier);
  };
  const legacy = await park();
  const complete = await park();
  assert.equal(await checkout(lines,complete),complete);
  // The catalog has moved in both directions since the suspended sale. Total unchanged.
  await prices(880,1150);
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/202612100062_pos_discount_cart.sql',import.meta.url),'utf8'));
  assert.equal((await one('select approved_cart from public.sale_discount_approvals where sale_id=$1',complete)).approved_cart,null);
  await db.exec('set role authenticated');
  const changed = [{...lines[0],unit_price_cents:880},{...lines[1],unit_price_cents:1150}];
  await assert.rejects(checkout(changed,legacy),/approved discount cart changed/);
  await prices(980,1050);
  assert.equal(await checkout([...lines].reverse(),legacy),legacy);
  const current = await park();
  await assert.rejects(checkout(lines,current,1780,50),/approved discount cart changed/);
  await assert.rejects(checkout([{...lines[0],discount_cents:200},{...lines[1],discount_cents:100}],current),
    /approved discount cart changed/);
  await prices(880,1150);
  await assert.rejects(checkout(changed,current),/approved discount cart changed/);
  assert.deepEqual(await one(`select status,(select count(*)::int from sale_payments where sale_id=$1) payments
    from public.sales where id=$1`,current),{status:'suspended',payments:0});
  await prices(980,1050);
  assert.equal(await checkout([...lines].reverse(),current),current);
  assert.equal((await one('select count(*)::int n from public.sale_payments where sale_id=$1',current)).n,1);
  console.log('Aprovação de desconto validada antes e depois da atualização, inclusive com reajustes compensados.');
} finally {
  await db.close();
}
