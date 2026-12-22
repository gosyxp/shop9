import {strict as assert} from 'node:assert';
import {testDatabase} from './synthetic-db.mjs';
import {sampleInvoice,syntheticCnpj,readNfeKey} from '../src/lib/nfe-key.ts';
import {parseNfeXml} from '../src/lib/nfe-parser.ts';
import {nfeAllocation,nfeReceiptBlockReason} from '../src/lib/nfe-receipt-eligibility.ts';
const recipient=syntheticCnpj(9501), xml=sampleInvoice(recipient,1);
const parse=text=>parseNfeXml(Buffer.from(text));
const {document:doc}=await parse(xml);
assert.equal(nfeReceiptBlockReason(doc,doc.items),null);
assert.deepEqual(nfeAllocation(doc,doc.items),[2693,4308]);
assert.equal(readNfeKey('https://example.test/q?p='+doc.access_key+'|2|consulta').number,1);
assert.throws(()=>readNfeKey(doc.access_key.replace(/.$/,v=>String((+v+1)%10))),/Dígito/);
for(const bad of [
  xml.replace('<NFe ', '<!DOCTYPE NFe><NFe '),xml.replace('<nNF>1','<nNF>2'),
  xml.replace('35.01','-0.01'),xml.replace('nItem="2"','nItem="1"'),
  xml.replace('<ide>','<ide/><ide>'),xml.replace('2.50','2.70'),xml.replace('002</nDup>','001</nDup>'),
  xml.replace('<vProd>65','<vProd>64'),xml.slice(0,-5),'x'.repeat(1048577)
])await assert.rejects(parse(bad));
const many=xml.replace(/<det nItem="1">.*<\/det>\s*<det nItem="2">.*<\/det>/,Array.from({length:150},(_,i)=>xml.match(/<det nItem="1">.*<\/det>/)[0].replace('nItem="1"',`nItem="${i+1}"`)).join('')).replace('65.00','3750.00').replace('70.01','3755.01').replace('35.01','3720.01');
assert.equal((await parse(many)).document.items.length,150);
await assert.rejects(parse(many.replace('<total>',many.match(/<det nItem="1">.*?<\/det>/)[0]+'<total>')),/150/);
const db=await testDatabase();
try{
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const one=async(sql,args)=>(await rows(sql,args))[0];
  const {co,br,product}=await one('select company_id co,branch_id br,id product from products limit 1');
  await rows('update branches set tax_id=$1 where id=$2',[recipient,br]);
  await db.exec('set role authenticated');
  const stage=async text=>{
    const {xml,document,sha256}=await parse(text);
    return (await one('select stage_nfe_import_v3($1,$2,$3,$4,$5) as id',[co,br,document,xml,sha256])).id;
  };
  const link=async id=>(await rows('select id from nfe_import_lines where import_id=$1 order by number',[id])).map((l,i)=>({line_id:l.id,product_id:i?null:product,sale_price_cents:550}));
  const receive=(id,map,accept=true)=>one('select receive_nfe_allocated($1,$2,$3) id',[id,JSON.stringify(map),accept]);
  const stock=async()=>Number((await one('select sum(quantity) q from stock_balances where product_id=$1',[product])).q);
  const before=await stock();
  const id=await stage(xml);
  assert.equal(await stage(xml),id);
  const map=await link(id);
  map[0].lot='PAD-TREINO';map[0].expires='2099-01-05';
  await assert.rejects(receive(id,[map[0],{...map[1],lot:'SEM-DATA'}]),/invalid invoice lot/);
  assert.equal(await stock(),before);
  await assert.rejects(receive(id,map,false),/payable authorization/);
  await assert.rejects(receive(id,[map[0],map[0]]),/mapped twice/);
  await assert.rejects(receive(id,[map[0],{...map[1],sale_price_cents:1}]),/below cost/);
  assert.equal(await stock(),before);
  assert.equal((await receive(id,map)).id,id);
  assert.equal((await receive(id,map)).id,id);
  assert.equal(await stock(),before+10);
  const story=async()=> (await one('select product_story($1,$2,$3,1) s',[co,br,product])).s;
  assert.equal((await story()).lots.find(v=>v.lot==='PAD-TREINO').qty,10);
  await assert.rejects(stage(xml),/already imported/);
  const amounts=async id=>(await rows('select amount_cents a,due_at::text d from financial_entries where nfe_import_id=$1 order by installment_number',[id])).map(x=>[Number(x.a),x.d]);
  assert.deepEqual(await amounts(id),doc.invoice_details.installments.map(i=>[i.amount_cents,i.due_on]));
  assert.deepEqual((await rows('select allocated_cents a from nfe_import_lines where import_id=$1 order by number',[id])).map(x=>Number(x.a)),[2693,4308]);
  for(const [i,bad] of [[2, t=>t.replace('35.01','34.01')],[3,t=>t.replace('7.50','7.51')]]) {
    const failed=await stage(bad(sampleInvoice(recipient,i)));
    await assert.rejects(receive(failed,await link(failed)),/do not balance/);
    assert.deepEqual(await amounts(failed),[]);
  }
  const box=await stage(sampleInvoice(recipient,4).replace('<uCom>UN','<uCom>CX'));
  const links=await link(box);
  await assert.rejects(receive(box,links),/unit conversion/);
  const converted={...links[0],factor:12,confirm_unit:'UN',lot:'PAD-TREINO',expires:'2099-01-06'};
  await assert.rejects(receive(box,[converted,links[1]]),/lot date conflict/);
  assert.equal(await stock(),before+10);assert.deepEqual(await amounts(box),[]);
  await receive(box,[{...converted,lot:'PAD-CX'},links[1]]);
  assert.equal((await story()).lots.find(v=>v.lot==='PAD-CX').qty,120);
  assert.equal(await stock(),before+130);
  await assert.rejects(stage(sampleInvoice(syntheticCnpj(9510),5)),/recipient differs/);
  const large=await stage(many.replace(/nNF>1</g,'nNF>1<').replace(doc.access_key,(await parse(sampleInvoice(recipient,6))).document.access_key).replace('<nNF>1<','<nNF>6<'));
  const bulk=(await link(large)).map(o=>({...o,product_id:product}));
  await receive(large,bulk);
  assert.equal((await amounts(large)).length,2);
  assert.equal(await stock(),before+1630);
  console.log('NF-e: XML/QR, rejeições, 150 linhas, parcelas, rateio, conversão, estoque, atomicidade e reenvio aprovados.');
}finally{await db.close();}
