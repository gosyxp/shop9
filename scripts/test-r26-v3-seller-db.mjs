// One-shot isolated test on a fresh copy of the R25.2 synthetic database.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const db=new PGlite(path.resolve(process.argv[2]??path.join(root,'dist/candidates/r26/v3-seller-pgdata')),
  {extensions:{pgcrypto,pg_trgm,unaccent}});
const one=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
const identity=async id=>{await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);};
try{
  for(const name of ['202612100046_r26_nfe_conference.sql','202612100047_r26_v3_nfe_receipt_guard.sql',
    '202612100048_r26_v3_finance_overview.sql','202612100049_r26_v3_seller_snapshot.sql'])
    await db.exec(await readFile(path.join(root,'supabase/migrations',name),'utf8'));
  const scope=await one("select company_id,id as branch_id from public.branches where name='Matriz' order by company_id limit 1");
  assert.ok(scope);
  const foreign=await one('select company_id,id from public.branches where company_id<>$1 limit 1',[scope.company_id]);
  assert.ok(foreign,'a base de ensaio precisa conter outra empresa');
  const users=['00000000-0000-4000-8000-000000009901','00000000-0000-4000-8000-000000009902'];
  for(const user of users){
    await db.query('insert into auth.users(id) values($1)',[user]);
    await db.query("insert into public.company_memberships(company_id,user_id,role) values($1,$2,'operator')",[scope.company_id,user]);
    await db.query('insert into public.branch_memberships(company_id,branch_id,user_id) values($1,$2,$3)',
      [scope.company_id,scope.branch_id,user]);
  }
  const sellers=[];
  for(let i=0;i<2;i++){
    sellers.push((await one('insert into public.salespeople(company_id,branch_id,code,name,operator_user_id,monthly_goal_cents,commission_percent) values($1,$2,$3,$4,$5,$6,5) returning id',
      [scope.company_id,scope.branch_id,`V3${i}`,`Vendedor V3 ${i}`,users[i],(i+1)*100000])).id);
  }
  const sale=await one("select id,total_cents from public.sales where company_id=$1 and branch_id=$2 and status='completed' limit 1",
    [scope.company_id,scope.branch_id]);
  if(sale)await db.query('update public.sales set seller_id=$1,seller_commission_percent=5,completed_at=now() where id=$2',
    [sellers[0],sale.id]);
  await identity(users[0]);
  const mine=(await one('select public.my_salesperson_snapshot($1,$2) as data',[scope.company_id,scope.branch_id])).data;
  assert.equal(mine.seller_id,sellers[0]);
  assert.equal(Number(mine.goal_cents),100000);
  assert.equal(Number(mine.sales_count),sale?1:0);
  if(sale)assert.equal(Number(mine.net_cents),Number(sale.total_cents));
  await identity(users[1]);
  const other=(await one('select public.my_salesperson_snapshot($1,$2) as data',[scope.company_id,scope.branch_id])).data;
  assert.equal(other.seller_id,sellers[1]);
  assert.equal(Number(other.net_cents),0,'venda de outro vendedor não aparece');
  assert.equal(Number(other.goal_cents),200000,'meta de outro vendedor não aparece');
  await assert.rejects(db.query('select public.my_salesperson_snapshot($1,$2)',
    [foreign.company_id,foreign.id]),/seller snapshot denied/);
  await identity('00000000-0000-4000-8000-000000000777');
  await assert.rejects(db.query('select public.my_salesperson_snapshot($1,$2)',
    [scope.company_id,scope.branch_id]),/seller snapshot denied/);
  console.log('Vendedor V3: vínculo, meta, venda própria, isolamento entre vendedores e empresas e acesso negado conferidos.');
}finally{await db.close();}
