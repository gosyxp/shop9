// Local synthetic workload. No store, fiscal service or external database.
import {strict as assert} from 'node:assert';
import {testDatabase} from './synthetic-db.mjs';

const db=await testDatabase();
try{
  const one=async(sql,...args)=>(await db.query(sql,args)).rows[0];
  const {co,br}=await one('select company_id co,branch_id br from products limit 1');
  const seed=performance.now();
  for(let i=0;i<10;i++){
    const products=Array.from({length:500},(_,n)=>{
      const k=1+i*500+n;
      return {name:'Produto teste '+k,sku:'BNC-'+k,barcode:String(1000000000000+k),
        unit:'UN',price:2500,cost:1200,qty:k%10===0?5:0,minimum:k%10===0?6:0,maximum:50,
        aisle:'A',shelf:'03',slot:String(k),lot:k%10===0?'R-'+k:'',expires:k%10===0?'2099-01-31':null};
    });
    const batch=await one("select import_stock_catalog($1,$2,gen_random_uuid(),'catalogo.xlsx',$3) r",co,br,JSON.stringify(products));
    assert.equal(batch.r.count,500);
  }
  await db.exec('reset role');
  await db.query(`insert into financial_entries(company_id,branch_id,kind,description,amount_cents,due_at)
    select $1,$2,'income','Mensalidade '||i,i*10,current_date-61+i%120 from generate_series(1,2000) i`,[co,br]);
  await db.exec('analyze public.products; analyze public.financial_entries; analyze public.stock_movements; set role authenticated');
  console.log('5.000 cadastros, 500 lotes e 2.000 títulos em',Math.round(performance.now()-seed),'ms');
  for(const [name,sql,verify] of [
    ['leitor',"stock_scan($1,$2,'1000000004501',null)",r=>assert.equal(r[0].sku,'BNC-4501')],
    ['busca',"workspace_search($1,$2,'BNC-4501')",r=>assert.match(JSON.stringify(r),/BNC-4501/)],
    ['estoque',"stock_console($1,$2,'{}')",r=>assert.ok(r.count>=5000)],
    ['produto',`stock_console($1,$2,'{"q":"BNC-4501"}')`,r=>assert.equal(r.items[0].sku,'BNC-4501')],
    ['contas',`finance_console($1,$2,'{"tab":"late","q":"mensalidade"}')`,r=>assert.ok(r.count>900)],
    ['previsão','finance_position($1,$2,null,false)',r=>assert.ok(r.branches[0].receivable>=20010000)],
    ['tesouraria','finance_titanium_overview($1,$2,current_date,current_date)',r=>assert.ok(r.overdue_receivables_cents>0)],
  ]){
    const times=[];
    for(let n=0;n<4;n++){
      const start=performance.now();
      const result=await one('select public.'+sql+' r',co,br);
      times.push(Math.round(performance.now()-start));verify(result.r);
    }
    console.log(name+' (ms)',times.join(', '));
  }
}finally{await db.close()}
