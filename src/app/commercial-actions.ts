'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

export type QuoteState={error?:string;id?:string};
const id=z.uuid();
const scope=z.object({company_id:id,branch_id:id});
const quoteInput=scope.extend({customer_id:id,seller_id:z.union([id,z.literal('')]),valid_until:z.iso.date(),items:z.string(),discount:z.string(),surcharge:z.string(),shipping:z.string(),notes:z.string().max(2000),payment_terms:z.string().max(500),delivery_terms:z.string().max(500),request_key:id});
const lines=z.array(z.object({product_id:id,quantity:z.number().positive().max(999999),discount_cents:z.number().int().nonnegative().safe()})).min(1).max(100);
const manager=(role:string)=>['owner','admin','manager'].includes(role);
function parseItems(value:string){try{return lines.safeParse(JSON.parse(value));}catch{return lines.safeParse(null);}}

const orderInput=quoteInput.omit({valid_until:true}).extend({delivery_due:z.iso.date()});
const orderRevision=orderInput.extend({document_id:id,expected_updated_at:z.iso.datetime({offset:true})});

export async function createDirectOrder(_previous:QuoteState,form:FormData):Promise<QuoteState>{
  return saveOrder(form,false);
}

export async function reviseOrder(_previous:QuoteState,form:FormData):Promise<QuoteState>{
  return saveOrder(form,true);
}

async function saveOrder(form:FormData,editing:boolean):Promise<QuoteState>{
  const parsed=editing?orderRevision.safeParse(Object.fromEntries(form)):orderInput.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira cliente, prazo de entrega, produtos e valores.'};
  const v=parsed.data,items=parseItems(v.items);
  const discount=parseMoney(v.discount),surcharge=parseMoney(v.surcharge),shipping=parseMoney(v.shipping);
  if(!items.success||discount===null||surcharge===null||shipping===null||items.data.some(item=>item.quantity!==Number(item.quantity.toFixed(4))))
    return {error:'Itens ou valores inválidos.'};
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager','operator'].includes(membership.role))return {error:'Sem permissão para criar pedidos.'};
  if(editing&&!manager(membership.role))return {error:'Edição exige perfil de gestão.'};
  const params={p_company_id:v.company_id,p_branch_id:v.branch_id,
    p_customer_id:v.customer_id,p_delivery_due:v.delivery_due,p_items:items.data,p_discount_cents:discount,
    p_surcharge_cents:surcharge,p_shipping_cents:shipping,p_notes:v.notes,
    p_seller_id:v.seller_id||null,p_payment_terms:v.payment_terms,p_delivery_terms:v.delivery_terms};
  const {data,error}='document_id' in v&&'expected_updated_at' in v
    ?await supabase.rpc('revise_pending_order',{...params,p_order_id:v.document_id,p_expected_updated_at:v.expected_updated_at})
    :await supabase.rpc('create_direct_order',{...params,p_request_key:v.request_key});
  if(error){
    if(error.message.includes('order changed'))return {error:'O pedido mudou ou já foi confirmado. Recarregue antes de editar.'};
    if(error.message.includes('customer unavailable'))return {error:'Cliente indisponível.'};
    if(error.message.includes('product unavailable'))return {error:'Produto indisponível.'};
    if(error.message.includes('assigned seller required'))return {error:'Mantenha o vendedor vinculado ao operador do pedido.'};
    return {error:'Não foi possível salvar o pedido. Confira prazo, vendedor e valores.'};
  }
  if(editing)revalidatePath(`/app/${v.company_id}/${v.branch_id}/orders/${data}`);
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/orders`);
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/commercial`);
  return {id:String(data)};
}

