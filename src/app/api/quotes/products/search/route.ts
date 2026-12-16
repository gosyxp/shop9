import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getScope } from '@/lib/scope';

const input=z.object({company:z.uuid(),branch:z.uuid(),q:z.string().trim().min(1).max(120)});

export async function GET(request:NextRequest){
  const parsed=input.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if(!parsed.success)return NextResponse.json({error:'Busca inválida.'},{status:400});
  const {company,branch,q}=parsed.data;
  const {supabase,membership}=await getScope(company,branch);
  if(!['owner','admin','manager','operator'].includes(membership.role))
    return NextResponse.json({error:'Sem permissão.'},{status:403});
  const {data,error}=await supabase.rpc('search_products',{
    p_company_id:company,p_branch_id:branch,p_query:q,p_limit:12,p_offset:0,
  });
  if(error)return NextResponse.json({error:'Não foi possível buscar produtos.'},{status:502});
  return NextResponse.json({items:data??[]},{headers:{'Cache-Control':'private, no-store'}});
}
