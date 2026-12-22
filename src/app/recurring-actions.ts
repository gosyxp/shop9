'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

export type RecurringState={error?:string;message?:string};
const scope=z.object({company_id:z.uuid(),branch_id:z.uuid(),intent:z.enum(['create','generate','toggle'])});
export async function recurringAction(_state:RecurringState,form:FormData):Promise<RecurringState>{
  const base=scope.safeParse(Object.fromEntries(form));
  if(!base.success)return {error:'Dados da filial inválidos.'};
  const v=base.data;
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Seu perfil não pode alterar recorrências.'};
  let error:{message:string}|null=null;
  if(v.intent==='create'){
    const parsed=z.object({kind:z.enum(['income','expense']).default('expense'),description:z.string().trim().min(3).max(200),amount:z.string(),
      day_of_month:z.coerce.number().int().min(1).max(31),starts_on:z.iso.date(),
      ends_on:z.union([z.iso.date(),z.literal('')]),category:z.string().max(80),
      counterparty:z.string().max(160),request_key:z.uuid()}).safeParse(Object.fromEntries(form));
    if(!parsed.success)return {error:'Confira a regra mensal e os vencimentos.'};
    const item=parsed.data,amount=parseMoney(item.amount);
    if(amount===null||amount<=0)return {error:'Informe um valor positivo.'};
    ({error}=await supabase.rpc('create_recurring_rule',{p_kind:item.kind,
      p_company_id:v.company_id,p_branch_id:v.branch_id,p_description:item.description,
      p_amount_cents:amount,p_day_of_month:item.day_of_month,p_starts_on:item.starts_on,
      p_ends_on:item.ends_on||null,p_category:item.category,p_counterparty:item.counterparty,
      p_request_key:item.request_key}));
  }else if(v.intent==='generate'){
    const parsed=z.object({through:z.iso.date()}).safeParse(Object.fromEntries(form));
    if(!parsed.success)return {error:'Informe a data limite de geração.'};
    ({error}=await supabase.rpc('generate_recurring_expenses',{
      p_company_id:v.company_id,p_branch_id:v.branch_id,p_through:parsed.data.through}));
  }else{
    const parsed=z.object({rule_id:z.uuid(),active:z.enum(['true','false'])}).safeParse(Object.fromEntries(form));
    if(!parsed.success)return {error:'Regra inválida.'};
    ({error}=await supabase.rpc('set_recurring_expense_active',{
      p_rule_id:parsed.data.rule_id,p_active:parsed.data.active==='true'}));
  }
  if(error)return {error:'Operação não concluída. Confira dados, período e permissões.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/finance`);
  return {message:v.intent==='create'?'Regra mensal cadastrada. Gere os títulos para o período desejado.':
    v.intent==='generate'?'Títulos gerados. Vencimentos existentes não foram duplicados.':'Regra atualizada.'};
}