export async function createQuote(_previous:QuoteState,form:FormData):Promise<QuoteState>{
  const parsed=quoteInput.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira cliente, validade, produtos e valores.'};
  const v=parsed.data,items=parseItems(v.items);
  const discount=parseMoney(v.discount),surcharge=parseMoney(v.surcharge),shipping=parseMoney(v.shipping);
  if(!items.success||discount===null||surcharge===null||shipping===null||items.data.some(item=>item.quantity!==Number(item.quantity.toFixed(4))))
    return {error:'Itens ou valores inválidos.'};
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager','operator'].includes(membership.role))return {error:'Sem permissão para criar orçamentos.'};
  const {data,error}=await supabase.rpc('create_quote_with_delivery',{p_company_id:v.company_id,p_branch_id:v.branch_id,
    p_customer_id:v.customer_id,p_valid_until:v.valid_until,p_items:items.data,p_discount_cents:discount,
    p_surcharge_cents:surcharge,p_shipping_cents:shipping,p_notes:v.notes,p_request_key:v.request_key,p_seller_id:v.seller_id||null,
    p_payment_terms:v.payment_terms,p_delivery_terms:v.delivery_terms});
  if(error)return {error:error.message.includes('customer unavailable')?'Cliente indisponível.':error.message.includes('product unavailable')?'Produto indisponível.':'Não foi possível criar o orçamento. Confira os dados.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/quotes`);
  return {id:String(data)};
}

export async function reviseQuote(_previous:QuoteState,form:FormData):Promise<QuoteState>{
  const parsed=quoteInput.extend({document_id:id,expected_updated_at:z.iso.datetime({offset:true})}).safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira cliente, validade, produtos e valores.'};
  const v=parsed.data,items=parseItems(v.items);
  const discount=parseMoney(v.discount),surcharge=parseMoney(v.surcharge),shipping=parseMoney(v.shipping);
  if(!items.success||discount===null||surcharge===null||shipping===null||items.data.some(item=>item.quantity!==Number(item.quantity.toFixed(4))))
    return {error:'Itens ou valores inválidos.'};
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!manager(membership.role))return {error:'Edição exige perfil de gestão.'};
  const {data,error}=await supabase.rpc('revise_quote_with_delivery',{p_quote_id:v.document_id,p_expected_updated_at:v.expected_updated_at,
    p_customer_id:v.customer_id,p_valid_until:v.valid_until,p_items:items.data,p_discount_cents:discount,
    p_surcharge_cents:surcharge,p_shipping_cents:shipping,p_notes:v.notes,p_seller_id:v.seller_id||null,
    p_payment_terms:v.payment_terms,p_delivery_terms:v.delivery_terms});
  if(error)return {error:error.message.includes('quote changed')?'O orçamento foi alterado. Recarregue antes de editar.':'Não foi possível editar o orçamento. Confira produtos e valores.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/quotes`);
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/quotes/${v.document_id}`);
  return {id:String(data)};
}

export async function duplicateQuote(form:FormData){
  const parsed=scope.extend({document_id:id,request_key:id}).safeParse(Object.fromEntries(form));
  if(!parsed.success)throw new Error('Orçamento inválido.');
  const v=parsed.data,{supabase,membership,user}=await getScope(parsed.data.company_id,parsed.data.branch_id);
  if(!['owner','admin','manager','operator'].includes(membership.role))throw new Error('Sem permissão para duplicar.');
  if(membership.role==='operator'){
    const original=await supabase.from('commercial_documents').select('created_by').eq('company_id',v.company_id).eq('branch_id',v.branch_id).eq('id',v.document_id).eq('kind','quote').maybeSingle();
    if(original.error||original.data?.created_by!==user.id)throw new Error('Orçamento indisponível para duplicação.');
  }
  const {data,error}=await supabase.rpc('duplicate_quote_with_delivery',{p_quote_id:v.document_id,p_request_key:v.request_key});
  if(error)throw new Error('Não foi possível duplicar. Confira cliente e produtos ativos.');
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/quotes`);
  redirect(`/app/${v.company_id}/${v.branch_id}/quotes/${data}`);
}

const confirmation = scope.extend({
  document_id: id, expected_updated_at: z.iso.datetime({offset:true}),
});
const saleConfirmation = confirmation.extend({session_id:id});

function notice(message:string) {
  if(message.includes('commercial document changed')) return 'changed';
  if(message.includes('quote already converted')) return 'order';
  if(message.includes('product prices changed')) return 'prices';
  if(message.includes('insufficient stock')||message.includes('expired stock')) return 'stock';
  if(message.includes('cash session unavailable')) return 'session';
  if(message.includes('quote unavailable')) return 'date';
  return 'unavailable';
}

async function applyConfirmation(
  v:z.infer<typeof confirmation> & {session_id?:string;delivery_due?:string},
  kind:'quote'|'order', action:string,
) {
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!manager(membership.role)) throw new Error('A operação exige perfil de gestão.');
  const base=`/app/${v.company_id}/${v.branch_id}`;
  const detail=`${base}/${kind}s/${v.document_id}`;
  const {data,error}=await supabase.rpc('manage_commercial_document',{
    p_company_id:v.company_id,p_branch_id:v.branch_id,p_document_id:v.document_id,p_kind:kind,
    p_expected_updated_at:v.expected_updated_at,p_action:action,
    p_session_id:v.session_id??null,p_delivery_due:v.delivery_due??null,
  });
  revalidatePath(detail);
  if(error) redirect(`${detail}?notice=${notice(error.message)}`);
  revalidatePath(`${base}/${kind}s`);
  if(action==='sell'){
    for(const page of ['orders','pos','stock','finance']) revalidatePath(`${base}/${page}`);
    revalidatePath(base);
    redirect(`${base}/pos/sales/${data}`);
  }
  if(action==='order'){
    revalidatePath(`${base}/orders`);
    redirect(`${base}/orders/${data}`);
  }
  redirect(detail);
}

export async function transitionQuote(form:FormData){
  const parsed=confirmation.extend({status:z.enum(['sent','approved','rejected','cancelled','expired'])}).safeParse(Object.fromEntries(form));
  if(!parsed.success) throw new Error('Transição inválida.');
  await applyConfirmation(parsed.data,'quote',parsed.data.status);
}

export async function convertQuote(form:FormData){
  const parsed=confirmation.extend({delivery_due:z.iso.date()}).safeParse(Object.fromEntries(form));
  if(!parsed.success) throw new Error('Informe um prazo válido.');
  await applyConfirmation(parsed.data,'quote','order');
}

export async function convertQuoteToCashSale(form:FormData){
  const parsed=saleConfirmation.safeParse(Object.fromEntries(form));
  if(!parsed.success) throw new Error('Confira o orçamento e selecione um caixa aberto.');
  await applyConfirmation(parsed.data,'quote','sell');
}

export async function transitionOrder(form:FormData){
  const parsed=confirmation.extend({status:z.enum(['confirmed','picking','ready','delivered','cancelled'])}).safeParse(Object.fromEntries(form));
  if(!parsed.success) throw new Error('Transição inválida.');
  await applyConfirmation(parsed.data,'order',parsed.data.status);
}

export async function convertOrderToSale(form:FormData){
  const parsed=saleConfirmation.safeParse(Object.fromEntries(form));
  if(!parsed.success) throw new Error('Confira o pedido e selecione um caixa aberto.');
  await applyConfirmation(parsed.data,'order','sell');
}
