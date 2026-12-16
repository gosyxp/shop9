import assert from 'node:assert/strict';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import sharp from 'sharp';

// A new, isolated directory is preserved for diagnosis. Existing recovery bases are untouched.
const folder=path.resolve('.local-demo',`persistence-check-${Date.now()}-${process.pid}`);
await mkdir(path.dirname(folder),{recursive:true});
const options={extensions:{pgcrypto,pg_trgm,unaccent}};
const user='00000000-0000-4000-8000-000000000089';
let db=new PGlite(folder,options);
const one=async(sql,params=[])=>(await db.query(sql,params)).rows[0];
const identity=async(work)=>{
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  try{return await work();}finally{await db.exec('reset role');}
};
try{
  await db.exec(`create role authenticated; create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create schema storage; create table storage.buckets(id text primary key,name text not null,public boolean not null,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text not null,name text not null);
    alter table storage.objects enable row level security;
    grant usage on schema auth,storage,public to authenticated; grant execute on function auth.uid() to authenticated;`);
  for(const file of (await readdir('supabase/migrations')).filter(name=>name.endsWith('.sql')).sort()){
    await db.exec(await readFile(path.join('supabase/migrations',file),'utf8'));
    if(file==='202612100001_foundation.sql')await db.exec(`grant select,insert,update,delete on all tables in schema public to authenticated;
      grant usage,select on all sequences in schema public to authenticated;
      grant select,insert,update,delete on storage.objects to authenticated;`);
  }
  await db.query('insert into auth.users(id) values($1)',[user]);
  const identifiers=await identity(async()=>{
    const company=(await one('select public.create_company_with_branch($1,$2,$3,$4,$5) as scope',
      ['Persistência Local','Persistência Local Ltda','52998224725','general','Matriz'])).scope;
    const product=(await one('select public.create_product_with_opening($1,$2,$3::jsonb,$4) as id',
      [company.company_id,company.branch_id,JSON.stringify({name:'Produto persistido',sku:'PERSIST-1',unit:'UN',sale_price_cents:500}),0])).id;
    const supplier=(await one('select public.create_supplier($1,$2,$3) as id',[company.company_id,company.branch_id,'Fornecedor Persistido'])).id;
    const request=(await one('select public.create_purchase_request($1,$2,$3,$4,$5,$6) as id',
      [company.company_id,company.branch_id,product,4,'manual',crypto.randomUUID()])).id;
    const quote=(await one('select public.quote_purchase($1,$2,$3) as id',[request,supplier,230])).id;
    await db.query('select public.advance_purchase($1,$2,$3)',[request,'approve',quote]);
    await db.query('select public.advance_purchase($1,$2)',[request,'order']);
    const receipt=(await one('select public.receive_purchase($1,$2,$3) as id',[request,2,crypto.randomUUID()])).id;
    const customer=(await one('select public.create_customer($1,$2,$3,$4,$5) as id',
      [company.company_id,company.branch_id,'Cliente da proposta',0,crypto.randomUUID()])).id;
    const commercialQuote=(await one('select public.create_quote_with_delivery($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13) as id',
      [company.company_id,company.branch_id,customer,'2099-01-01',
        JSON.stringify([{product_id:product,quantity:1,discount_cents:0}]),0,0,0,
        'Proposta persistida',crypto.randomUUID(),null,'Dinheiro na entrega','Retirada na loja'])).id;
    await db.query('select public.save_company_commercial_profile($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11)',
      [company.company_id,'Persistência Local','Persistência Local Ltda','52998224725',
        JSON.stringify({street:'Rua do Teste',number:'10',city:'São Paulo',state:'SP'}),
        '11999998888','11999998888','teste@example.com','Obrigado pela preferência',
        'Observação padrão',14]);
    const logo=await sharp({create:{width:4,height:4,channels:4,background:'#12a8e4'}}).png().toBuffer();
    const logoHash=(await one('select public.save_company_logo($1,$2) as hash',[company.company_id,logo.toString('base64')])).hash;
    return {...company,product,request,receipt,quote:commercialQuote,logoBase64:logo.toString('base64'),logoHash};
  });
  await db.close();
  db=new PGlite(folder,options);
  const persisted=await identity(async()=>({
    quantity:Number((await one('select quantity from public.stock_balances where product_id=$1',[identifiers.product])).quantity),
    request:(await one('select status,received_quantity from public.purchase_requests where id=$1',[identifiers.request])),
    receipt:(await one('select amount_cents,financial_entry_id from public.purchase_receipts where id=$1',[identifiers.receipt])),
    quote:(await one('select total_cents,payment_terms,delivery_terms,status from public.commercial_documents where id=$1',[identifiers.quote])),
    profile:(await one('select phone,quote_validity_days,default_quote_notes from public.company_commercial_profiles where company_id=$1',[identifiers.company_id])),
    logo:(await one('select data_base64,sha256 from public.company_logo_data($1)',[identifiers.company_id])),
  }));
  assert.equal(persisted.quantity,2);
  assert.equal(persisted.request.status,'partial');
  assert.equal(Number(persisted.request.received_quantity),2);
  assert.equal(Number(persisted.receipt.amount_cents),460);
  assert.equal((await one('select source_kind from public.financial_entries where id=$1',[persisted.receipt.financial_entry_id])).source_kind,'purchase_receipt');
  assert.equal(Number(persisted.quote.total_cents),500);
  assert.equal(persisted.quote.payment_terms,'Dinheiro na entrega');
  assert.equal(persisted.quote.delivery_terms,'Retirada na loja');
  assert.equal(persisted.quote.status,'draft');
  assert.equal(persisted.profile.quote_validity_days,14);
  assert.equal(persisted.profile.default_quote_notes,'Observação padrão');
  assert.equal(persisted.logo.data_base64,identifiers.logoBase64);
  assert.equal(persisted.logo.sha256,identifiers.logoHash);
  console.log('Persistência após fechamento e reabertura: estoque, compra, financeiro, orçamento, identidade e logotipo conferidos.');
  console.log(`Base sintética isolada preservada em ${folder}`);
}finally{await db.close();}
