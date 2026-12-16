'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

export type FinanceState={error?:string;message?:string};
const schema=z.object({
  company_id:z.uuid(),branch_id:z.uuid(),intent:z.enum(['account','entry','settle','reverse','transfer']),
  request_key:z.union([z.uuid(),z.literal('')]).optional(),entry_id:z.union([z.uuid(),z.literal('')]).optional(),
  account_id:z.union([z.uuid(),z.literal('')]).optional(),to_account_id:z.union([z.uuid(),z.literal('')]).optional(),
  kind:z.string().optional(),name:z.string().optional(),description:z.string().optional(),
  counterparty:z.string().optional(),category:z.string().optional(),responsible_name:z.string().max(120).optional(),due_at:z.string().optional(),
  installments:z.string().optional(),amount:z.string().optional(),discount:z.string().optional(),interest:z.string().optional(),
  reason:z.string().optional(),
});
export async function financeAction(_state:FinanceState,form:FormData):Promise<FinanceState>{
  const parsed=schema.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira os dados financeiros.'};
  const v=parsed.data;
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Seu perfil não pode alterar o financeiro.'};
  const amount=parseMoney(v.amount??'0'),discount=parseMoney(v.discount??'0'),interest=parseMoney(v.interest??'0');
  if(amount===null||discount===null||interest===null)return {error:'Informe valores monetários válidos.'};
  let result:{error:{message:string}|null};
  switch(v.intent){
    case 'account':
      if(!v.name||!['cash','bank','other'].includes(v.kind??''))return {error:'Informe nome e tipo de conta.'};
      result=await supabase.rpc('create_financial_account',{p_company_id:v.company_id,p_branch_id:v.branch_id,p_name:v.name,p_kind:v.kind});break;
    case 'entry':
      if(!v.request_key||!v.description||!['income','expense'].includes(v.kind??'')||amount<=0)return {error:'Confira o lançamento.'};
      result=await supabase.rpc('create_financial_entry_with_responsible',{p_company_id:v.company_id,p_branch_id:v.branch_id,
        p_kind:v.kind,p_description:v.description,p_amount_cents:amount,p_due_at:v.due_at||null,
        p_counterparty:v.counterparty??'',p_category:v.category??'',p_installments:Number(v.installments??1),p_request_key:v.request_key,p_responsible_name:v.responsible_name??''});break;
    case 'settle':
      if(!v.entry_id||!v.account_id||!v.request_key||amount<=0)return {error:'Selecione lançamento, conta e valor.'};
      result=await supabase.rpc('settle_financial_entry',{p_entry_id:v.entry_id,p_account_id:v.account_id,
        p_principal_cents:amount,p_discount_cents:discount,p_interest_cents:interest,p_request_key:v.request_key});break;
    case 'reverse':
      if(!v.entry_id||!v.reason||v.reason.trim().length<5)return {error:'Informe uma justificativa com ao menos cinco caracteres.'};
      result=await supabase.rpc('reverse_financial_entry',{p_entry_id:v.entry_id,p_reason:v.reason});break;
    case 'transfer':
      if(!v.account_id||!v.to_account_id||!v.request_key||amount<=0||!v.reason)return {error:'Confira a transferência.'};
      result=await supabase.rpc('transfer_financial_account',{p_from:v.account_id,p_to:v.to_account_id,
        p_amount_cents:amount,p_reason:v.reason,p_request_key:v.request_key});break;
  }
  if(result.error){
    if(result.error.message.includes('insufficient'))return {error:'Saldo insuficiente para a operação.'};
    if(result.error.message.includes('exceeds'))return {error:'Valor maior que o saldo em aberto.'};
    return {error:'Operação financeira não concluída. Confira os dados e as permissões.'};
  }
  const base=`/app/${v.company_id}/${v.branch_id}`;
  revalidatePath(`${base}/finance`);revalidatePath(base);
  return {message:'Operação financeira registrada.'};
}
