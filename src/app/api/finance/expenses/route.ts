import { z } from 'zod';
import { getScope } from '@/lib/scope';

export const runtime='nodejs';
export async function GET(request:Request){
  const params=new URL(request.url).searchParams;
  const companyId=params.get('company'),branchId=params.get('branch');
  if(!z.uuid().safeParse(companyId).success||!z.uuid().safeParse(branchId).success||!companyId||!branchId)
    return Response.json({error:'Empresa ou filial inválida.'},{status:400});
  const q=(params.get('q')??'').trim(),category=(params.get('category')??'').trim();
  const responsible=(params.get('responsible')??'').trim(),payment=params.get('payment')??'all';
  const from=params.get('from')??'',to=params.get('to')??'';
  if(q.length>120||category.length>80||responsible.length>120||
    !['all','open','cash','bank','other'].includes(payment)||Boolean(from)!==Boolean(to)||
    (from&&(!z.iso.date().safeParse(from).success||!z.iso.date().safeParse(to).success||
      from>to||Date.parse(to)-Date.parse(from)>366*86400000)))
    return Response.json({error:'Confira os filtros e o período.'},{status:400});
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))
    return Response.json({error:'Acesso não autorizado.'},{status:403});
  const result=await supabase.rpc('expense_insights',{p_company_id:companyId,p_branch_id:branchId,
    p_query:q,p_category:category,p_responsible:responsible,p_payment:payment,
    p_from:from||null,p_to:to||null,p_limit:100});
  if(result.error)return Response.json({error:'Consulta indisponível.'},{status:503});
  return Response.json(result.data,{headers:{'Cache-Control':'private, no-store'}});
}
