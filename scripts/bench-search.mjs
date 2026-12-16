import { readFile, readdir } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

const db=new PGlite({extensions:{pgcrypto,pg_trgm,unaccent}});
const user='00000000-0000-4000-8000-000000000111';
const percentile=(sorted,p)=>Math.round(sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*p)-1)]*100)/100;
try{
  await db.exec(`create role authenticated; create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create schema storage; create table storage.buckets(id text primary key,name text not null,public boolean not null,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text not null,name text not null);
    alter table storage.objects enable row level security; grant usage on schema auth,storage,public to authenticated;
    grant execute on function auth.uid() to authenticated;`);
  const directory=new URL('../supabase/migrations/',import.meta.url);
  for(const filename of (await readdir(directory)).filter(name=>name.endsWith('.sql')).sort()){
    await db.exec(await readFile(new URL(filename,directory),'utf8'));
    if(filename==='202612100001_foundation.sql')await db.exec(`grant select,insert,update,delete on all tables in schema public to authenticated;
      grant usage,select on all sequences in schema public to authenticated;
      grant select,insert,update,delete on storage.objects to authenticated;`);
  }
  await db.query('insert into auth.users(id) values($1)',[user]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  const scope=(await db.query('select public.create_company_with_branch($1,$2,$3,$4,$5) as value',['Busca Sintética','Busca Sintética','52998224725','general','Matriz'])).rows[0].value;
  await db.exec('reset role');
  for(const size of [1000,10000,50000,100000]){
    const previous=size===1000?0:size===10000?1000:size===50000?10000:50000;
    await db.query(`insert into public.products(company_id,branch_id,name,sku)
      select $1,$2,case when n%1000=0 then 'Açúcar cristal '||n else 'Produto de teste '||n end,'SYN-'||n
      from generate_series($3::int+1,$4::int) n`,[scope.company_id,scope.branch_id,previous,size]);
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
    const timings=[];
    for(let i=0;i<15;i++){
      const term=i%3===0?'acucar':i%3===1?'produto':'SA';
      const start=performance.now();
      await db.query('select id from public.search_products($1,$2,$3,$4,$5)',[scope.company_id,scope.branch_id,term,30,0]);
      timings.push(performance.now()-start);
    }
    await db.exec('reset role');
    timings.sort((a,b)=>a-b);
    console.log(JSON.stringify({products:size,queries:timings.length,p50_ms:percentile(timings,.5),p95_ms:percentile(timings,.95),p99_ms:percentile(timings,.99)}));
  }
}finally{await db.close();}
