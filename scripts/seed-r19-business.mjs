import pg from 'pg';

const connectionString=process.env.TR_CONTROL_LOCAL_ADMIN_DATABASE_URL;
if(!connectionString)throw new Error('Conexão administrativa local ausente.');
const target=new URL(connectionString);
if(target.hostname!=='127.0.0.1'||target.pathname!=='/tr_control_r19_business_20261212')
  throw new Error('Carga recusada fora da base sintética R19.');
const company='b70afbe8-567f-4614-8655-fcd043a00fe7';
const branch='000463c2-25ac-4d2b-bb42-27f990bf5ef6';
const sellers=[
  {code:'DEMO-PAD',name:'DEMO Vendedor Padaria',goal:250000,percent:3,fixed:0},
  {code:'DEMO-MAT',name:'DEMO Vendedor Materiais Elétricos',goal:800000,percent:4,fixed:100},
  {code:'DEMO-MOV',name:'DEMO Vendedor Móveis',goal:1500000,percent:5,fixed:0},
];
const proposals=[
  {key:'31b541ac-e4be-4bdf-91a0-a9e25b26f001',sku:'R17-029',seller:'DEMO-MAT',
    note:'DEMO orçamento sintético de materiais elétricos.',quantity:2,order:true},
  {key:'31b541ac-e4be-4bdf-91a0-a9e25b26f002',sku:'R17-046',seller:'DEMO-MOV',
    note:'DEMO orçamento sintético de móveis.',quantity:1,order:false},
];
const db=new pg.Client({connectionString,connectionTimeoutMillis:5000});
try{
  await db.connect();
  const catalog=await db.query('select count(*)::int as products from public.products where company_id=$1 and branch_id=$2',[company,branch]);
  const customers=await db.query('select id,name from public.customers where company_id=$1 and active order by name',[company]);
  const admin=await db.query("select user_id from public.company_memberships where company_id=$1 and role in ('owner','admin') and status='active' order by created_at limit 1",[company]);
  if(catalog.rows[0]?.products!==102||customers.rows.length!==3||admin.rows.length!==1)
    throw new Error('A base R19 não corresponde ao catálogo sintético R18 esperado. Nenhuma carga foi feita.');
  const allProducts=await db.query('select sku,id,name from public.products where company_id=$1 and branch_id=$2 and sku=any($3::text[])',
    [company,branch,proposals.map(proposal=>proposal.sku)]);
  if(allProducts.rows.length!==proposals.length||allProducts.rows.some(item=>!item.name.startsWith('DEMO ')))
    throw new Error('Produtos sintéticos dos cenários R19 ausentes.');
  const before=await db.query(`select (select count(*)::int from public.stock_movements where company_id=$1 and branch_id=$2) as stock,
    (select count(*)::int from public.financial_entries where company_id=$1 and branch_id=$2) as finance`,[company,branch]);
  await db.query('begin');
  await db.query('set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)",[admin.rows[0].user_id]);
  const ids=new Map();
  for(const seller of sellers){
    const existing=await db.query('select id from public.salespeople where company_id=$1 and branch_id=$2 and code=$3',
      [company,branch,seller.code]);
    const id=existing.rows[0]?.id??(await db.query('select public.upsert_salesperson($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as id',
      [company,branch,null,seller.code,seller.name,'Contato sintético',true,seller.goal,seller.percent,seller.fixed])).rows[0].id;
    ids.set(seller.code,id);
  }
  for(const proposal of proposals){
    const existing=await db.query('select id from public.commercial_documents where request_key=$1 and company_id=$2 and branch_id=$3',
      [proposal.key,company,branch]);
    let quote=existing.rows[0]?.id;
    if(!quote){
      const product=allProducts.rows.find(item=>item.sku===proposal.sku);
      const expiry=(await db.query("select (current_date+30)::date as expiry")).rows[0].expiry;
      quote=(await db.query('select public.create_quote_with_seller($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11) as id',
        [company,branch,customers.rows[0].id,expiry,JSON.stringify([{product_id:product.id,quantity:proposal.quantity,discount_cents:0}]),
          0,0,0,proposal.note,proposal.key,ids.get(proposal.seller)])).rows[0].id;
    }
    if(proposal.order){
      const status=(await db.query('select status from public.commercial_documents where id=$1',[quote])).rows[0]?.status;
      if(status==='draft')await db.query('select public.transition_quote($1,$2)',[quote,'approved']);
      const next=(await db.query('select status from public.commercial_documents where id=$1',[quote])).rows[0]?.status;
      if(next==='approved'){
        const due=(await db.query("select (current_date+20)::date as due")).rows[0].due;
        const order=(await db.query('select public.convert_quote_to_order_with_seller($1,$2) as id',[quote,due])).rows[0].id;
        await db.query('select public.transition_order($1,$2)',[order,'confirmed']);
      }
    }
  }
  const after=await db.query(`select (select count(*)::int from public.stock_movements where company_id=$1 and branch_id=$2) as stock,
    (select count(*)::int from public.financial_entries where company_id=$1 and branch_id=$2) as finance`,[company,branch]);
  if(before.rows[0].stock!==after.rows[0].stock||before.rows[0].finance!==after.rows[0].finance)
    throw new Error('A carga comercial alterou estoque ou financeiro antes da venda.');
  const loaded=await db.query(`select (select count(*)::int from public.salespeople where company_id=$1 and branch_id=$2 and code like 'DEMO-%') as sellers,
    (select count(*)::int from public.commercial_documents where company_id=$1 and branch_id=$2 and kind='quote' and notes like 'DEMO orçamento sintético%') as quotes,
    (select count(*)::int from public.commercial_documents where company_id=$1 and branch_id=$2 and kind='order') as orders`,[company,branch]);
  if(loaded.rows[0].sellers<3||loaded.rows[0].quotes<2||loaded.rows[0].orders<1)
    throw new Error('Cenários sintéticos R19 incompletos.');
  await db.query('commit');
  console.log('R19: 3 vendedores e 2 propostas sintéticas, com 1 pedido confirmado. Estoque e financeiro não alterados.');
}catch(error){try{await db.query('rollback');}catch{}console.error(error instanceof Error?error.message:'Carga R19 falhou.');process.exitCode=1;
}finally{await db.end();}
