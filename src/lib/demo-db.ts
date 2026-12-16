import 'server-only';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { acquireLocalDbLock } from '@/lib/local-db-lock.mjs';

const DEMO_USER='00000000-0000-4000-8000-000000000099';
type Result<T=unknown>={data:T;error:null|{message:string;code?:string};count?:number|null};
declare global {
  var __trControlDemoDb:Promise<PGlite>|undefined;
  var __trControlDemoQueue:Promise<void>|undefined;
}
const root=process.cwd();
const validIdentifier=(value:string)=>{if(!/^[a-z_][a-z0-9_]*$/.test(value))throw new Error('Identificador inválido.');return value;};
const makeCpf=(base:string)=>{const digits=[...base].map(Number);for(let n=9;n<=10;n++){const sum=digits.reduce((s,d,i)=>s+d*(n+1-i),0);digits.push((sum*10%11)%10);}return digits.join('');};

async function applyMigrations(db:PGlite,fresh:boolean){
  await db.exec('create table if not exists auth.demo_migrations(filename text primary key,applied_at timestamptz not null default now())');
  if(!fresh){
    const tracked=(await db.query('select count(*)::int as count from auth.demo_migrations')).rows[0] as {count:number};
    if(tracked.count===0){
      const legacy=(await db.query("select to_regclass('public.stock_movements') is not null as ready")).rows[0] as {ready:boolean};
      if(!legacy.ready)throw new Error('Base local antiga sem versão reconhecida; migração automática interrompida.');
      for(const filename of ['202612100001_foundation.sql','202612100002_hardening.sql','202612100003_products_inventory.sql'])
        await db.query('insert into auth.demo_migrations(filename) values($1)',[filename]);
    }
  }
  const directory=path.join(root,'supabase','migrations');
  for(const filename of (await readdir(directory)).filter(f=>f.endsWith('.sql')).sort()){
    const applied=(await db.query('select 1 from auth.demo_migrations where filename=$1',[filename])).rows.length>0;
    if(applied)continue;
    await db.exec('begin');
    try{
      await db.exec(await readFile(path.join(directory,filename),'utf8'));
      if(filename==='202612100001_foundation.sql')await db.exec(`grant select,insert,update,delete on all tables in schema public to authenticated;
        grant usage,select on all sequences in schema public to authenticated;
        grant select,insert,update,delete on storage.objects to authenticated;`);
      await db.query('insert into auth.demo_migrations(filename) values($1)',[filename]);
      await db.exec('commit');
    }catch(error){await db.exec('rollback');throw error;}
  }
}

async function seedBakeryDemo(db:PGlite){
  const scope=(await db.query(`select c.id as company_id,b.id as branch_id from public.companies c
    join public.branches b on b.company_id=c.id where c.segment='bakery' and b.name='Matriz' limit 1`)).rows[0] as {company_id:string;branch_id:string}|undefined;
  if(!scope)return;
  await db.query("update public.companies set trade_name='Padaria Pão da Casa' where id=$1 and trade_name='Padaria Alameda'",[scope.company_id]);
  const products=[
    ['Pão Francês','PAD-001','KG',1800,100],
    ['Pão Doce','PAD-002','UN',450,40],
    ['Bolo de Milho','PAD-003','UN',400,40],
    ['Café','PAD-004','UN',500,40],
    ['Leite Integral','PAD-005','UN',650,40],
    ['Refrigerante','PAD-006','UN',600,40],
  ] as const;
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[DEMO_USER]);
  try{
    for(const [name,sku,unit,sale_price_cents,opening] of products){
      const exists=(await db.query('select 1 from public.products where company_id=$1 and branch_id=$2 and sku=$3 limit 1',
        [scope.company_id,scope.branch_id,sku])).rows.length>0;
      if(!exists)await db.query('select public.create_product_with_opening($1,$2,$3::jsonb,$4)',[
        scope.company_id,scope.branch_id,JSON.stringify({name,sku,unit,sale_price_cents,acquisition_cost_cents:Math.floor(sale_price_cents/2)}),opening,
      ]);
    }
  }finally{await db.exec('reset role');}
}

