'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

export type SalespersonState={error?:string;success?:boolean};
const input=z.object({company_id:z.uuid(),branch_id:z.uuid(),seller_id:z.union([z.uuid(),z.literal('')]),
  code:z.string().trim().min(1).max(30),name:z.string().trim().min(2).max(160),contact:z.string().trim().max(160),
  active:z.enum(['true','false']),monthly_goal:z.string(),commission_percent:z.string(),commission_fixed:z.string()});

export async function assignSalespersonOperator(_previous:SalespersonState,form:FormData):Promise<SalespersonState>{
  const parsed=z.object({company_id:z.uuid(),branch_id:z.uuid(),seller_id:z.uuid(),operator_user_id:z.union([z.uuid(),z.literal('')])})
    .safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Selecione uma conta válida.'};
  const v=parsed.data,{supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Vínculo exige perfil de gestão.'};
  const {error}=await supabase.rpc('assign_salesperson_operator',{p_company_id:v.company_id,p_branch_id:v.branch_id,
    p_seller_id:v.seller_id,p_user_id:v.operator_user_id||null});
  if(error)return {error:error.code==='23505'?'Esta conta já está vinculada a outro vendedor nesta filial.':
    error.message.includes('operator unavailable')?'Conta indisponível nesta filial.':'Não foi possível vincular a conta.'};
  const base=`/app/${v.company_id}/${v.branch_id}`;
  revalidatePath(`${base}/salespeople`);revalidatePath(`${base}/quotes`);
  revalidatePath(`${base}/orders/new`);revalidatePath(`${base}/pos`);
  return {success:true};
}

export async function saveSalesperson(_previous:SalespersonState,form:FormData):Promise<SalespersonState>{
  const parsed=input.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira código, nome e demais campos do vendedor.'};
  const v=parsed.data,goal=parseMoney(v.monthly_goal),fixed=parseMoney(v.commission_fixed);
  const percent=Number(v.commission_percent.replace(',','.'));
  if(goal===null||fixed===null||!Number.isFinite(percent)||percent<0||percent>100||
    !/^\d{1,3}(?:[,.]\d{1,2})?$/.test(v.commission_percent))
    return {error:'Meta ou regra de comissão inválida.'};
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Cadastro de vendedor exige perfil de gestão.'};
  const {error}=await supabase.rpc('upsert_salesperson',{p_company_id:v.company_id,p_branch_id:v.branch_id,
    p_id:v.seller_id||null,p_code:v.code,p_name:v.name,p_contact:v.contact,p_active:v.active==='true',
    p_monthly_goal_cents:goal,p_commission_percent:percent,p_commission_fixed_cents:fixed});
  if(error)return {error:error.code==='23505'?'Já existe vendedor com esse código na filial.':'Não foi possível salvar o vendedor.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/salespeople`);
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/pos`);
  return {success:true};
}
