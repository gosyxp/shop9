import { NextRequest, NextResponse } from 'next/server';
import sharp from 'sharp';
import { z } from 'zod';
import { getScope } from '@/lib/scope';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const ids=z.object({company:z.uuid(),branch:z.uuid(),product:z.uuid()});
const noStore={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};

function sameOrigin(request:NextRequest){
  const origin=request.headers.get('origin');
  const host=request.headers.get('host');
  if(!origin||!host)return false;
  try{
    const source=new URL(origin);
    return source.protocol===request.nextUrl.protocol&&source.host===host;
  }catch{return false;}
}

export async function GET(request:NextRequest){
  const parsed=ids.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  const size=request.nextUrl.searchParams.get('size')==='full'?'full':'thumb';
  if(!parsed.success)return NextResponse.json({error:'Imagem inválida.'},{status:400,headers:noStore});
  const {company,branch,product}=parsed.data;
  const {supabase}=await getScope(company,branch);
  const {data,error}=await supabase.rpc('read_product_photo',{p_company_id:company,p_branch_id:branch,p_product_id:product,p_size:size});
  if(error)return NextResponse.json({error:'Não foi possível ler a imagem.'},{status:403,headers:noStore});
  if(typeof data!=='string'||!data)return NextResponse.json({error:'Produto sem fotografia.'},{status:404,headers:noStore});
  return new NextResponse(new Uint8Array(Buffer.from(data,'base64')),{headers:{...noStore,'Content-Type':'image/webp'}});
}

export async function POST(request:NextRequest){
  if(!sameOrigin(request))return NextResponse.json({error:'Origem inválida.'},{status:403,headers:noStore});
  if(Number(request.headers.get('content-length')??0)>6_000_000)return NextResponse.json({error:'Arquivo maior que 5 MB.'},{status:413,headers:noStore});
  let form:FormData;
  try{form=await request.formData();}catch{return NextResponse.json({error:'Envio inválido.'},{status:400,headers:noStore});}
  const parsed=ids.safeParse(Object.fromEntries(['company','branch','product'].map(key=>[key,form.get(key)])));
  const file=form.get('file');
  if(!parsed.success||!(file instanceof File)||file.size<1||file.size>5_000_000)return NextResponse.json({error:'Selecione uma imagem JPEG, PNG ou WebP de até 5 MB.'},{status:400,headers:noStore});
  const {company,branch,product}=parsed.data;
  const {supabase,membership}=await getScope(company,branch);
  if(!['owner','admin','manager'].includes(membership.role))return NextResponse.json({error:'Sem permissão para alterar produtos.'},{status:403,headers:noStore});
  let full:Buffer,thumb:Buffer;
  try{
    const input=Buffer.from(await file.arrayBuffer());
    const metadata=await sharp(input,{limitInputPixels:20_000_000,failOn:'error'}).metadata();
    if(!['jpeg','png','webp'].includes(metadata.format??'')||!metadata.width||!metadata.height)throw new Error('Formato inválido');
    full=await sharp(input,{limitInputPixels:20_000_000,failOn:'error'}).rotate().resize(1200,1200,{fit:'inside',withoutEnlargement:true}).webp({quality:80,effort:3}).toBuffer();
    thumb=await sharp(input,{limitInputPixels:20_000_000,failOn:'error'}).rotate().resize(320,320,{fit:'inside',withoutEnlargement:true}).webp({quality:72,effort:3}).toBuffer();
    if(full.length>1_000_000||thumb.length>150_000)throw new Error('Imagem comprimida excede o limite');
  }catch{return NextResponse.json({error:'Imagem incompatível ou grande demais após compressão.'},{status:400,headers:noStore});}
  const {error}=await supabase.rpc('save_product_photo',{p_company_id:company,p_branch_id:branch,p_product_id:product,p_full_base64:full.toString('base64'),p_thumb_base64:thumb.toString('base64')});
  if(error)return NextResponse.json({error:'Não foi possível salvar a fotografia.'},{status:422,headers:noStore});
  return NextResponse.json({ok:true},{headers:noStore});
}

export async function DELETE(request:NextRequest){
  if(!sameOrigin(request))return NextResponse.json({error:'Origem inválida.'},{status:403,headers:noStore});
  const parsed=ids.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if(!parsed.success)return NextResponse.json({error:'Produto inválido.'},{status:400,headers:noStore});
  const {company,branch,product}=parsed.data;
  const {supabase,membership}=await getScope(company,branch);
  if(!['owner','admin','manager'].includes(membership.role))return NextResponse.json({error:'Sem permissão para alterar produtos.'},{status:403,headers:noStore});
  const {error}=await supabase.rpc('delete_product_photo',{p_company_id:company,p_branch_id:branch,p_product_id:product});
  if(error)return NextResponse.json({error:'Não foi possível remover a fotografia.'},{status:422,headers:noStore});
  return NextResponse.json({ok:true},{headers:noStore});
}