async function seedQuoteDemoCustomers(db:PGlite){
  const scopes=(await db.query(`select c.id as company_id,b.id as branch_id from public.companies c
    join public.branches b on b.company_id=c.id
    where c.trade_name in ('Mercadinho Horizonte','Padaria Pão da Casa','Elétrica Central','Móveis Aurora')
      and b.name='Matriz'`)).rows as {company_id:string;branch_id:string}[];
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[DEMO_USER]);
  try{
    for(const scope of scopes){
      const exists=(await db.query('select 1 from public.customers where company_id=$1 and name=$2 limit 1',
        [scope.company_id,'Cliente Demonstração'])).rows.length>0;
      if(!exists)await db.query('select public.create_customer($1,$2,$3,$4,gen_random_uuid())',
        [scope.company_id,scope.branch_id,'Cliente Demonstração',0]);
    }
  }finally{await db.exec('reset role');}
}

async function seedDemoExpenses(db:PGlite){
  const scopes=(await db.query(`select c.id as company_id,b.id as branch_id from public.companies c
    join public.branches b on b.company_id=c.id where b.name='Matriz'
      and c.trade_name in ('Mercadinho Horizonte','Padaria Pão da Casa','Elétrica Central','Móveis Aurora')`)).rows as {company_id:string;branch_id:string}[];
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[DEMO_USER]);
  try{
    for(const scope of scopes){
      for(const [description,category,amount,mode] of [
        ['Gasolina · demonstração','Combustível',15000,'cash'],
        ['Conta de energia · demonstração','Energia',8900,'open'],
      ] as const){
        const exists=(await db.query('select 1 from public.financial_entries where company_id=$1 and branch_id=$2 and description=$3 limit 1',
          [scope.company_id,scope.branch_id,description])).rows.length>0;
        if(!exists)await db.query('select public.record_quick_expense($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[
          scope.company_id,scope.branch_id,description,category,amount,day,mode,null,'Equipe de demonstração',
          'Dado sintético para apresentação comercial',randomUUID(),mode==='open'?null:randomUUID(),
        ]);
      }
    }
  }finally{await db.exec('reset role');}
}

