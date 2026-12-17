
'use server';

import {z} from 'zod';
import {revalidatePath} from 'next/cache';
import {demoEnabled} from '@/lib/demo-enabled';
import {getScope} from '@/lib/scope';

export async function prepareShift(company:string,branch:string){
  if(!demoEnabled()||!z.uuid().safeParse(company).success||!z.uuid().safeParse(branch).success)
    return {error:'Exercício indisponível.'};
  const {supabase,membership}=await getScope(company,branch);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Confira a permissão para abrir o caixa.'};
  const {data,error}=await supabase.rpc('prepare_training_register',{p_company_id:company,p_branch_id:branch});
  if(error||!data?.id)return {error:'Não foi possível preparar o caixa. Confira a loja e tente novamente.'};
  const root=`/app/${company}/${branch}`;
  for(const path of ['/training','/pos','/stock','/products',''])revalidatePath(root+path);
  return {count:Number(data.products)};
}
