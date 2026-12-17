'use server';

import {z} from 'zod';
import {revalidatePath} from 'next/cache';
import {getScope} from '@/lib/scope';

const visit=z.object({company:z.uuid(),branch:z.uuid(),customer:z.uuid(),key:z.uuid(),
  operation:z.enum(['start','finish']),reason:z.enum(['sale','quote','support','served','follow_up','cancelled'])});
export type VisitResult={error?:string;message?:string};
export async function visitAction(_previous:VisitResult,form:FormData):Promise<VisitResult>{
  const parsed=visit.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Escolha um cliente e confira os campos.'};
  const v=parsed.data;
  const {supabase}=await getScope(v.company,v.branch);
  const {error}=await supabase.rpc('record_customer_visit',{p_company_id:v.company,p_branch_id:v.branch,
    p_action:v.operation,p_customer_id:v.customer,p_key:v.key,p_reason:v.reason});
  if(error){
    if(error.message.includes('another visit'))return {error:'Você já iniciou outro atendimento. Atualize a página e encerre o atendimento em curso.'};
    if(error.message.includes('customer unavailable'))return {error:'Cliente inativo ou indisponível. Atualize a busca.'};
    return {error:'Atualize o histórico e confira seu perfil antes de repetir.'};
  }
  const base=`/app/${v.company}/${v.branch}/pos/mobile`;
  revalidatePath(base);revalidatePath(base+'/service');
  return {message:v.operation==='start'?'Atendimento iniciado.':'Atendimento encerrado.'};
}
