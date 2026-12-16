// One-shot synthetic test on a fresh copy of dist/candidates/r252/pgdata.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dataDir=path.resolve(process.argv[2]??path.join(root,'dist','candidates','r26','v3-finance-pgdata'));
const db=new PGlite(dataDir,{extensions:{pgcrypto,pg_trgm,unaccent}});
const one=async(sql,args=[])=>{const result=await db.query(sql,args);return result.rows[0];};
try{
  for(const name of ['202612100046_r26_nfe_conference.sql','202612100047_r26_v3_nfe_receipt_guard.sql',
    '202612100048_r26_v3_finance_overview.sql'])
    await db.exec(await readFile(path.join(root,'supabase','migrations',name),'utf8'));
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",['00000000-0000-4000-8000-000000000099']);
  const branches=(await db.query("select company_id,id from public.branches where name in ('Matriz','Filial 2') order by company_id,name")).rows;
  const companyId=branches[0].company_id;
  const own=branches.filter(row=>row.company_id===companyId);
  assert.equal(own.length,2);
  const from='2026-12-01',to='2026-12-31';
  for(const branch of own){
    const result=(await one('select public.finance_titanium_overview($1,$2,$3,$4) as data',[companyId,branch.id,from,to])).data;
    const transactions=await one('select coalesce(sum(delta_cents),0) as balance from public.financial_transactions where company_id=$1 and branch_id=$2',[companyId,branch.id]);
    assert.equal(Number(result.current_balance_cents),Number(transactions.balance),'saldo isolado da filial');
    assert.equal(Number(result.projected_balance_30d_cents),Number(result.current_balance_cents)+
      Number(result.due_receivables_30d_cents)-Number(result.due_payables_30d_cents));
    const sales=(await one('select public.sales_scope_summary($1,$2,$3,$4) as data',[companyId,branch.id,from,to])).data;
    assert.equal(Number(result.sales_cents),Number(sales.revenue_cents),'faturamento corresponde às vendas');
    if(result.gross_margin_cents===null)assert.equal(result.managerial_result_cents,null);
    else assert.equal(Number(result.managerial_result_cents),Number(result.gross_margin_cents)-Number(result.operating_expenses_cents));
  }
  await assert.rejects(db.query('select public.finance_titanium_overview($1,$2,$3,$4)',[companyId,own[0].id,to,from]),/invalid finance period/);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",['00000000-0000-4000-8000-000000000777']);
  await assert.rejects(db.query('select public.finance_titanium_overview($1,$2,$3,$4)',[companyId,own[0].id,from,to]),/overview denied/);
  console.log('Financeiro V3: vendas, saldo, projeção, resultado, períodos, permissão e isolamento de duas filiais conferidos.');
}finally{await db.close();}
