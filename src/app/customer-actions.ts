'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

export type CustomerState={error?:string;message?:string};
const schema=z.object({company_id:z.uuid(),branch_id:z.uuid(),intent:z.enum(['create','update']),
  customer_id:z.union([z.uuid(),z.literal('')]).optional(),request_key:z.union([z.uuid(),z.literal('')]).optional(),
  name:z.string().trim().min(2).max(160),credit_limit:z.string(),email:z.string().max(254).optional(),
  phone:z.string().max(40).optional(),classification:z.enum(['regular','preferred','wholesale']).optional(),
  preference:z.string().max(500).optional(),active:z.string().optional()});
export async function customerAction(_state:CustomerState,form:FormData):Promise<CustomerState>{
  const parsed=schema.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira os dados do cliente.'};
  const v=parsed.data,limit=parseMoney(v.credit_limit);
  if(limit===null)return {error:'Limite de crédito inválido.'};
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Seu perfil não pode alterar clientes.'};
  let result:{error:{message:string}|null};
  if(v.intent==='create'){
    if(!v.request_key)return {error:'Atualize a página para iniciar um novo cadastro.'};
    result=await supabase.rpc('create_customer',{p_company_id:v.company_id,p_branch_id:v.branch_id,
      p_name:v.name,p_credit_limit_cents:limit,p_request_key:v.request_key});
  }else{
    if(!v.customer_id)return {error:'Cliente inválido.'};
    const {data:customer,error:readError}=await supabase.from('customers').select('id')
      .eq('company_id',v.company_id).eq('id',v.customer_id).maybeSingle();
    if(readError||!customer)return {error:'Cliente indisponível.'};
    result=await supabase.rpc('update_customer',{p_company_id:v.company_id,p_branch_id:v.branch_id,
      p_customer_id:v.customer_id,p_name:v.name,p_email:v.email??'',p_phone:v.phone??'',
      p_classification:v.classification??'regular',p_preferences:{notes:v.preference??''},
      p_credit_limit_cents:limit,p_active:v.active==='on'});
  }
  if(result.error)return {error:'Não foi possível salvar o cliente. Confira permissões e dados.'};
  const base=`/app/${v.company_id}/${v.branch_id}/customers`;
  revalidatePath(base);if(v.customer_id)revalidatePath(`${base}/${v.customer_id}`);
  return {message:v.intent==='create'?'Cliente cadastrado.':'Cadastro atualizado.'};
}
