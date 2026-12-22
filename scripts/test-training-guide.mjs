
import {strict as assert} from 'node:assert';
import {randomUUID} from 'node:crypto';
import {testDatabase} from './synthetic-db.mjs';
import {prepareDemoProfile,prepareTrainingInbox} from '../src/lib/demo-profile.ts';
import {parseNfeXml} from '../src/lib/nfe-parser.ts';
import {sampleInvoice,invoiceExample,syntheticCnpj} from '../src/lib/nfe-key.ts';

for(const [segment,total] of [['bakery',7001],['grocery',6421],['furniture',172401],['electrical',11621]]){
 const xml=sampleInvoice(syntheticCnpj(9103),120,new Date(),segment);
 const {document:d}=await parseNfeXml(new TextEncoder().encode(xml));
 assert.equal(d.invoice_total_cents,total);
 assert.equal(d.product_total_cents,total-501);
 assert.deepEqual(d.items.map(i=>i.supplier_code),invoiceExample(segment).products.map(([sku])=>sku));
}
const db=await testDatabase();
try{
 const one=async(sql,data=[])=>(await db.query(sql,data)).rows[0];
 const {co}=await one("select id co from companies limit 1");
 await one("update companies set segment='bakery' where id=$1",[co]);
 await db.exec('set role authenticated');
 const {br}=await one("select create_branch_with_location($1,'Filial sem demonstração') br",[co]);
 const progress=async()=>(await one('select training_progress($1,$2) p',[co,br])).p;
 const setup=async()=>(await one('select prepare_training_register($1,$2) p',[co,br])).p;
 await assert.rejects(progress(),/training unavailable/);
 await assert.rejects(setup(),/training unavailable/);
 await db.exec('reset role');
 await prepareDemoProfile(db);await prepareTrainingInbox(db);await prepareTrainingInbox(db);
 await db.exec('set role authenticated');
 const start=await progress();assert.ok(!start.open&&start.empty);
 const first=await setup();assert.equal(first.products,6);
 const second=await setup();assert.equal(second.products,0);assert.equal(second.id,first.id);
 const ready=await progress();
 assert.ok(ready.open&&!ready.empty);
 assert.equal(ready.receipts,0);assert.equal(ready.purchases,0);
 assert.equal((await one('select count(*)::int n from products where branch_id=$1',[br])).n,6);
 assert.equal((await one("select count(*)::int n from fiscal_dfe_inbox where branch_id=$1",[br])).n,1);
 await one("select set_config('request.jwt.claim.sub',$1,false)",[randomUUID()]);
 await assert.rejects(progress(),/training unavailable/);
 await assert.rejects(setup(),/training unavailable/);
 console.log('Notas dos quatro segmentos e preparação idempotente da filial vazia aprovadas. Bloqueio em produção e fora do perfil conferido.');
}finally{await db.close()}
