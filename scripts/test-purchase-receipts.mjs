import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { testDatabase } from './synthetic-db.mjs';

const db=await testDatabase({before:'202612100051'});
const one=async(sql,...args)=>(await db.query(sql,args)).rows[0];
const upgrade=async file=>{
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
  await db.exec('set role authenticated');
};
try {
  await db.exec('set role authenticated');
  const {company_id:company,branch_id:branch,id:product}=await one("select company_id,branch_id,id from public.products where unit='UN' order by company_id,id limit 1");
  const scope=[company,branch];
  const supplier=(await one("select public.create_supplier($1,$2,'Fornecedor inicial') as id",...scope)).id;
  const order=async cost=>{
    const {id}=await one("select public.create_purchase_request($1,$2,$3,1,'manual',gen_random_uuid()) as id",...scope,product);
    const quote=await one('select public.quote_purchase($1,$2,$3) as id',id,supplier,cost);
    await one("select public.advance_purchase($1,'approve',$2)",id,quote.id);
    await one("select public.advance_purchase($1,'order')",id);
    return id;
  };
  const receive=async(id,qty,key=randomUUID())=>(await one('select public.receive_purchase($1,$2,$3) as id',id,qty,key)).id;
  // Inspect the private cost journal as the fixture owner, never while running a receipt.
  const amounts=async id=>{
    await db.exec('reset role');
    try {
      return (await db.query(`select r.amount_cents::int as amount,e.amount_cents::int as payable,m.total_cost_cents::int as cost
        from public.purchase_receipts r join public.financial_entries e on e.id=r.financial_entry_id
        join public.stock_movements m on m.id=r.movement_id where r.request_id=$1 order by r.amount_cents desc`,[id])).rows;
    } finally {await db.exec('set role authenticated');}
  };
  const legacy=await order(1001);
  await receive(legacy,0.5);
  await upgrade('202612100051_purchase_receipt_rounding.sql');
  await receive(legacy,0.5);
  assert.deepEqual(await amounts(legacy),[{amount:501,payable:501,cost:501},{amount:500,payable:500,cost:500}]);
  const fresh=await order(999);
  const key=randomUUID();
  assert.equal(await receive(fresh,0.25,key),await receive(fresh,0.25,key));
  await receive(fresh,0.25);
  await receive(fresh,0.50);
  assert.equal((await amounts(fresh)).reduce((sum,r)=>sum+r.amount,0),999);
  const tiny=await order(1);
  await assert.rejects(receive(tiny,0.5),/too small/);
  assert.deepEqual(await amounts(tiny),[]);
  await receive(tiny,1);

  const tax='11222333000181',cpf='52998224725',issuer='04252011000110',otherIssuer='19131243000197';
  const configure=id=>one("select public.save_fiscal_establishment($1,$2,'Empresa sintética',$3,null,null,null,null,null,null,null)",...scope,id);
  function invoice(digit,issuerId=issuer,dest=tax){
    const access_key=digit.repeat(44);
    const document={access_key,supplier_tax_id:issuerId,supplier_name:'Distribuidora de teste',recipient_tax_id:dest,
      invoice_total_cents:100,product_total_cents:100,invoice_details:{freight_cents:0,insurance_cents:0,
        discount_cents:0,other_cents:0,ipi_cents:0,st_cents:0,fcp_st_cents:0,import_tax_cents:0,returned_ipi_cents:0,installments:[]},
      items:[{number:1,supplier_code:'X1',name:'Teste',barcode:'',ncm:'',unit:'UN',quantity:'1',
        unit_cost_raw:'1.00',unit_cost_cents:100,total_cents:100,icms_cents:0,ipi_cents:0,pis_cents:0,cofins_cents:0}]};
    const tag=dest.length===14?'CNPJ':'CPF';
    const xml=`<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${access_key}"><emit><CNPJ>${issuerId}</CNPJ></emit><dest><${tag}>${dest}</${tag}></dest></infNFe></NFe></nfeProc>`;
    return {document,xml};
  }
  const stage=async({document,xml},target=branch)=>(await one('select public.stage_nfe_import_v3($1,$2,$3::jsonb,$4,$5) as id',
    company,target,JSON.stringify(document),xml,createHash('sha256').update(xml).digest('hex'))).id;
  const confirm=async id=>{
    const line=await one('select id from public.nfe_import_lines where import_id=$1',id);
    return (await one('select public.confirm_nfe_import($1,$2::jsonb,true) as id',id,JSON.stringify([{line_id:line.id,product_id:product}]))).id;
  };
  const old=invoice('1');
  delete old.document.recipient_tax_id;
  const oldId=await stage(old);
  const second=(await one('select id from public.branches where company_id=$1 and id<>$2 limit 1',...scope)).id;
  const misplaced=await stage(invoice('5'),second);
  await upgrade('202612100052_nfe_identity.sql');
  await assert.rejects(confirm(oldId),/recipient missing/);
  await assert.rejects(stage(invoice('1')),/branch tax ID missing/);
  await configure(tax);
  assert.equal(await stage(invoice('5')),misplaced);
  const corrected=await one('select branch_id,suggested_product_id from public.nfe_import_lines where import_id=$1',misplaced);
  assert.deepEqual(corrected,{branch_id:branch,suggested_product_id:null});
  await assert.rejects(stage(invoice('2',issuer,cpf)),/differs from branch/);
  await assert.rejects(stage({...invoice('3'),xml:invoice('3',issuer,cpf).xml}),/identity mismatch/);
  await assert.rejects(stage({...invoice('4'),xml:invoice('4',otherIssuer).xml}),/identity mismatch/);
  assert.equal(await stage(invoice('1')),oldId);
  await configure(cpf);
  await assert.rejects(confirm(oldId),/differs from branch/);
  await configure(tax);
  assert.equal(await confirm(oldId),oldId);
  assert.equal(await confirm(oldId),oldId);
  await assert.rejects(stage(invoice('1')),/already imported/);
  await configure(cpf);
  const other=await stage(invoice('2',otherIssuer,cpf));
  await confirm(other);
  const rows=(await db.query(`select s.tax_id from public.nfe_supplier_product_links l join public.suppliers s on s.id=l.supplier_id
    where l.company_id=$1 and l.branch_id=$2 and supplier_code='X1' order by s.tax_id`,scope)).rows;
  assert.deepEqual(rows.map(r=>r.tax_id),[issuer,otherIssuer]);
  // A nota já estava preparada quando a migração foi aplicada.
  const repetida=invoice('7',otherIssuer,cpf);
  const doc=repetida.document;
  doc.items[0].supplier_code='LOTE2';
  doc.items.push({...doc.items[0],number:2,quantity:'2',total_cents:200});
  doc.invoice_total_cents=doc.product_total_cents=300;
  const lote=await stage(repetida);
  await upgrade('202612100061_nfe_repeated_products.sql');
  const itens=async()=>(await db.query('select id,resolved_product_id from nfe_import_lines where import_id=$1 order by number',[lote])).rows;
  const linhas=await itens();
  assert.equal(linhas.length,2);
  const mapeamento=linhas.map(item=>({line_id:item.id,product_id:null,sale_price_cents:200}));
  const registrar=map=>one('select public.confirm_nfe_import($1,$2::jsonb,true) as id',lote,JSON.stringify(map));
  await assert.rejects(registrar([mapeamento[0],{...mapeamento[1],sale_price_cents:300}]),/inconsistent repeated/);
  await assert.rejects(registrar([mapeamento[0],{...mapeamento[1],product_id:product}]),/inconsistent repeated/);
  assert.deepEqual(await itens(),linhas);
  assert.equal((await registrar(mapeamento)).id,lote);
  assert.equal((await registrar(mapeamento)).id,lote);
  const vinculados=await itens();
  assert.ok(vinculados[0].resolved_product_id);
  assert.equal(vinculados[0].resolved_product_id,vinculados[1].resolved_product_id);
  const resumo=await one(`select count(*)::int as entradas,sum(r.quantity)::int as quantidade,
      sum(e.amount_cents)::int as total from purchase_receipts r
    join financial_entries e on e.id=r.financial_entry_id where r.product_id=$1`,vinculados[0].resolved_product_id);
  assert.deepEqual(resumo,{entradas:2,quantidade:3,total:300});
  console.log('Compras e NF-e verificadas em memória. Parcelas, migração, destinatário CPF/CNPJ, fornecedores homônimos e repetição.');
}finally{await db.close();}
