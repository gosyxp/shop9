// One-shot synthetic test. Run only against a fresh copy of dist/candidates/r252/pgdata.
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
const dataDir=path.resolve(process.argv[2]??path.join(root,'dist','candidates','r26','nfe-conference-pgdata'));
const userId='00000000-0000-4000-8000-000000000099';
const orderId='9933ecac-f257-4f3c-b563-9a7b25209691';
const one=async(db,sql,args=[])=>{const result=await db.query(sql,args);return result.rows[0];};
const db=new PGlite(dataDir,{extensions:{pgcrypto,pg_trgm,unaccent}});
try{
  const migration=await readFile(path.join(root,'supabase','migrations','202612100046_r26_nfe_conference.sql'),'utf8');
  await db.exec(migration);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[userId]);
  const scope=await one(db,"select company_id,branch_id from public.commercial_documents where id=$1",[orderId]);
  assert.ok(scope,'base sintética R25.2 esperada');
  const product=await one(db,"select id from public.products where company_id=$1 and branch_id=$2 and active and kind='product' and unit='UN' limit 1",[scope.company_id,scope.branch_id]);
  assert.ok(product,'produto sintético esperado');
  const stock=()=>one(db,'select coalesce(sum(quantity),0)::numeric as quantity from public.stock_balances where company_id=$1 and branch_id=$2 and product_id=$3',[scope.company_id,scope.branch_id,product.id]);
  const payable=()=>one(db,"select coalesce(sum(amount_cents),0)::bigint as cents from public.financial_entries where company_id=$1 and branch_id=$2 and source_kind='purchase_receipt'",[scope.company_id,scope.branch_id]);
  const beforeStock=Number((await stock()).quantity),beforePayable=Number((await payable()).cents);
  const stage=async(digit,invoice)=>{
    const doc={access_key:digit.repeat(44),supplier_name:'Fornecedor Sintetico R26',supplier_tax_id:'12345678000199',
      invoice_number:`R26-${digit}`,issued_at:'2026-12-15T10:00:00-03:00',invoice_total_cents:invoice,product_total_cents:100,
      items:[{number:1,supplier_code:`SINT-${digit}`,name:'Produto Sintetico R26',barcode:'',ncm:'19059090',unit:'UN',quantity:'1.0000',unit_cost_raw:'1.00',unit_cost_cents:100,total_cents:100,icms_cents:18,ipi_cents:3,pis_cents:2,cofins_cents:9}]};
    const xml=`<NFe synthetic="R26" key="${doc.access_key}">${'x'.repeat(120)}</NFe>`;
    const sha=createHash('sha256').update(xml).digest('hex');
    const args=[scope.company_id,scope.branch_id,JSON.stringify(doc),xml,sha];
    const row=await one(db,'select public.stage_nfe_import($1,$2,$3::jsonb,$4,$5) as id',args);
    return {id:row.id,args};
  };
  const adjusted=await stage('7',110);
  const same=await one(db,'select public.stage_nfe_import($1,$2,$3::jsonb,$4,$5) as id',adjusted.args);
  assert.equal(same.id,adjusted.id,'preparação idempotente');
  const stored=await one(db,'select product_total_cents,invoice_total_cents from public.nfe_imports where id=$1',[adjusted.id]);
  assert.equal(Number(stored.product_total_cents),100);
  assert.equal(Number(stored.invoice_total_cents),110);
  const taxes=await one(db,'select icms_cents,ipi_cents,pis_cents,cofins_cents from public.nfe_import_lines where import_id=$1',[adjusted.id]);
  assert.deepEqual([Number(taxes.icms_cents),Number(taxes.ipi_cents),Number(taxes.pis_cents),Number(taxes.cofins_cents)],[18,3,2,9]);
  const adjustedLine=await one(db,'select id from public.nfe_import_lines where import_id=$1',[adjusted.id]);
  await assert.rejects(db.query('select public.confirm_nfe_import($1,$2::jsonb,true)',[adjusted.id,JSON.stringify([{line_id:adjustedLine.id,product_id:product.id}])]),/totals require allocation/);
  assert.equal(Number((await stock()).quantity),beforeStock,'falha não altera estoque');
  assert.equal(Number((await payable()).cents),beforePayable,'falha não altera contas');
  const ready=await stage('8',100);
  const readyLine=await one(db,'select id from public.nfe_import_lines where import_id=$1',[ready.id]);
  const mapping=JSON.stringify([{line_id:readyLine.id,product_id:product.id}]);
  await db.query('select public.confirm_nfe_import($1,$2::jsonb,true)',[ready.id,mapping]);
  assert.equal(Number((await stock()).quantity),beforeStock+1,'recebimento baixa apenas na filial testada');
  assert.equal(Number((await payable()).cents),beforePayable+100,'conta a pagar corresponde ao XML');
  const confirmed=await one(db,'select status from public.nfe_imports where id=$1',[ready.id]);
  assert.equal(confirmed.status,'imported');
  await assert.rejects(db.query('select public.stage_nfe_import($1,$2,$3::jsonb,$4,$5)',ready.args),/already imported/);
  console.log('R26 XML: migração, totais, tributos, idempotência, bloqueio atômico, estoque e conta a pagar conferidos na cópia sintética.');
}finally{await db.close();}
