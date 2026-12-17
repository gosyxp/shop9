import {strict as assert} from 'node:assert';
import {randomUUID as uuid} from 'node:crypto';
import {testDatabase} from './synthetic-db.mjs';
import {prepareDemoProfile} from '../src/lib/demo-profile.ts';
import {trainingXml} from '../src/lib/fiscal-training.ts';
import {SaxesParser} from 'saxes';

const db=await testDatabase();
try{
  const rows=async(sql,args=[])=> (await db.query(sql,args)).rows;
  const one=async(sql,args)=> (await rows(sql,args))[0];
  const {co,br,prod}=await one("select company_id co,branch_id br,id prod from products where sku='R26-TEST' limit 1");
  const {s}=await one("select open_cash_session($1,$2,'Treinamento fiscal',5000) s",[co,br]);
  const {sale}=await one("select save_sale($1,$2,$3,'complete',$4,$5,null,0,0,null,gen_random_uuid(),null) sale",
    [co,br,s,JSON.stringify([{product_id:prod,unit:'UN',quantity:1,unit_price_cents:980,discount_cents:0}]),
     JSON.stringify([{method:'cash',amount_cents:980}])]);
  const draft=async(model)=>(await one('select create_fiscal_draft_from_sale($1,$2,$3,$4) d',[co,br,sale,model])).d;
  const nfe=await draft('55'),nfce=await draft('65');
  const ledger=()=>one('select (select count(*) from stock_movements) stock,(select count(*) from financial_entries) finance,(select count(*) from sale_payments) payments');
  const prior=await ledger();
  const step=async(result,note,step,id=nfe,key=uuid())=>(await one('select simulate_fiscal_step($1,$2,$3,$4,$5,$6,$7) e',[co,br,id,result,note,step,key])).e;
  await db.exec('set role authenticated');
  await assert.rejects(step('approved','',0),/unavailable/);
  await db.exec('reset role');await prepareDemoProfile(db);await db.exec('set role authenticated');
  await assert.rejects(step('cancelled','Cancelamento de teste',0),/transition/);
  await assert.rejects(step('approved','',0,uuid()),/unavailable/);
  const key=uuid(),first=await step('rejected','',0,nfe,key);
  assert.equal(await step('rejected','',0,nfe,key),first);
  await assert.rejects(step('approved','',0,nfe,key),/mismatch/);
  await assert.rejects(step('approved','',0),/stale/);
  await assert.rejects(step('approved','',1),/transition/);
  await step('contingency','Corrigido o NCM',1);
  await assert.rejects(step('contingency','',2),/transition/);
  await assert.rejects(step('approved','',0,nfce),/another training/);
  await step('approved','Conexão restabelecida',2);
  await assert.rejects(step('approved','',3),/transition/);
  await assert.rejects(step('cancelled','curto',3),/invalid fiscal/);
  await step('cancelled','Treino & teste de <XML> "x"',3);
  await assert.rejects(step('approved','',4),/transition/);
  await step('approved','',0,nfce);
  await assert.rejects(rows('delete from fiscal_training_events'),/permission denied/);
  assert.equal((await rows("select 1 from fiscal_drafts where status='draft' and authority_status='not_submitted' and source_sale_id=$1",[sale])).length,2);
  const events=await rows("select * from fiscal_training_events where draft_id=$1 order by step",[nfe]);
  assert.equal(events.length,4);
  const doc=await one('select d.*,a.number,a.series from fiscal_drafts d join fiscal_number_assignments a on a.draft_id=d.id where d.id=$1',[nfe]);
  const text=trainingXml({draft:doc,events,series:doc.series,number:doc.number});
  new SaxesParser({xmlns:true}).write(text).close();
  assert.match(text,/SEM VALOR FISCAL/);assert.match(text,/&lt;XML&gt;/);assert.doesNotMatch(text,/<(?:NFe|protNFe|Signature)>/);
  await db.exec('reset role');
  assert.deepEqual(await ledger(),prior);
  console.log('NF-e e NFC-e simuladas, duplicidade, reenvio, cancelamento, simulação isolada e XML de treino conferidos.');
} finally {await db.close()}
