import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getScope } from '@/lib/scope';

const query=z.object({company:z.uuid(),branch:z.uuid(),customer:z.uuid()});
export async function GET(request:NextRequest){
  const parsed=query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if(!parsed.success)return NextResponse.json({error:'Consulta inválida.'},{status:400});
  const {company,branch,customer}=parsed.data;
  const {supabase,membership}=await getScope(company,branch);
  if(!['owner','admin','manager'].includes(membership.role))
    return NextResponse.json({error:'Indicadores financeiros disponíveis somente para gestão.'},{status:403});
  const {data,error}=await supabase.rpc('pos_customer_snapshot',{
    p_company_id:company,p_branch_id:branch,p_customer_id:customer,
  });
  if(error)return NextResponse.json({error:'Indicadores do cliente indisponíveis.'},{status:502});
  return NextResponse.json({customer:data},{headers:{'Cache-Control':'private, no-store'}});
}
