'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

export type PurchaseState = { error?: string; message?: string };
const schema = z.object({
  company_id:z.uuid(),branch_id:z.uuid(),
  intent:z.enum(['supplier','request','quote','approve','order','cancel','receive']),
  request_id:z.union([z.uuid(),z.literal('')]).optional(),
  product_id:z.union([z.uuid(),z.literal('')]).optional(),
  supplier_id:z.union([z.uuid(),z.literal('')]).optional(),
  quote_id:z.union([z.uuid(),z.literal('')]).optional(),
  request_key:z.union([z.uuid(),z.literal('')]).optional(),
  name:z.string().optional(),quantity:z.string().optional(),cost:z.string().optional(),
  origin:z.enum(['manual','replenishment']).optional(),
});

export async function purchaseAction(_previous:PurchaseState,form:FormData):Promise<PurchaseState>{
  const parsed=schema.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira os dados da compra.'};
  const v=parsed.data;
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Seu perfil não pode operar compras.'};
  if(v.request_id){
    const {data:request,error}=await supabase.from('purchase_requests').select('id')
      .eq('company_id',v.company_id).eq('branch_id',v.branch_id).eq('id',v.request_id).maybeSingle();
    if(error||!request)return {error:'Solicitação indisponível nesta filial.'};
  }
  const quantity=Number((v.quantity??'').replace(',','.'));
  const validQuantity=Number.isFinite(quantity)&&quantity>0&&quantity===Number(quantity.toFixed(4));
  let result:{error:{message:string}|null};
  switch(v.intent){
    case 'supplier':
      if(!v.name||v.name.trim().length<2)return {error:'Informe o fornecedor.'};
      result=await supabase.rpc('create_supplier',{p_company_id:v.company_id,p_branch_id:v.branch_id,p_name:v.name});break;
    case 'request':
      if(!v.product_id||!v.request_key||!validQuantity)return {error:'Selecione produto e quantidade válida.'};
      result=await supabase.rpc('create_purchase_request',{p_company_id:v.company_id,p_branch_id:v.branch_id,
        p_product_id:v.product_id,p_quantity:quantity,p_origin:v.origin??'manual',p_request_key:v.request_key});break;
    case 'quote':{
      const cost=parseMoney(v.cost??'');
      if(!v.request_id||!v.supplier_id||cost===null||cost<=0)return {error:'Selecione solicitação, fornecedor e custo.'};
      result=await supabase.rpc('quote_purchase',{p_request_id:v.request_id,p_supplier_id:v.supplier_id,p_unit_cost_cents:cost});break;
    }
    case 'approve':case 'order':case 'cancel':
      if(!v.request_id||(v.intent==='approve'&&!v.quote_id))return {error:'Selecione uma cotação válida.'};
      result=await supabase.rpc('advance_purchase',{p_request_id:v.request_id,p_action:v.intent,p_quote_id:v.quote_id||null});break;
    case 'receive':
      if(!v.request_id||!v.request_key||!validQuantity)return {error:'Informe a quantidade recebida.'};
      result=await supabase.rpc('receive_purchase',{p_request_id:v.request_id,p_quantity:quantity,p_request_key:v.request_key});break;
  }
  if(result.error){
    if(result.error.message.includes('replenishment no longer required'))return {error:'O produto não precisa mais de reposição. Atualize a página.'};
    if(result.error.message.includes('receipt exceeds order'))return {error:'Quantidade recebida maior que o saldo do pedido.'};
    if(result.error.message.includes('receipt amount too small'))return {error:'O recebimento ou o saldo restante ficaria sem valor em centavos. Agrupe as quantidades e confira o custo cotado.'};
    if(result.error.message.includes('idempotency key reused'))return {error:'Esta operação já foi utilizada com outros dados. Atualize a página.'};
    return {error:'Operação de compra não concluída. Confira o estado, os dados e as permissões.'};
  }
  const base=`/app/${v.company_id}/${v.branch_id}`;
  revalidatePath(`${base}/purchases`);revalidatePath(`${base}/stock`);
  revalidatePath(`${base}/finance`);revalidatePath(base);
  return {message:{supplier:'Fornecedor cadastrado.',request:'Solicitação registrada.',quote:'Cotação registrada.',
    approve:'Solicitação aprovada.',order:'Pedido emitido.',cancel:'Solicitação cancelada.',receive:'Recebimento registrado.'}[v.intent]};
}
