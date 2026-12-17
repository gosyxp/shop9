
import {strict as assert} from 'node:assert';
import {randomUUID as uuid} from 'node:crypto';
import {testDatabase} from './synthetic-db.mjs';

const db=await testDatabase();
try{
 const one=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
 const {co,br}=await one("select company_id co,branch_id br from products limit 1");
 await db.exec('set role authenticated');
 const {id}=await one('select create_product_with_opening($1,$2,$3,20) id',[co,br,{name:'Sabão em barra',sku:'SAB-01',unit:'UN',sale_price_cents:1000,acquisition_cost_cents:400}]);
 const plan=async (days=3,product=id,query='')=>(await one("select stock_coverage($1,$2,$3,3,1,5,$4,1,$5) result",[co,br,days,query,product])).result;
 const item=async()=> (await plan()).items[0];
 const standard=async()=>one('select suggested_quantity from stock_replenishment($1,$2,100) where product_id=$3',[co,br,id]);
 const request=async (n,k=uuid())=>(await one('select request_stock_coverage($1,$2,$3,3,3,1,5,$4,$5) id',[co,br,id,n,k])).id;
 const legacy=async n=>one("select create_purchase_request($1,$2,$3,$4,'replenishment',gen_random_uuid())",[co,br,id,n]);
 assert.equal((await item()).suggested,0);assert.equal((await item()).days_left,null);
 await assert.rejects(plan(0),/invalid coverage/);assert.equal((await plan(3,uuid())).count,0);
 const {cash}=await one("select open_cash_session($1,$2,'Demanda',20000) cash",[co,br]);
 const {sale}=await one("select save_sale($1,$2,$3,'complete',$4,$5,null,0,0,null,gen_random_uuid(),null) sale",[co,br,cash,
   JSON.stringify([{product_id:id,quantity:12,unit:'UN',unit_price_cents:1000,discount_cents:0}]),JSON.stringify([{method:'cash',amount_cents:12000}])]);
 assert.equal((await item()).suggested,28);
 const line=await one("select id from sale_lines where sale_id=$1",[sale]);
 await one("select return_sale($1,$2,'cash',3000,$3,'Teste de reposição',gen_random_uuid())",[sale,JSON.stringify([{sale_line_id:line.id,quantity:3}]),cash]);
 let row=await item();assert.equal(row.sold,9);assert.equal(row.daily,3);assert.equal(row.on_hand,11);
 assert.equal(row.trigger_level,12);assert.equal(row.target,27);assert.equal(row.suggested,16);assert.equal(row.estimated_cents,6400);
 assert.equal((await plan(3,null,'sabao')).short,1);assert.equal((await plan(3,null,'inexistente')).count,0);
 await assert.rejects(request(28),/coverage changed/);
 const key=uuid(),first=await request(16,key);
 assert.equal(await request(16,key),first);
 await assert.rejects(request(15,key),/coverage key reused/);
 await assert.rejects(request(16),/coverage changed/);
 assert.equal((await item()).suggested,0);assert.equal((await item()).pending,16);
 await one("select advance_purchase($1,'cancel')",[first]);
 assert.equal((await item()).suggested,16);
 await db.exec('reset role');
 await one("update products set minimum_quantity=12,maximum_quantity=20 where id=$1",[id]);
 await db.exec('set role authenticated');
 row=await item();assert.ok(row.capped);assert.equal(row.suggested,9);assert.equal(Number((await standard()).suggested_quantity),9);
 await assert.rejects(legacy(10),/no longer required/);
 const purchase=await request(9);
 assert.equal(await standard(),undefined);
 await assert.rejects(legacy(9),/no longer required/);
 const {supplier}=await one("select create_supplier($1,$2,'Fornecedor teste cobertura') supplier",[co,br]);
 const {quote}=await one("select quote_purchase($1,$2,400) quote",[purchase,supplier]);
 await one("select advance_purchase($1,'approve',$2)",[purchase,quote]);
 await one("select advance_purchase($1,'order')",[purchase]);
 await one("select receive_purchase($1,4,gen_random_uuid())",[purchase]);
 row=await item();assert.equal(row.ordered,5);assert.equal(row.pending,5);assert.equal(row.on_hand,15);assert.equal(row.suggested,0);
 await one("select set_config('request.jwt.claim.sub',$1,false)",[uuid()]);
 await assert.rejects(plan(),/permission denied/);await assert.rejects(request(1),/permission denied/);
 console.log('Demanda líquida, busca, prazo, teto, recebimento parcial, duplicidade, concorrência lógica e permissões de reposição conferidos.');
}finally{await db.close()}
