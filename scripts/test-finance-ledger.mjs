import assert from 'node:assert/strict';
import { testDatabase } from './synthetic-db.mjs';
import { databaseApi } from '../src/lib/database-api.ts';

const db=await testDatabase();
const one=async(sql,...args)=>(await db.query(sql,args)).rows[0];
const api=databaseApi(work=>work((sql,params)=>db.query(sql,params)));
try {
  const {company_id:company,id:branch}=await one("select company_id,id from public.branches where name='Matriz' order by company_id limit 1");
  const scope=[company,branch];
  await db.query("update public.company_settings set timezone='America/Sao_Paulo' where company_id=$1",[company]);
  // A UTC month boundary, a backdated expense, and a recurrence due later.
  await db.query(`insert into public.financial_entries(company_id,branch_id,kind,description,amount_cents,category,created_at,occurred_on,source_kind,due_at) values
    ($1,$2,'expense','Último dia',100,'Teste','2008-06-01 01:00:00+00',null,'manual',null),
    ($1,$2,'expense','Data informada',200,'Teste','2008-07-02 02:00:00+00','2008-06-25','manual',null),
    ($1,$2,'expense','Aluguel',300,'Teste','2008-05-01 12:00:00+00',null,'recurring','2008-06-02'),
    ($1,$2,'expense','Aluguel julho',300,'Teste','2008-05-01 12:00:00+00',null,'recurring','2008-07-02')`,scope);
  await db.query(`insert into public.financial_entries(company_id,branch_id,kind,description,amount_cents,created_at)
    select $1,$2,'expense','Parcela '||n,100,'2009-08-05 12:00:00+00' from generate_series(1,151) as n`,scope);
  await db.exec('set role authenticated');
  const branches=(await db.query('select id from public.branches where company_id=$1 order by id',[company])).rows;
  const salesTotals=[];
  for(const item of branches){
    const ids=[company,item.id];
    const {day}=await one("select (completed_at at time zone 'America/Sao_Paulo')::date::text as day from public.sales where company_id=$1 and branch_id=$2 limit 1",...ids);
    const sales=await one('select public.sales_scope_summary($1,$2,$3,$3) as data',...ids,day);
    const ledger=await one('select public.finance_scope_summary($1,$2,$3,$3) as data',...ids,day);
    const actual=await one('select public.finance_titanium_overview($1,$2,$3,$3) as data',...ids,day);
    assert.equal(sales.data.revenue_cents,actual.data.sales_cents);
    assert.equal(Number(ledger.data.balance_cents)+Number(ledger.data.projection_cents),actual.data.projected_balance_30d_cents);
    assert.equal(sales.data.days[0].day,day);
    salesTotals.push(sales.data.revenue_cents);
  }
  assert.deepEqual(salesTotals.sort((a,b)=>a-b),[980,1960],'Dashboard respeita a filial e o período');
  const month=async date=>(await one("select public.finance_expense_month($1,$2,$3,'teste','open') as report",...scope,date)).report;
  const may=await month('2008-05-01');
  assert.equal(may.count,1);
  assert.equal(may.rows[0].expense_day,'2008-05-31');
  const june=await month('2008-06-01');
  assert.equal(june.count,2);
  assert.deepEqual(june.rows.map(r=>r.expense_day),['2008-06-25','2008-06-02']);
  const overview=(await one("select public.finance_titanium_overview($1,$2,'2008-06-01','2008-06-30') as data",...scope)).data;
  assert.equal(overview.operating_expenses_cents,500);
  assert.equal(overview.managerial_result_cents,-500);
  const page=offset=>api.from('financial_entries').select('id,description',{count:'exact'})
    .eq('company_id',company).eq('branch_id',branch).eq('status','open').eq('kind','expense')
    .ilike('description','%Parcela %').order('created_at',{ascending:false}).order('id',{ascending:false})
    .range(offset,offset+49);
  const ids=[];
  for(const offset of [0,50,100,150]){
    const result=await page(offset);
    assert.equal(result.error,null);
    assert.equal(result.count,151);
    ids.push(...result.data.map(r=>r.id));
  }
  assert.equal(new Set(ids).size,151,'Ordens com a mesma data aparecem uma única vez');
  const account=await one('select id from public.financial_accounts where company_id=$1 and branch_id=$2 limit 1',...scope);
  const settle=()=>one('select public.settle_financial_entry($1,$2,50,0,0,gen_random_uuid())',ids.at(-1),account.id);
  await settle();
  const partial=await one("select public.expense_insights($1,$2,'Parcela ','','','open',null,null,100) as data",...scope);
  assert.equal(partial.data.total_count,151,'A baixa parcial preserva a pendência');
  await settle();
  assert.equal((await page(0)).count,150);
  assert.equal((await one('select status from public.financial_entries where id=$1',ids.at(-1))).status,'settled');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",['00000000-0000-4000-8000-000000000777']);
  await assert.rejects(month('2008-06-01'),/permission denied/);
  console.log('Financeiro em memória. Fuso da empresa, recorrências, baixa parcial e integral na quarta página e permissões conferidos.');
}finally{await db.close();}
