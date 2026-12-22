import {strict as assert} from 'node:assert';
import {randomUUID as uuid} from 'node:crypto';
import {testDatabase} from './synthetic-db.mjs';
import {readScale,scaleCode} from '../src/lib/scale.ts';
import {ean13Bars} from '../src/lib/product-label-pdf.ts';
import {lineAmountCents} from '../src/lib/money.ts';

for (const g of [1,9,290,1000,23456,99999]){
  const code=scaleCode('00001',g);
  assert.equal(code.length,13);
  assert.equal(ean13Bars(code).length,95);
  assert.deepEqual(readScale(code),{plu:'00001',quantity:g/1000});
  assert.equal(readScale(code.slice(0,12)+(Number(code[12])+1)%10),null);
}
assert.equal(lineAmountCents(readScale(scaleCode('12345',290)).quantity,750),218);
assert.equal(scaleCode('12345',0),null);
assert.equal(scaleCode('1234',20),null);
assert.equal(scaleCode('12345',100000),null);

const db=await testDatabase();
try{
  const one=async(sql,params=[])=> (await db.query(sql,params)).rows[0];
  const {co,br,id}=await one("select company_id co,branch_id br,id from products where sku='R26-TEST' limit 1");
  await db.exec('set role authenticated');
  const call=(data,product=id)=>one('select configure_catalog_item($1,$2,$3,$4) n',[co,br,product,data]);
  const options=async(filter,source=id)=>(await one('select catalog_selection($1,$2,$3,$4) items',[co,br,filter,source])).items;
  const pricing={action:'pricing',minimum:3,cents:750,group:'Camisetas',plu:null};
  const count=async()=>Number((await one('select sum(quantity) q from stock_balances where product_id=$1',[id])).q);
  const before=await count();
  await assert.rejects(call({...pricing,minimum:0}),/invalid catalog/);
  await assert.rejects(call({...pricing,plu:'00001'}),/invalid catalog/);
  await assert.rejects(call({...pricing,cents:1000}),/invalid catalog/);
  await assert.rejects(call(pricing,uuid()),/unavailable/);
  await call(pricing);
  const cells=['Amarelo','Roxo'].flatMap((color,i)=>['P','M'].map((size,j)=>({color,size,sku:'CAM-'+i+j,barcode:'',opening:i+j+1})));
  const batch={action:'variants',cells,key:uuid()};
  const duplicate={...batch,cells:[...cells,{...cells[3],sku:'R26-TEST',size:'GG'}]};
  await assert.rejects(call(duplicate),/duplicate catalog/);
  assert.equal((await options('similar')).length,0);
  assert.equal((await call(batch)).n,4);assert.equal((await call(batch)).n,4);
  await assert.rejects(call({...batch,cells:cells.slice(0,1)}),/mismatch/);
  assert.equal(await count(),before);
  const matches=await options('similar');
  assert.equal(matches.length,4);
  const v=matches[0].id;
  assert.ok((await options('similar',v)).some(x=>x.id===id));
  assert.ok((await options('bulk')).some(x=>x.id===v));
  await assert.rejects(call(batch,v),/invalid variant/);
  const part=await one('select p.sku,p.wholesale_from,p.variant_color,p.wholesale_price_cents,b.quantity from products p join stock_balances b on b.product_id=p.id where p.id=$1',[v]);
  assert.equal(Number(part.wholesale_from),3);assert.equal(Number(part.wholesale_price_cents),750);
  assert.equal(Number(part.quantity),cells.find(c=>c.sku===part.sku).opening);
  const createKg=async(sku)=>(await one("select create_product_with_opening($1,$2,$3,20) id",[co,br,{name:'Pão artesanal',sku,unit:'KG',sale_price_cents:750,acquisition_cost_cents:350}])).id;
  const kg=await createKg('P001'),kg2=await createKg('P002');
  const weigh={...pricing,plu:'00123',minimum:1.5,group:'Padaria',cents:700};
  await call(weigh,kg);
  await assert.rejects(call(weigh,kg2),/unique/);
  await call({...weigh,plu:'00234'},kg2);
  assert.equal((await options('similar',kg))[0].id,kg2);
  const {session}=await one("select open_cash_session($1,$2,'Teste',0) session",[co,br]);
  await one("select save_sale($1,$2,$3,'complete',$4,$5,null,0,0,null,gen_random_uuid(),null)",[co,br,session,
    JSON.stringify([{product_id:kg,quantity:0.29,unit:'KG',unit_price_cents:750,discount_cents:0}]),
    JSON.stringify([{method:'cash',amount_cents:218}])]);
  assert.ok((await options('popular')).some(x=>x.id===kg));
  await one("select set_config('request.jwt.claim.sub',$1,false)",[uuid()]);
  await assert.rejects(call(pricing),/denied/);
  await assert.rejects(options('popular'),/denied/);
  console.log('Catálogo, grade, rollback integral, atacado, similares, EAN de peso, arredondamento e permissões conferidos.');
}catch(e){console.error(e.message,e.where,e.detail,e.stack?.slice(-400));process.exitCode=1}finally{await db.close()}
