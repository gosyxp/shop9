import pg from 'pg';
import sharp from 'sharp';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const connectionString=process.env.TR_CONTROL_LOCAL_ADMIN_DATABASE_URL;
if(!connectionString)throw new Error('Conexão administrativa local ausente.');
const url=new URL(connectionString);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/tr_control_r18_supreme_20261212')throw new Error('Carga recusada fora da base sintética R18.');
const company='b70afbe8-567f-4614-8655-fcd043a00fe7';
const branch='000463c2-25ac-4d2b-bb42-27f990bf5ef6';
const products=[
  {sku:'R18-101',name:'DEMO Sabão em pó 1 kg',price:1690,cost:900,quantity:35},
  {sku:'R18-102',name:'DEMO Sardinha em lata 125 g',price:790,cost:420,quantity:48},
];
async function imageData(file){
  const data=await readFile(path.resolve('assets/demo/r18',file));
  const full=await sharp(data).resize(1200,1200,{fit:'inside',withoutEnlargement:true}).webp({quality:80,effort:3}).toBuffer();
  const thumb=await sharp(data).resize(320,320,{fit:'inside',withoutEnlargement:true}).webp({quality:72,effort:3}).toBuffer();
  if(full.length>1_000_000||thumb.length>150_000)throw new Error('Fotografia sintética excede o limite.');
  return [full.toString('base64'),thumb.toString('base64')];
}
const images={
  'DEMO-001':await imageData('cafe-500g-sintetico.png'),
  'R18-101':await imageData('sabao-em-po-sintetico.png'),
};
const db=new pg.Client({connectionString,connectionTimeoutMillis:5000});
try{
  await db.connect();
  const actor=await db.query("select user_id from public.company_memberships where company_id=$1 and role in ('owner','admin') and status='active' order by created_at limit 1",[company]);
  if(!actor.rows.length)throw new Error('Operador autorizado não encontrado.');
  await db.query('begin');
  await db.query('set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)",[actor.rows[0].user_id]);
  const category=await db.query("select id from public.product_categories where company_id=$1 and name='Mercadinho'",[company]);
  if(category.rows.length!==1)throw new Error('Categoria Mercadinho ausente.');
  for(const item of products){
    const existing=await db.query('select id from public.products where company_id=$1 and branch_id=$2 and sku=$3',[company,branch,item.sku]);
    if(existing.rows.length)continue;
    const product={name:item.name,description:'Produto sintético de apresentação R18.',sku:item.sku,internal_code:item.sku,kind:'product',unit:'UN',category_id:category.rows[0].id,sale_price_cents:item.price,acquisition_cost_cents:item.cost,minimum_quantity:5,maximum_quantity:120,reorder_point:10,segment_attributes:{synthetic:true,scenario:'Mercadinho'}};
    await db.query('select public.create_product_with_opening($1,$2,$3::jsonb,$4)',[company,branch,JSON.stringify(product),item.quantity]);
  }
  for(const [sku,bytes] of Object.entries(images)){
    const found=await db.query('select id from public.products where company_id=$1 and branch_id=$2 and sku=$3',[company,branch,sku]);
    if(found.rows.length!==1)throw new Error(`Produto da fotografia ausente: ${sku}`);
    const prior=await db.query('select product_id from public.product_photos where product_id=$1',[found.rows[0].id]);
    if(!prior.rows.length)await db.query('select public.save_product_photo($1,$2,$3,$4,$5)',[company,branch,found.rows[0].id,...bytes]);
  }
  const result=await db.query('select count(*)::int as products from public.products where company_id=$1 and branch_id=$2',[company,branch]);
  if(result.rows[0].products!==102)throw new Error(`Catálogo R18 divergente: ${result.rows[0].products}`);
  const photoCount=await db.query('select count(*)::int as photos from public.product_photos where company_id=$1 and branch_id=$2',[company,branch]);
  if(photoCount.rows[0].photos!==2)throw new Error('Fotografias R18 divergentes.');
  await db.query('commit');
  console.log('Base R18: 102 produtos sintéticos, 2 fotografias locais; pesquisa SA preparada.');
}catch(error){try{await db.query('rollback');}catch{}console.error(error instanceof Error?error.message:'Falha na carga R18.');process.exitCode=1;}finally{await db.end();}
