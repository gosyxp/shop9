import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './synthetic-db.mjs';
import { databaseApi } from '../src/lib/database-api.ts';
import { generateReportPdf } from '../src/lib/report-pdf.ts';
import { PDFDocument } from 'pdf-lib';

const db=await testDatabase();
const one=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
try{
  const {company_id,branch_id,location_id,product_id}=await one(
    'select company_id,branch_id,location_id,product_id from public.stock_balances limit 1');
  const scope=[company_id,branch_id];
  await db.query(`with added as (
    insert into public.products(company_id,branch_id,name,sku)
      select $1,$2,'Produto de teste '||n,'TEST-'||n from generate_series(1,500) n returning id
    ) insert into public.stock_balances(company_id,branch_id,location_id,product_id,quantity)
      select $1,$2,$3,id,2 from added`,[...scope,location_id]);
  await db.exec('set role authenticated');
  const client=databaseApi(work=>work((sql,params)=>db.query(sql,params)));
  for (const size of [0,5,501]) {
    const branch=size===501 ? branch_id : (await one(
      'select public.create_branch_with_location($1,$2) as id',[company_id,'Teste PDF '+size])).id;
    for(let i=0;i<size && size<501;i++) await db.query(
      'select public.create_product_with_opening($1,$2,$3::jsonb,10)',
      [company_id,branch,JSON.stringify({name:'Exemplo '+i,sku:'PDF-'+i,unit:'UN',sale_price_cents:100,acquisition_cost_cents:40})]);
    const args={p_company_id:company_id,p_branch_id:branch};
    const summary=await client.rpc('stock_dashboard',args).single();
    assert.ifError(summary.error);
    assert.equal(Number(summary.data.active_products),size);
    const lines=[];
    for(let offset=0;offset<Math.max(size,1);offset+=500) {
      const page=await client.rpc('stock_report_rows',{...args,p_limit:500,p_offset:offset});
      assert.ifError(page.error);
      assert.ok(Array.isArray(page.data));
      lines.push(...page.data);
    }
    assert.equal(new Set(lines.map(item=>item.sku)).size,size);
    assert.equal(lines.length,size);
    const pdf=await PDFDocument.load(await generateReportPdf({
      title:'Relatório de estoque',subtitle:'Teste de paginação',companyName:'Loja de teste',companyDetails:[],
      columns:[{label:'Produto',width:315},{label:'SKU',width:100},{label:'Saldo',width:100.28}],
      rows:lines.map(item=>[item.product_name,item.sku,String(item.on_hand)]),
      metrics:[{label:'Produtos ativos',value:String(size)}],note:'Teste local',
    }));
    assert.ok(pdf.getPageCount()>=(size===501?2:1));
    console.log('PDF de estoque:',size,'produtos,',pdf.getPageCount(),'página(s).');
  }
  const open=async()=>(await one("select public.open_inventory($1,$2,'Contagem de teste',true) as id",scope)).id;
  const cancel=async (id,reopen,reason='Estoque alterado')=>(await one(
    'select public.cancel_inventory($1,$2,$3,$4,$5) as id',[...scope,id,reason,reopen])).id;
  const progress=async id=>(await client.rpc('inventory_progress',{p_count_id:id})).data;
  const countAll=id=>db.query(`select public.count_inventory_line(count_id,id,expected_quantity,false)
    from public.inventory_count_lines where count_id=$1`,[id]);
  const approve=id=>one('select public.approve_inventory($1) as adjustments',[id]);

  const id=await open();
  assert.deepEqual(await progress(id),{total:501,counted:0});
  await assert.rejects(open(),/active inventory exists/);
  await assert.rejects(approve(id),/unfinished count/);
  const seen=new Set();
  let last;
  for(let offset=0;offset<501;offset+=100){
    const page=await client.from('inventory_count_lines')
      .select('id,product_id,location_id,expected_quantity,products(name,sku,barcode,unit),stock_locations(name)')
      .eq('company_id',company_id).eq('branch_id',branch_id).eq('count_id',id)
      .order('id').range(offset,offset+99);
    assert.ifError(page.error);
    assert.equal(page.data.length,offset===500?1:100);
    for(const line of page.data){
      assert.ok(line.products.name);
      assert.equal(line.stock_locations.name,'Principal');
      seen.add(line.id);
      last=line;
    }
  }
  assert.equal(seen.size,501);
  const save=()=>one('select public.count_inventory_line($1,$2,$3,false)',[id,last.id,last.expected_quantity]);
  await save();
  assert.deepEqual(await progress(id),{total:501,counted:1});
  await countAll(id);
  await db.query(`select public.record_stock_movement($1,$2,$3,$4,'adjustment_in',1,null,
    'Movimentação concorrente',null,$5)`,[...scope,location_id,product_id,randomUUID()]);
  await assert.rejects(approve(id),/stock changed/);
  await assert.rejects(cancel(id,true,' '),/invalid cancellation reason/);
  const fresh=await cancel(id,true);
  assert.notEqual(fresh,id);
  assert.deepEqual(await progress(id),{total:501,counted:501});
  assert.deepEqual(await progress(fresh),{total:501,counted:0});
  const previous=await one('select status,cancelled_by,cancellation_reason,closed_at from public.inventory_counts where id=$1',[id]);
  assert.equal(previous.status,'cancelled');
  assert.equal(previous.cancellation_reason,'Estoque alterado');
  assert.ok(previous.cancelled_by&&previous.closed_at);
  assert.deepEqual(await one('select reopened_from,blind from public.inventory_counts where id=$1',[fresh]),{reopened_from:id,blind:true});
  await assert.rejects(save(),/inventory permission denied/);
  await assert.rejects(cancel(id,true),/no longer open/);
  await assert.rejects(approve(id),/inventory permission denied/);
  await countAll(fresh);
  assert.equal((await approve(fresh)).adjustments,0);
  await assert.rejects(cancel(fresh,false),/no longer open/);
  const finalId=await open();
  assert.equal(await cancel(finalId,false),finalId);
  console.log('OK: 501 saldos em seis páginas, produtos e locais, reabertura com novo saldo, histórico, conclusão e bloqueio de ações obsoletas.');
}finally{await db.close();}
