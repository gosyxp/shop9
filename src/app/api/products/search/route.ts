import {readScale} from '@/lib/scale';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getScope } from '@/lib/scope';

const query=z.object({filter:z.enum(['similar','bulk','popular']).optional(),source:z.uuid().optional(),company:z.uuid(),branch:z.uuid(),q:z.string().trim().max(120),page:z.coerce.number().int().min(0).max(3333).default(0)});
export async function GET(request:NextRequest){
  const parsed=query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if(!parsed.success) return NextResponse.json({error:'Consulta inválida.'},{status:400});
  const {company,branch,q,page,filter,source}=parsed.data;
  const {supabase}=await getScope(company,branch);
  const {data,error}=filter?await supabase.rpc('catalog_selection',{p_company_id:company,p_branch_id:branch,p_filter:filter,p_source:source??null}):await supabase.rpc('search_products',{p_company_id:company,p_branch_id:branch,p_query:q,p_limit:30,p_offset:page*30});
  if(error) return NextResponse.json({error:'Não foi possível pesquisar.'},{status:502});
  let items=(data??[]) as {scale_barcode?:string;scale_quantity?:number;id:string;name:string;sku:string|null;barcode:string|null;unit:string;sale_price_cents:number;active:boolean}[];
  const weight=!page&&!filter?readScale(q):null;
  if(weight&&!items.some(i=>i.barcode===q||i.sku===q)){
    const r=await supabase.from('products').select('id,name,sku,barcode,unit,sale_price_cents,active').eq('company_id',company)
      .eq('branch_id',branch).eq('scale_plu',weight.plu).eq('unit','KG').eq('active',true).maybeSingle();
    if(r.error)return NextResponse.json({error:'Falha na consulta de peso.'},{status:502});
    if(r.data)items=[{...r.data,scale_barcode:q,scale_quantity:weight.quantity}];
  }
  if(!items.length)return NextResponse.json({items,page},{headers:{'Cache-Control':'private, no-store'}});
  const ids=items.map(item=>item.id);
  const [detailsResult,balancesResult,photosResult]=await Promise.all([
    supabase.from('products').select('id,internal_code,category_id,brand_id,similar_group,variant_parent,wholesale_from,wholesale_price_cents').eq('company_id',company).eq('branch_id',branch).in('id',ids),
    supabase.from('stock_balances').select('product_id,quantity').eq('company_id',company).eq('branch_id',branch).in('product_id',ids),
    supabase.from('product_photos').select('product_id').eq('company_id',company).eq('branch_id',branch).in('product_id',ids),
  ]);
  if(detailsResult.error||balancesResult.error||photosResult.error)return NextResponse.json({error:'Não foi possível consultar o catálogo.'},{status:502});
  const details=detailsResult.data??[];
  const categoryIds=[...new Set(details.map(item=>item.category_id).filter((id):id is string=>!!id))];
  const brandIds=[...new Set(details.map(item=>item.brand_id).filter((id):id is string=>!!id))];
  const [categoriesResult,brandsResult]=await Promise.all([
    categoryIds.length?supabase.from('product_categories').select('id,name').eq('company_id',company).in('id',categoryIds):Promise.resolve({data:[],error:null}),
    brandIds.length?supabase.from('product_brands').select('id,name').eq('company_id',company).in('id',brandIds):Promise.resolve({data:[],error:null}),
  ]);
  if(categoriesResult.error||brandsResult.error)return NextResponse.json({error:'Não foi possível consultar o catálogo.'},{status:502});
  const detailById=new Map(details.map(item=>[item.id,item]));
  const categories=new Map((categoriesResult.data??[]).map(item=>[item.id,item.name]));
  const brands=new Map((brandsResult.data??[]).map(item=>[item.id,item.name]));
  const stock=new Map<string,number>();
  const photos=new Set((photosResult.data??[]).map(item=>item.product_id));
  for(const balance of balancesResult.data??[])stock.set(balance.product_id,(stock.get(balance.product_id)??0)+Number(balance.quantity));
  return NextResponse.json({items:items.map(item=>{
    const detail=detailById.get(item.id);
    return {...item,similar_group:detail?.similar_group,variant_parent:detail?.variant_parent,wholesale_from:detail?.wholesale_from,wholesale_price_cents:detail?.wholesale_price_cents,internal_code:detail?.internal_code??null,
      category:detail?.category_id?categories.get(detail.category_id)??null:null,
      brand:detail?.brand_id?brands.get(detail.brand_id)??null:null,
      stock:stock.get(item.id)??0,has_photo:photos.has(item.id)};
  }),page},{headers:{'Cache-Control':'private, no-store'}});
}
