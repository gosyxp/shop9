// One-shot test on a fresh copy of dist/candidates/r252/pgdata.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dataDir=path.resolve(process.argv[2]??path.join(root,'dist','candidates','r26','v3-nfe-pgdata'));
const db=new PGlite(dataDir,{extensions:{pgcrypto,pg_trgm,unaccent}});
const one=async(sql,args=[])=>{const result=await db.query(sql,args);return result.rows[0];};
try{
  for(const name of ['202612100046_r26_nfe_conference.sql','202612100047_r26_v3_nfe_receipt_guard.sql'])
    await db.exec(await readFile(path.join(root,'supabase','migrations',name),'utf8'));
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",['00000000-0000-4000-8000-000000000099']);
  const scope=await one('select company_id,branch_id from public.commercial_documents where id=$1',['9933ecac-f257-4f3c-b563-9a7b25209691']);
  const product=await one("select id from public.products where company_id=$1 and branch_id=$2 and active and kind='product' and unit='UN' limit 1",[scope.company_id,scope.branch_id]);
  assert.ok(product);
  const stock=async()=>Number((await one('select coalesce(sum(quantity),0) as quantity from public.stock_balances where company_id=$1 and branch_id=$2 and product_id=$3',[scope.company_id,scope.branch_id,product.id])).quantity);
  const payables=async()=>Number((await one("select coalesce(sum(amount_cents),0) as cents from public.financial_entries where company_id=$1 and branch_id=$2 and source_kind='purchase_receipt'",[scope.company_id,scope.branch_id])).cents);
  const baseline=[await stock(),await payables()];
  const emptyDetails={freight_cents:0,insurance_cents:0,discount_cents:0,other_cents:0,ipi_cents:0,
    st_cents:0,fcp_st_cents:0,import_tax_cents:0,returned_ipi_cents:0,installments:[]};
  const prepare=async(digit,details=emptyDetails,invoiceTotal=100,unit='UN')=>{
    const document={access_key:digit.repeat(44),supplier_name:'Fornecedor Sintetico R26 V3',supplier_tax_id:'12345678000199',
      invoice_number:`V3-${digit}`,issued_at:'2026-12-15T10:00:00-03:00',invoice_total_cents:invoiceTotal,product_total_cents:100,
      invoice_details:details,items:[{number:1,supplier_code:`V3-${digit}`,name:'Produto Sintetico V3',barcode:'',ncm:'19059090',
        unit,quantity:'1',unit_cost_raw:'1.00',unit_cost_cents:100,total_cents:100,icms_cents:0,ipi_cents:0,pis_cents:0,cofins_cents:0}]};
    const xml=`<NFe synthetic="V3" access_key="${document.access_key}">${'x'.repeat(120)}</NFe>`;
    const args=[scope.company_id,scope.branch_id,JSON.stringify(document),xml,createHash('sha256').update(xml).digest('hex')];
    const row=await one('select public.stage_nfe_import_v3($1,$2,$3::jsonb,$4,$5) as id',args);
    const line=await one('select id from public.nfe_import_lines where import_id=$1',[row.id]);
    return {id:row.id,lineId:line.id,args};
  };
  const mapping=entry=>JSON.stringify([{line_id:entry.lineId,product_id:product.id}]);
  const receive=entry=>db.query('select public.confirm_nfe_import($1,$2::jsonb,true)',[entry.id,mapping(entry)]);
  const simple=await prepare('3');
  assert.equal((await one('select public.stage_nfe_import_v3($1,$2,$3::jsonb,$4,$5) as id',simple.args)).id,simple.id);
  await receive(simple);
  assert.equal(await stock(),baseline[0]+1);
  assert.equal(await payables(),baseline[1]+100);
  await assert.rejects(db.query('select public.stage_nfe_import($1,$2,$3::jsonb,$4,$5)',simple.args),/permission denied/);
  const checks=[
    ['4',{...emptyDetails,freight_cents:10},110,/totals require allocation/],
    ['5',{...emptyDetails,freight_cents:10,discount_cents:10},100,/components require allocation/],
    ['6',{...emptyDetails,installments:[{number:'001',due_on:'2027-01-15',amount_cents:100}]},100,/components require allocation/],
  ];
  for(const [digit,details,total,error] of checks){
    const entry=await prepare(digit,details,total);
    await assert.rejects(receive(entry),error);
    assert.equal(await stock(),baseline[0]+1,'falha não altera estoque');
    assert.equal(await payables(),baseline[1]+100,'falha não altera contas');
  }
  const mismatched=await prepare('7',emptyDetails,100,'KG');
  await assert.rejects(receive(mismatched),/unit conversion required/);
  assert.equal(await stock(),baseline[0]+1);
  assert.equal(await payables(),baseline[1]+100);
  console.log('R26 V3 XML: parcela, ajuste líquido zero, total divergente e unidade incompatível bloqueados atomicamente; recebimento simples exato.');
}finally{await db.close();}