async function seedPortableDemo(db:PGlite){
  const scope=(await db.query(`select c.id as company_id,b.id as branch_id from public.companies c
    join public.branches b on b.company_id=c.id
    where c.trade_name='Padaria Pão da Casa' and b.name='Matriz' limit 1`)).rows[0] as
    {company_id:string;branch_id:string}|undefined;
  if(!scope)throw new Error('Empresa sintética da demonstração não encontrada.');
  await db.exec('begin');
  try{
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[DEMO_USER]);
    const productRows=(await db.query(`select id,sku from public.products where company_id=$1 and branch_id=$2
      and sku in ('PAD-001','PAD-002','PAD-003','PAD-004','PAD-005','PAD-006')`,
      [scope.company_id,scope.branch_id])).rows as {id:string;sku:string}[];
    const products=new Map(productRows.map(row=>[row.sku,row.id]));
    for(const [sku,file] of [
      ['PAD-001','pao-frances.webp'],['PAD-002','pao-doce.webp'],['PAD-003','bolo-de-milho.webp'],
      ['PAD-004','cafe.webp'],['PAD-005','leite-integral.webp'],['PAD-006','refrigerante.webp'],
    ] as const){
      const productId=products.get(sku);
      if(!productId)throw new Error(`Produto sintético ausente: ${sku}`);
      const exists=(await db.query('select 1 from public.product_photos where product_id=$1',[productId])).rows.length>0;
      if(!exists){
        const photo=(await readFile(path.join(root,'public','demo-products',file))).toString('base64');
        await db.query('select public.save_product_photo($1,$2,$3,$4,$5)',
          [scope.company_id,scope.branch_id,productId,photo,photo]);
      }
    }
    const supplierExists=(await db.query('select 1 from public.suppliers where company_id=$1 and name=$2 limit 1',
      [scope.company_id,'Fornecedor Demonstração R25'])).rows.length>0;
    if(!supplierExists)await db.query('select public.create_supplier($1,$2,$3)',
      [scope.company_id,scope.branch_id,'Fornecedor Demonstração R25']);
    const existingSeller=(await db.query('select id from public.salespeople where company_id=$1 and branch_id=$2 and code=$3 limit 1',
      [scope.company_id,scope.branch_id,'DEMO25'])).rows[0] as {id:string}|undefined;
    const sellerId=existingSeller?.id??((await db.query('select public.upsert_salesperson($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as id',
      [scope.company_id,scope.branch_id,null,'DEMO25','Vendedor Demonstração R25','vendedor.demo@trcontrol.test',true,10000,5,0])).rows[0] as {id:string}).id;
    const customer=(await db.query('select id from public.customers where company_id=$1 and name=$2 limit 1',
      [scope.company_id,'Cliente Demonstração'])).rows[0] as {id:string}|undefined;
    if(!customer)throw new Error('Cliente sintético da demonstração não encontrado.');
    const validUntil=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
    const photoQuoteNote='Orçamento com fotos · DADO SINTÉTICO R25';
    const quoteExists=(await db.query('select 1 from public.commercial_documents where company_id=$1 and branch_id=$2 and notes=$3 limit 1',
      [scope.company_id,scope.branch_id,photoQuoteNote])).rows.length>0;
    if(!quoteExists)await db.query('select public.create_quote_with_seller($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11)',
      [scope.company_id,scope.branch_id,customer.id,validUntil,
        JSON.stringify([{product_id:products.get('PAD-001'),quantity:2,discount_cents:0}]),
        0,0,0,photoQuoteNote,randomUUID(),sellerId]);
    const orderNote='Pedido comercial · DADO SINTÉTICO R25';
    const orderExists=(await db.query('select 1 from public.commercial_documents where company_id=$1 and branch_id=$2 and kind=$3 and notes=$4 limit 1',
      [scope.company_id,scope.branch_id,'order',orderNote])).rows.length>0;
    if(!orderExists){
      const quote=(await db.query('select public.create_quote_with_seller($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11) as id',
        [scope.company_id,scope.branch_id,customer.id,validUntil,
          JSON.stringify([{product_id:products.get('PAD-003'),quantity:2,discount_cents:0}]),
          0,0,0,orderNote,randomUUID(),sellerId])).rows[0] as {id:string};
      await db.query('select public.transition_quote($1,$2)',[quote.id,'approved']);
      await db.query('select public.convert_quote_to_order_with_seller($1,$2)',[quote.id,validUntil]);
    }
    const register='Caixa Demonstração R25';
    const existingSession=(await db.query('select id from public.cash_sessions where company_id=$1 and branch_id=$2 and register_name=$3 and status=$4 limit 1',
      [scope.company_id,scope.branch_id,register,'open'])).rows[0] as {id:string}|undefined;
    const sessionId=existingSession?.id??((await db.query('select public.open_cash_session($1,$2,$3,$4) as id',
      [scope.company_id,scope.branch_id,register,10000])).rows[0] as {id:string}).id;
    const saleExists=(await db.query('select 1 from public.sales where company_id=$1 and branch_id=$2 and cash_session_id=$3 and status=$4 limit 1',
      [scope.company_id,scope.branch_id,sessionId,'completed'])).rows.length>0;
    if(!saleExists)await db.query('select public.save_sale_with_seller($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14)',
      [scope.company_id,scope.branch_id,sessionId,'complete',
        JSON.stringify([{product_id:products.get('PAD-002'),quantity:2,discount_cents:0}]),
        JSON.stringify([{method:'cash',amount_cents:900}]),null,null,0,0,null,randomUUID(),null,sellerId]);
    await db.exec('reset role');
    await db.exec('commit');
  }catch(error){await db.exec('rollback');throw error;}
}

