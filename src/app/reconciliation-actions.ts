'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';

export type ReconciliationState={error?:string;message?:string};
const schema=z.object({company_id:z.uuid(),branch_id:z.uuid(),transaction_id:z.uuid(),
  bank_reference:z.string().trim().min(4).max(120),statement_date:z.iso.date(),
  amount_cents:z.coerce.number().int().safe(),request_key:z.uuid()});
export async function reconciliationAction(_state:ReconciliationState,form:FormData):Promise<ReconciliationState>{
  const parsed=schema.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira a referência e a data do extrato.'};
  const v=parsed.data;
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Seu perfil não pode conciliar lançamentos.'};
  const {error}=await supabase.rpc('reconcile_bank_transaction',{
    p_transaction_id:v.transaction_id,p_bank_reference:v.bank_reference,
    p_statement_date:v.statement_date,p_amount_cents:v.amount_cents,p_request_key:v.request_key});
  if(error)return {error:'A conciliação não foi registrada. Confira valor, conta e permissões.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/finance`);
  return {message:'Transação conciliada com o extrato.'};
}
