import assert from 'node:assert/strict';
import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

if(!process.argv[2])throw new Error('Informe a pasta isolada da demonstração.');
const db=new PGlite(path.resolve(process.argv[2]),{extensions:{pgcrypto,pg_trgm,unaccent}});
try{
  const rows=(await db.query(`select c.trade_name,
    count(distinct s.id) filter(where s.status='completed')::int as sales,
    count(distinct p.product_id)::int as photos,
    count(distinct d.id) filter(where d.kind='quote')::int as quotes,
    count(distinct d.id) filter(where d.kind='order')::int as orders
    from public.companies c join public.branches b on b.company_id=c.id and b.name='Matriz'
    left join public.sales s on s.company_id=c.id and s.branch_id=b.id
    left join public.product_photos p on p.company_id=c.id and p.branch_id=b.id
    left join public.commercial_documents d on d.company_id=c.id and d.branch_id=b.id
    group by c.trade_name order by c.trade_name`)).rows;
  assert.equal(rows.length,4,'quatro empresas sintéticas');
  for(const row of rows){
    assert.ok(row.sales>=1,`${row.trade_name}: venda sintética`);
    assert.ok(row.photos>=2,`${row.trade_name}: fotos locais`);
    assert.ok(row.quotes>=1,`${row.trade_name}: orçamento`);
    assert.ok(row.orders>=1,`${row.trade_name}: pedido`);
  }
  const migrations=Number((await db.query('select count(*)::int as total from auth.demo_migrations')).rows[0].total);
  const expected=(await readdir(path.resolve('supabase/migrations'))).filter(name=>name.endsWith('.sql')).length;
  assert.equal(migrations,expected,'todas as migrações da demonstração aplicadas');
  console.log(JSON.stringify({migrations,companies:rows}));
}finally{await db.close();}