async function seedFinalCatalog(db:PGlite){
  const scopes=(await db.query(`select c.id as company_id,c.trade_name,b.id as branch_id from public.companies c
    join public.branches b on b.company_id=c.id where b.name='Matriz'
      and c.trade_name in ('Mercadinho Horizonte','Elétrica Central','Móveis Aurora')`)).rows as
    {company_id:string;trade_name:string;branch_id:string}[];
  const settings:Record<string,{sku:string;photos:[string,string][];supplier:string}>= {
    'Mercadinho Horizonte':{sku:'0-1',photos:[['0-1','acucar-cristal.webp'],['0-2','sal-refinado.webp'],
      ['0-3','sabao-em-po.webp'],['0-4','cafe-torrado.webp']],supplier:'Distribuidora Demonstração Mercadinho'},
    'Elétrica Central':{sku:'2-1',photos:[['2-1','lampada-led.webp'],['2-2','cabo-flexivel-azul.webp']],
      supplier:'Distribuidora Demonstração Elétrica'},
    'Móveis Aurora':{sku:'3-1',photos:[['3-1','sofa-dois-lugares.webp'],['3-2','cadeira-escritorio.webp']],
      supplier:'Fábrica Demonstração Móveis'},
  };
  for(const scope of scopes){
    const setting=settings[scope.trade_name];
    await db.exec('begin');
    try{
      await db.exec('set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[DEMO_USER]);
      const productRows=(await db.query('select id,sku,sale_price_cents from public.products where company_id=$1 and branch_id=$2',
        [scope.company_id,scope.branch_id])).rows as {id:string;sku:string;sale_price_cents:number}[];
      const products=new Map(productRows.map(row=>[row.sku,row]));
      for(const [sku,file] of setting.photos){
        const product=products.get(sku);
        if(!product)throw new Error(`Produto sintético ausente: ${sku}`);
        const exists=(await db.query('select 1 from public.product_photos where product_id=$1',[product.id])).rows.length>0;
        if(!exists){
          const photo=(await readFile(path.join(root,'public','demo-products',file))).toString('base64');
          await db.query('select public.save_product_photo($1,$2,$3,$4,$5)',
            [scope.company_id,scope.branch_id,product.id,photo,photo]);
        }
      }
      const supplierExists=(await db.query('select 1 from public.suppliers where company_id=$1 and name=$2 limit 1',
        [scope.company_id,setting.supplier])).rows.length>0;
      if(!supplierExists)await db.query('select public.create_supplier($1,$2,$3)',
        [scope.company_id,scope.branch_id,setting.supplier]);
      const existingSeller=(await db.query('select id from public.salespeople where company_id=$1 and branch_id=$2 and code=$3',
        [scope.company_id,scope.branch_id,'DEMO26'])).rows[0] as {id:string}|undefined;
      const sellerId=existingSeller?.id??((await db.query('select public.upsert_salesperson($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as id',
        [scope.company_id,scope.branch_id,null,'DEMO26','Vendedor Demonstração Titanium','vendedor.demo@trcontrol.test',true,250000,5,0])).rows[0] as {id:string}).id;
      const customer=(await db.query('select id from public.customers where company_id=$1 and name=$2 limit 1',
        [scope.company_id,'Cliente Demonstração'])).rows[0] as {id:string}|undefined;
      const first=products.get(setting.sku);
      if(!customer||!first)throw new Error('Cadastro sintético incompleto.');
      const validUntil=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
      const quoteNote='Orçamento com foto · DADO SINTÉTICO TITANIUM';
      const quoteExists=(await db.query('select 1 from public.commercial_documents where company_id=$1 and branch_id=$2 and notes=$3',
        [scope.company_id,scope.branch_id,quoteNote])).rows.length>0;
      if(!quoteExists)await db.query('select public.create_quote_with_seller($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11)',
        [scope.company_id,scope.branch_id,customer.id,validUntil,
          JSON.stringify([{product_id:first.id,quantity:1,discount_cents:0}]),
          0,0,0,quoteNote,randomUUID(),sellerId]);
      const orderNote='Pedido comercial · DADO SINTÉTICO TITANIUM';
      const orderExists=(await db.query("select 1 from public.commercial_documents where company_id=$1 and branch_id=$2 and kind='order' and notes=$3",
        [scope.company_id,scope.branch_id,orderNote])).rows.length>0;
      if(!orderExists){
        const quote=(await db.query('select public.create_quote_with_seller($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11) as id',
          [scope.company_id,scope.branch_id,customer.id,validUntil,
            JSON.stringify([{product_id:first.id,quantity:1,discount_cents:0}]),
            0,0,0,orderNote,randomUUID(),sellerId])).rows[0] as {id:string};
        await db.query('select public.transition_quote($1,$2)',[quote.id,'approved']);
        await db.query('select public.convert_quote_to_order_with_seller($1,$2)',[quote.id,validUntil]);
      }
      const register='Caixa Demonstração Titanium';
      const existingSession=(await db.query("select id from public.cash_sessions where company_id=$1 and branch_id=$2 and register_name=$3 and status='open'",
        [scope.company_id,scope.branch_id,register])).rows[0] as {id:string}|undefined;
      const sessionId=existingSession?.id??((await db.query('select public.open_cash_session($1,$2,$3,$4) as id',
        [scope.company_id,scope.branch_id,register,5000])).rows[0] as {id:string}).id;
      const saleExists=(await db.query("select 1 from public.sales where company_id=$1 and branch_id=$2 and cash_session_id=$3 and status='completed'",
        [scope.company_id,scope.branch_id,sessionId])).rows.length>0;
      if(!saleExists)await db.query('select public.save_sale_with_seller($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14)',
        [scope.company_id,scope.branch_id,sessionId,'complete',
          JSON.stringify([{product_id:first.id,quantity:1,discount_cents:0}]),
          JSON.stringify([{method:'cash',amount_cents:first.sale_price_cents}]),null,null,0,0,null,randomUUID(),null,sellerId]);
      await db.exec('reset role');
      await db.exec('commit');
    }catch(error){await db.exec('rollback');throw error;}
  }
}

async function initialize(){
  const folder=process.env.TR_CONTROL_DEMO_DATA_DIR
    ??(process.platform==='win32'&&process.env.USERPROFILE
      ?path.join(process.env.USERPROFILE,'AppData','Local','TR Control','demo-pgdata-safe')
      :path.join(root,'.local-demo','pgdata'));
  await mkdir(path.dirname(folder),{recursive:true});
  const releaseLock=await acquireLocalDbLock(folder);
  try{
  const db=new PGlite(folder,{extensions:{pgcrypto,pg_trgm,unaccent}});
  const exists=(await db.query("select to_regclass('public.companies') is not null as ready")).rows[0] as {ready:boolean};
  if(!exists.ready){
    await db.exec(`create role authenticated; create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create schema storage; create table storage.buckets(id text primary key,name text not null,public boolean not null,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text not null,name text not null);
      alter table storage.objects enable row level security;
      grant usage on schema auth,storage,public to authenticated; grant execute on function auth.uid() to authenticated;`);
    await applyMigrations(db,true);
    await db.query('insert into auth.users(id) values($1)',[DEMO_USER]);
    for(const [index,name,segment] of [
      [0,'Mercadinho Horizonte','grocery'],[1,'Padaria Pão da Casa','bakery'],
      [2,'Elétrica Central','electrical'],[3,'Móveis Aurora','furniture'],
    ] as const){
      await db.exec('set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[DEMO_USER]);
      const result=await db.query('select public.create_company_with_branch($1,$2,$3,$4,$5) as scope',[name,`${name} Demonstração`,makeCpf(`0000001${index}1`),segment,'Matriz']);
      const scope=(result.rows[0] as {scope:{company_id:string;branch_id:string}}).scope;
      const branch2=(await db.query('select public.create_branch_with_location($1,$2) as id',[scope.company_id,'Filial 2'])).rows[0] as {id:string};
      const catalog=segment==='bakery'?[]:segment==='grocery'?
        [['Açúcar cristal',490,220],['Sal refinado',690,310],['Sabão em pó',1490,720],['Café torrado',2290,1180],['Produto de referência',990,450]]:
        segment==='electrical'?
          [['Lâmpada LED 12 W',1290,620],['Cabo flexível azul 2,5 mm²',390,180],['Tomada 2P+T 10 A',890,410],['Disjuntor bipolar 20 A',3690,1900],['Fita isolante 20 m',790,340]]:
          [['Sofá de 2 lugares',189900,109900],['Cadeira de escritório',59900,31000],['Mesa de jantar 4 lugares',129900,70000],['Estante modular',49900,23000],['Mesa lateral',19900,9000]];
      for(const [n,[productName,price,cost]] of catalog.entries()){
        const sku=`${index}-${n+1}`;
        await db.query('select public.create_product_with_opening($1,$2,$3::jsonb,$4)',[
          scope.company_id,scope.branch_id,JSON.stringify({name:productName,sku,unit:'UN',sale_price_cents:price,acquisition_cost_cents:cost}),n===4?0:n+2,
        ]);
        await db.query('select public.create_product_with_opening($1,$2,$3::jsonb,$4)',[
          scope.company_id,branch2.id,JSON.stringify({name:productName,sku,unit:'UN',sale_price_cents:price,acquisition_cost_cents:cost}),n===4?0:n+1,
        ]);
      }
      await db.exec('reset role');
    }
  }else{
    await applyMigrations(db,false);
  }
  await seedBakeryDemo(db);
  await seedQuoteDemoCustomers(db);
  await seedDemoExpenses(db);
  if(process.env.TR_CONTROL_DEMO_PORTABLE==='1'){
    await seedPortableDemo(db);
    await seedFinalCatalog(db);
  }
  await db.exec('checkpoint');
  return db;
  }catch(error){releaseLock();throw error;}
}
function db(){
  globalThis.__trControlDemoDb??=initialize().catch(error=>{
    globalThis.__trControlDemoDb=undefined;
    throw error;
  });
  return globalThis.__trControlDemoDb;
}
function serialize<T>(work:(database:PGlite)=>Promise<T>):Promise<T>{
  const result=(globalThis.__trControlDemoQueue??Promise.resolve()).then(async()=>{
    const database=await db();
    try{return await work(database);}finally{await database.exec('checkpoint');}
  });
  globalThis.__trControlDemoQueue=result.then(()=>{},()=>{});
  return result;
}
async function withIdentity<T>(work:(database:PGlite)=>Promise<T>):Promise<T>{
  return serialize(async database=>{
    await database.exec('set role authenticated');
    await database.query("select set_config('request.jwt.claim.sub',$1,false)",[DEMO_USER]);
    try{return await work(database);}finally{await database.exec('reset role');}
  });
}
const failure=(cause:unknown):Result<null>=>({data:null,error:{message:cause instanceof Error?cause.message:'Falha local',code:(cause as {code?:string})?.code}});
type Filter={column:string;operator:'='|'<>'|'<'|'<='|'>'|'>=';value:unknown};
class DemoQuery{
  private fields='*';private head=false;private counted=false;private filters:Filter[]=[];private includes:{column:string;values:unknown[]}[]=[];
  private disjunction:{column:string;value:string}[]=[];private sort?:{column:string;ascending:boolean};private max?:number;private mode:'select'|'update'='select';private patch?:Record<string,unknown>;
  constructor(private table:string){validIdentifier(table);}
  select(fields:string,options?:{count?:string;head?:boolean}){this.fields=fields;this.head=Boolean(options?.head);this.counted=options?.count==='exact';return this;}
  update(value:Record<string,unknown>){this.mode='update';this.patch=value;return this;}
  eq(column:string,value:unknown){this.filters.push({column:validIdentifier(column),operator:'=',value});return this;}
  neq(column:string,value:unknown){this.filters.push({column:validIdentifier(column),operator:'<>',value});return this;}
  gte(column:string,value:unknown){this.filters.push({column:validIdentifier(column),operator:'>=',value});return this;}
  lt(column:string,value:unknown){this.filters.push({column:validIdentifier(column),operator:'<',value});return this;}
  in(column:string,values:unknown[]){this.includes.push({column:validIdentifier(column),values});return this;}
  or(value:string){this.disjunction=value.split(',').map(part=>{const match=/^([a-z_]+)\.eq\.(.+)$/.exec(part);if(!match)throw new Error('Filtro inválido.');return {column:validIdentifier(match[1]),value:match[2]};});return this;}
  order(column:string,options?:{ascending?:boolean}){this.sort={column:validIdentifier(column),ascending:options?.ascending!==false};return this;}
  limit(value:number){this.max=Math.max(0,Math.min(value,1000));return this;}
  single(){return this.execute(true,false);}
  maybeSingle(){return this.execute(true,true);}
  then<TResult1=Result<unknown>,TResult2=never>(resolve?:((value:Result<unknown>)=>TResult1|PromiseLike<TResult1>)|null,reject?:((reason:unknown)=>TResult2|PromiseLike<TResult2>)|null){return this.execute(false,false).then(resolve,reject);}
  private async execute(single:boolean,optional:boolean):Promise<Result<unknown>>{
    try{return await withIdentity(async database=>{
      const params:unknown[]=[];const clause:string[]=[];
      for(const filter of this.filters){params.push(filter.value);clause.push(`${filter.column} ${filter.operator} $${params.length}`);}
      for(const group of this.includes){if(!group.values.length){clause.push('false');continue;}const terms=group.values.map(value=>{params.push(value);return `$${params.length}`;});clause.push(`${group.column} in (${terms.join(',')})`);}
      if(this.disjunction.length){const terms=this.disjunction.map(item=>{params.push(item.value);return `${item.column}=$${params.length}`;});clause.push(`(${terms.join(' or ')})`);}
      const where=clause.length?` where ${clause.join(' and ')}`:'';
      if(this.mode==='update'){
        const changes=Object.entries(this.patch??{}).map(([column,value])=>{params.push(value);return `${validIdentifier(column)}=$${params.length}`;});
        await database.query(`update public.${this.table} set ${changes.join(',')} ${where}`,params);
        return {data:null,error:null};
      }
      const embed=[...this.fields.matchAll(/(?:(\w+):)?(\w+)\(([^)]*)\)/g)];
      const baseFields=this.fields.replace(/(?:\w+:)?\w+\([^)]*\),?/g,'').split(',').map(value=>value.trim()).filter(Boolean);
      const columns=baseFields.includes('*')?'*':baseFields.map(validIdentifier).join(',')||'id';
      const countResult=this.counted?await database.query(`select count(*)::int as total from public.${this.table}${where}`,params):null;
      const count=countResult?Number((countResult.rows[0] as {total:number}).total):null;
      if(this.head&&this.counted)return {data:null,error:null,count};
      const order=this.sort?` order by ${this.sort.column} ${this.sort.ascending?'asc':'desc'}`:'';
      const limit=this.max!==undefined?` limit ${this.max}`:'';
      const result=await database.query(`select ${columns} from public.${this.table}${where}${order}${limit}`,params);
      const data=result.rows as Record<string,unknown>[];
      for(const row of data)for(const relation of embed){
        const alias=relation[1]||relation[2],table=relation[2],fields=relation[3].split(',').map(validIdentifier);
        const fk=table==='companies'?'company_id':table==='stock_locations'?'location_id':table==='products'?'product_id':undefined;
        if(!fk)continue;
        const id=row[fk];if(!id){row[alias]=null;continue;}
        const related=await database.query(`select ${fields.join(',')} from public.${validIdentifier(table)} where id=$1 limit 1`,[id]);
        row[alias]=related.rows[0]??null;
      }
      if(single){if(data.length===0)return optional?{data:null,error:null}:{data:null,error:{message:'Nenhum registro',code:'PGRST116'}};return {data:data[0],error:null};}
      return {data,error:null,count};
    });}catch(cause){console.error('Consulta da demonstração:',this.table,cause instanceof Error?cause.message:'Falha local');return failure(cause);}
  }
}
const tableFunctions=new Set(['search_products','search_customers','stock_dashboard','stock_replenishment','stock_stagnant_products','dashboard_period','import_products','quote_customer_summary','salesperson_options','salesperson_performance','company_logo_data']);
export function createDemoClient(){
  return {
    auth:{getUser:async()=>({data:{user:{id:DEMO_USER,email:'demo.local@trcontrol.test'}},error:null}),signOut:async()=>({error:null})},
    from:(table:string)=>new DemoQuery(table),
    rpc:(name:string,args:Record<string,unknown>)=>{
      const promise=withIdentity(async database=>{
        const columns=Object.keys(args);const values=Object.values(args);
        const signature=columns.map((column,index)=>`${validIdentifier(column)} => $${index+1}`).join(',');
        const table=tableFunctions.has(name);
        const sql=table?`select * from public.${validIdentifier(name)}(${signature})`:`select public.${validIdentifier(name)}(${signature}) as value`;
        const result=await database.query(sql,values);
        return table?result.rows:(result.rows[0] as {value?:unknown}|undefined)?.value;
      }).then(data=>({data,error:null}),failure);
      return Object.assign(promise,{single:async()=>{const result=await promise;return result.error?result:{...result,data:Array.isArray(result.data)?result.data[0]??null:result.data};}});
    },
  };
}
