import assert from 'node:assert/strict';
import { exactProductCode } from '../src/lib/pos-search.ts';
import { testDatabase } from './synthetic-db.mjs';

const db=await testDatabase();
try {
  await db.exec('set role authenticated');
  const {company_id}= (await db.query('select company_id from products order by company_id limit 1')).rows[0];
  const scope=[company_id,(await db.query("select public.create_branch_with_location($1,'Busca no PDV') as id",[company_id])).rows[0].id];
  const search=async (term,offset=0) => (await db.query(
    'select * from public.search_products($1,$2,$3,30,$4)',[...scope,term,offset])).rows;
  await db.query(`insert into products(company_id,branch_id,name,sku)
    select $1,$2,'SA primeiro '||n,'XYZ-'||n from generate_series(1,40) n`,scope);
  await db.query(`insert into products(company_id,branch_id,name,sku,internal_code,barcode) values
    ($1,$2,'Peça vendida por código','SA','PR_10','7891234567895'),
    ($1,$2,'Produto similar','PRX10','TX%','7891234567890')`,scope);
  for(const term of ['SA','sa','Sa',' PR_10 ','pr_10','7891234567895']){
    const results=await search(term);
    assert.equal(results[0].sku,'SA',term);
    const enriched=results.map(item=>({...item,internal_code:item.sku==='SA'?'PR_10':null}));
    assert.equal(exactProductCode(enriched,term)?.sku,'SA');
  }
  // When two codes differ only in letter case, prefer the literal match.
  const mixed=[{sku:'sa',barcode:null},{sku:'SA',internal_code:'PR_10',barcode:'7891234567895'}];
  assert.equal(exactProductCode(mixed,'SA'),mixed[1]);
  assert.equal(exactProductCode(mixed,'pr_10'),mixed[1]);
  assert.equal(exactProductCode(mixed,'7891234567895'),mixed[1]);
  assert.equal(exactProductCode(mixed,'PR'),undefined);
  assert.equal(exactProductCode(mixed,''),undefined);
  assert.equal((await search('pr_10')).length,1);
  assert.equal((await search('%')).length,1);
  assert.equal((await search('peça'))[0].sku,'SA');
  const matches=[...await search('SA'),...await search('SA',30)];
  assert.equal(matches.length,41);
  assert.equal(new Set(matches.map(row=>row.id)).size,41);
  await assert.rejects(search('SA',-1),/invalid search page/);
  console.log('Busca prioriza códigos exatos com paginação, acentos e caracteres literais.');
} finally { await db.close(); }
