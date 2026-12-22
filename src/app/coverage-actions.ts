
'use server';

import {z} from 'zod';
import {revalidatePath} from 'next/cache';
import {getScope} from '@/lib/scope';

const args=z.object({
  co:z.uuid(),br:z.uuid(),product:z.uuid(),request:z.uuid(),
  history:z.int().min(1).max(365),lead:z.int().min(0).max(180),safety:z.int().min(0).max(90),
  cycle:z.int().min(1).max(180),quantity:z.number().positive().max(999999999),
});
export async function requestCoverage(data:unknown){
  const input=args.safeParse(data);
  if(!input.success)return {error:'Confira o produto, os prazos e a quantidade.'};
  const d=input.data;
  const {supabase,membership}=await getScope(d.co,d.br);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Sem acesso a compras.'};
  const {error}=await supabase.rpc('request_stock_coverage',{
    p_company_id:d.co,p_branch_id:d.br,p_product_id:d.product,p_history:d.history,p_lead:d.lead,
    p_safety:d.safety,p_cycle:d.cycle,p_quantity:d.quantity,p_request_key:d.request,
  });
  if(error)return {error:error.message.includes('coverage changed')?'A sugestão mudou. Recalcule antes de solicitar.':
    'Confira as solicitações pendentes e tente novamente.'};
  const root=`/app/${d.co}/${d.br}`;
  for(const path of ['','/stock','/purchases','/purchases/coverage'])revalidatePath(root+path);
  return {success:true};
}
