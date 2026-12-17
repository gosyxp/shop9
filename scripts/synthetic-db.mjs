import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { readdir, readFile } from 'node:fs/promises';

// Historical upgrade tests start before 046. Each run gets a new isolated database.
export async function testDatabase({before = '9999', seed = true} = {}) {
  const db = new PGlite({extensions:{pgcrypto,pg_trgm,unaccent}});
  const one=async(sql,...args)=>(await db.query(sql,args)).rows[0]?.id;
  const user='00000000-0000-4000-8000-000000000099';
  const company='00000000-0000-4000-8000-000000000720';
  const bakery='0fb330d1-1032-4d34-9bc0-575ecc6cb894';
  const order='9933ecac-f257-4f3c-b563-9a7b25209691';
  const cpf=prefix=>{
    const v=[...prefix].map(Number);
    for(let pos=9;pos<=10;pos++)v.push((v.reduce((t,n,i)=>t+n*(pos+1-i),0)*10)%11%10);
    return v.join('');
  };
  
  try {
    await db.exec(`create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create schema storage;
    create table storage.buckets (
      id text primary key, name text not null, public boolean not null,
      file_size_limit bigint, allowed_mime_types text[]
    );
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null);
    alter table storage.objects enable row level security;
    grant usage on schema auth, storage, public to authenticated;
    grant execute on function auth.uid() to authenticated;`);
    const dir = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter(f => f.endsWith('.sql') && f < before).sort()) {
      await db.exec(await readFile(new URL(file, dir), 'utf8'));
      if (file.startsWith('202612100001_')) await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated;
      grant usage, select on all sequences in schema public to authenticated;
      grant select, insert, update, delete on storage.objects to authenticated;`);
    }
    if (!seed) return db;
    await one("insert into auth.users(id) values($1),('00000000-0000-4000-8000-000000000777')",user);
    await one("select set_config('request.jwt.claim.sub',$1,false)",user);
    let main;
    for(const [index,id] of [company,bakery].entries()){
      const name=index?'Padaria sintética':'Mercado sintético';
      await one("insert into public.companies(id,tax_id,legal_name,trade_name,segment) values($1,$2,$3,$3,'general')",id,cpf('00000000'+(index+1)),name);
      await one("insert into public.company_memberships(company_id,user_id,role) values($1,$2,'owner')",id,user);
      await one("insert into public.company_settings(company_id) values($1)",id);
      await one("insert into public.subscriptions(company_id,trial_ends_at) values($1,now()+interval '14 days')",id);
      const branch=await one("select public.create_branch_with_location($1,'Matriz') as id",id);
      if(!index) main=branch;
      const other=await one("select public.create_branch_with_location($1,'Filial 2') as id",id);
      for(const [j,b] of [branch,other].entries()){
        const n=1+index*2+j;
        const prod=await one('select public.create_product_with_opening($1,$2,$3::jsonb,100) as id',id,b,JSON.stringify({name:'Produto controle',sku:'R26-TEST',unit:'UN',sale_price_cents:980,acquisition_cost_cents:475}));
        const session=await one("select public.open_cash_session($1,$2,'Caixa base',0) as id",id,b);
        await one("select public.save_sale($1,$2,$3,'complete',$4::jsonb,$5::jsonb,null,0,0,null,gen_random_uuid(),null) as id",id,b,session,JSON.stringify([{product_id:prod,quantity:n,discount_cents:0}]),JSON.stringify([{method:'cash',amount_cents:980*n}]));
        await one("select public.close_cash_session($1,$2)",session,980*n);
        await one("select public.create_financial_entry($1,$2,'expense','Despesa sintética',$3,current_date+2,null,null,1,gen_random_uuid()) as id",id,b,110*n);
        await one("select public.create_financial_entry($1,$2,'income','Receita sintética',$3,current_date+5,null,null,1,gen_random_uuid()) as id",id,b,250*n);
      }
    }
    const seller=await one("select public.upsert_salesperson($1,$2,null,'R26','Vendedor teste','',true,10000,5,0) as id",company,main);
    const customer=await one("select public.create_customer($1,$2,'Cliente teste',0,gen_random_uuid()) as id",company,main);
    const product=await one("select id from public.products where company_id=$1 and branch_id=$2",company,main);
    // Use the ID expected by the old scripts during fixture creation only.
    await db.exec("alter table public.commercial_documents alter column id set default '"+order+"'::uuid");
    await one("select public.create_direct_order($1,$2,$3,current_date+1,$4::jsonb,0,0,0,'',gen_random_uuid(),$5,'','') as id",company,main,customer,JSON.stringify([{product_id:product,quantity:3,discount_cents:0}]),seller);
    await db.exec("alter table public.commercial_documents alter column id set default gen_random_uuid()");
  
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
