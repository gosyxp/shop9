'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

export type QuickExpenseState={error?:string;message?:string};
const schema=z.object({company_id:z.uuid(),branch_id:z.uuid(),description:z.string().trim().min(3).max(200),
  category:z.string().trim().min(2).max(80),amount:z.string(),day:z.iso.date(),
  payment:z.string(),responsible:z.string().max(120).optional(),note:z.string().max(500).optional(),
  request_key:z.uuid(),settlement_key:z.uuid()});
export async function recordQuickExpense(_previous:QuickExpenseState,form:FormData):Promise<QuickExpenseState>{
  const parsed=schema.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira descrição, categoria, valor e data.'};
  const v=parsed.data,amount=parseMoney(v.amount);
  if(amount===null||amount<=0)return {error:'Informe um valor maior que zero.'};
  const mode=v.payment==='open'?'open':v.payment==='cash'?'cash':'account';
  const accountId=mode==='account'&&z.uuid().safeParse(v.payment).success?v.payment:null;
  if(mode==='account'&&!accountId)return {error:'Selecione uma forma de pagamento válida.'};
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Seu perfil não pode registrar despesas.'};
  const result=await supabase.rpc('record_quick_expense',{p_company_id:v.company_id,p_branch_id:v.branch_id,
    p_description:v.description,p_category:v.category,p_amount_cents:amount,p_day:v.day,
    p_payment_mode:mode,p_account_id:accountId,p_responsible:v.responsible??'',p_note:v.note??'',
    p_request_key:v.request_key,p_settlement_key:mode==='open'?null:v.settlement_key});
  if(result.error)return {error:'A despesa não foi registrada. Confira a conta, a data e as permissões.'};
  const base=`/app/${v.company_id}/${v.branch_id}`;
  revalidatePath(`${base}/finance`);revalidatePath(base);
  return {message:mode==='open'?'Despesa registrada como conta a pagar.':'Despesa e pagamento registrados.'};
}
