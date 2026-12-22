'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { demoEnabled } from '@/lib/demo-enabled';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

export type PosState={error?:string;message?:string;saleId?:string};
const scope=z.object({company_id:z.uuid(),branch_id:z.uuid()});
const saleSchema=scope.extend({
  session_id:z.uuid(),mode:z.enum(['suspend','complete']),request_key:z.uuid(),
  resume_id:z.union([z.uuid(),z.literal('')]).optional(),
  customer_name:z.string().trim().max(160).default(''),
  customer_id:z.union([z.uuid(),z.literal('')]).optional(),
  seller_id:z.union([z.uuid(),z.literal('')]).optional(),
  due_at:z.union([z.iso.date(),z.literal('')]).optional(),
  discount:z.string().default('0'),surcharge:z.string().default('0'),
  items:z.string(),payments:z.string(),installments:z.coerce.number().int().min(1).max(12).default(1),
});
const itemSchema=z.array(z.object({
  product_id:z.uuid(),quantity:z.number().positive().max(999999),
  price_basis:z.literal('wholesale').optional(),unit_price_cents:z.int().nonnegative(),unit:z.string().min(1).max(40),
  discount_cents:z.number().int().nonnegative().safe(),
})).min(1).max(100);
const paymentSchema=z.array(z.object({
  method:z.enum(['cash','pix','credit_card','debit_card','on_account','voucher']),voucher_code:z.uuid().optional(),
  amount_cents:z.number().int().positive().safe(),
})).max(10);
const parseJson=(value:string):unknown=>{try{return JSON.parse(value);}catch{return null;}};

function orderPayload(v:z.infer<typeof saleSchema>,items:z.infer<typeof itemSchema>,payments:z.infer<typeof paymentSchema>,discount:number,surcharge:number){
  return {
    p_company_id:v.company_id,p_branch_id:v.branch_id,p_session_id:v.session_id,p_mode:v.mode,
    p_items:items,p_payments:payments,p_customer_id:v.customer_id||null,p_customer_name:v.customer_name||null,
    p_discount_cents:discount,p_surcharge_cents:surcharge,p_due_at:v.due_at||null,
    p_request_key:v.request_key,p_resume_id:v.resume_id||null,p_seller_id:v.seller_id||null,
  };
}

export type TenderState={id:string;reference:string;status:'pending'|'approved'|'declined'|'expired'|'cancelled';expires_at:string};
export async function simulateTender(form:FormData,action:string,id?:string):Promise<{tender?:TenderState;error?:string}>{
  if(!demoEnabled()||!['begin','approved','cancelled','expired','declined'].includes(action))
    return {error:'Simulação indisponível neste ambiente.'};
  const parsed=saleSchema.safeParse({...Object.fromEntries(form),mode:'complete'});
  if(!parsed.success)return {error:'Confira o caixa e os dados da venda.'};
  const v=parsed.data;
  const items=itemSchema.safeParse(parseJson(v.items)),payments=paymentSchema.safeParse(parseJson(v.payments));
  const discount=parseMoney(v.discount),surcharge=parseMoney(v.surcharge);
  if(!items.success||!payments.success||discount===null||surcharge===null)return {error:'Confira os itens e o valor da venda.'};
  const {supabase}=await getScope(v.company_id,v.branch_id);
  const order={...orderPayload(v,items.data,payments.data,discount,surcharge),installments:v.installments};
  const {data,error}=await supabase.rpc('demo_tender',{p_order:order,p_action:action,p_id:id||null});
  if(error||!data)return {error:error?.message.includes('installments')?'Reduza o número de parcelas.':'Confira o caixa e o pedido. Reinicie a tentativa se o carrinho mudou.'};
  return {tender:data as TenderState};
}

export async function saveSale(_previous:PosState,form:FormData):Promise<PosState>{
  const parsed=saleSchema.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira os dados da venda.'};
  const v=parsed.data;
  const items=itemSchema.safeParse(parseJson(v.items));
  const payments=paymentSchema.safeParse(parseJson(v.payments));
  const discount=parseMoney(v.discount),surcharge=parseMoney(v.surcharge);
  if(!items.success||!payments.success||discount===null||surcharge===null)
    return {error:'Itens, pagamentos ou ajustes inválidos.'};
  const electronic=v.mode==='complete'&&payments.data.some(payment=>
    ['pix','credit_card','debit_card'].includes(payment.method));
  if(electronic&&!demoEnabled())
    return {error:'Pix e cartão ainda não possuem confirmação integrada. Use dinheiro ou venda a prazo autorizada.'};
  if(items.data.some(item=>item.quantity!==Number(item.quantity.toFixed(4))))
    return {error:'Quantidade com mais de quatro casas decimais.'};
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager','operator'].includes(membership.role))
    return {error:'Seu perfil não pode registrar vendas.'};
  if(v.mode==='complete'&&payments.data.some(payment=>payment.method==='on_account')&&!v.customer_id)
    return {error:'Selecione um cliente cadastrado para venda a prazo.'};
  const saleArgs=orderPayload(v,items.data,payments.data,discount,surcharge);
  const payload=electronic?{...saleArgs,installments:v.installments}:saleArgs;
  const authId=form.get('tender_id');
  if(electronic&&!z.uuid().safeParse(authId).success)return {error:'Confirme o pagamento de demonstração antes de finalizar.'};
  const result=electronic
    ?await supabase.rpc('demo_tender',{p_order:payload,p_action:'post',p_id:authId})
    :await supabase.rpc('save_sale_with_seller',payload);
  const {error}=result;
  const data=electronic?result.data?.sale_id:result.data;
  if(electronic&&!error&&!data)return {error:'O pagamento expirou. Inicie outra simulação.'};
  if(error){
    if(error.message.includes('voucher'))return {error:'Vale-troca inválido ou sem saldo suficiente nesta filial.'};
    if(error.message.includes('tender'))return {error:'A confirmação não corresponde à venda atual. Repita a simulação.'};
    if(error.message.includes('expired stock'))return {error:'Saldo disponível insuficiente. Há unidades com validade vencida. Confira o estoque antes de vender.'};
    if(error.message.includes('insufficient stock'))return {error:'Estoque insuficiente para concluir a venda.'};
    if(error.message.includes('product price changed')||error.message.includes('product unit changed'))return {error:'O preço ou a unidade mudou. Confira o carrinho e atualize os produtos antes de finalizar.'};
    if(error.message.includes('product unavailable'))return {error:'Há um produto indisponível. Remova-o antes de finalizar.'};
    if(error.message.includes('sale customer mismatch')||error.message.includes('customer cannot change'))
      return {error:'Mantenha o cliente da venda suspensa ou inicie outra venda.'};
    if(error.message.includes('customer unavailable'))return {error:'O cadastro do cliente está indisponível. Confira a situação do cliente.'};
    if(error.message.includes('suspended sale unavailable'))return {error:'Esta venda já foi concluída ou não está mais disponível.'};
    if(error.message.includes('payments do not match'))return {error:'Os pagamentos não somam o total da venda.'};
    if(error.message.includes('cash session unavailable'))return {error:'Abra um caixa autorizado antes de vender.'};
    if(error.message.includes('seller unavailable'))return {error:'Vendedor indisponível nesta filial.'};
    if(error.message.includes('seller mismatch'))return {error:'A venda suspensa pertence a outro vendedor.'};
    if(error.message.includes('idempotency key reused'))return {error:'Esta tentativa de venda já foi utilizada. Atualize a página.'};
    if(error.message.includes('credit limit exceeded'))return {error:'Limite de crédito do cliente insuficiente.'};
    if(error.message.includes('approved discount cart changed'))
      return {error:'Os itens, preços ou ajustes mudaram após a aprovação. Confira os valores e peça a um gerente para concluir a venda ou aprovar um novo carrinho.'};
    if(error.message.includes('manager discount approval required'))return {error:'Desconto especial exige aprovação gerencial. Suspenda a venda e solicite aprovação.'};
    return {error:'Não foi possível registrar a venda. Confira os dados e tente novamente.'};
  }
  const base=`/app/${v.company_id}/${v.branch_id}`;
  revalidatePath(`${base}/pos`);revalidatePath(`${base}/stock`);revalidatePath(base);
  return {message:v.mode==='suspend'?'Venda suspensa.':'Venda registrada.',saleId:String(data)};
}

export type CashState={error?:string;message?:string};
const cashSchema=scope.extend({
  intent:z.enum(['open','supply','withdrawal','close']),
  session_id:z.union([z.uuid(),z.literal('')]).optional(),
  register_name:z.string().trim().optional(),
  amount:z.string().default('0'),
  reason:z.string().trim().optional(),
  request_key:z.union([z.uuid(),z.literal('')]).optional(),
});
export async function cashAction(_previous:CashState,form:FormData):Promise<CashState>{
  const parsed=cashSchema.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira os dados do caixa.'};
  const v=parsed.data,amount=parseMoney(v.amount);
  if(amount===null)return {error:'Valor monetário inválido.'};
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager','operator'].includes(membership.role))
    return {error:'Seu perfil não pode operar o caixa.'};
  if(['supply','withdrawal'].includes(v.intent)&&!['owner','admin','manager'].includes(membership.role))
    return {error:'Suprimento e sangria exigem perfil de gestão.'};
  let error:{message:string}|null=null;
  if(v.intent==='open'){
    if(!v.register_name||v.register_name.length<2)return {error:'Informe o nome do caixa.'};
    ({error}=await supabase.rpc('open_cash_session',{
      p_company_id:v.company_id,p_branch_id:v.branch_id,p_register_name:v.register_name,p_opening_cents:amount,
    }));
  }else if(v.intent==='close'){
    if(!v.session_id)return {error:'Selecione o caixa.'};
    ({error}=await supabase.rpc('close_cash_session',{p_session_id:v.session_id,p_counted_cents:amount}));
  }else{
    if(!v.session_id||!v.request_key||!v.reason||v.reason.length<3||amount<=0)
      return {error:'Informe caixa, valor e motivo.'};
    ({error}=await supabase.rpc('record_cash_operation',{
      p_session_id:v.session_id,p_kind:v.intent,p_amount_cents:amount,
      p_reason:v.reason,p_request_key:v.request_key,
    }));
  }
  if(error)return {error:error.message.includes('insufficient cash')?'Saldo insuficiente no caixa.':'Operação de caixa não concluída. Confira permissão, valor e situação do caixa.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/pos`);
  return {message:v.intent==='open'?'Caixa aberto.':v.intent==='close'?'Caixa fechado.':v.intent==='supply'?'Suprimento registrado.':'Sangria registrada.'};
}

export async function returnSale(_previous:PosState,form:FormData):Promise<PosState>{
  const parsed=z.object({company_id:z.uuid(),branch_id:z.uuid(),sale_id:z.uuid(),
    session_id:z.union([z.uuid(),z.literal('')]),refund_method:z.enum(['cash','pix','credit_card','debit_card','on_account','voucher']),
    refund:z.string(),reason:z.string().trim().min(5).max(200),request_key:z.uuid(),
  }).safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira os dados da devolução.'};
  const v=parsed.data,refund=parseMoney(v.refund);
  if(['pix','credit_card','debit_card'].includes(v.refund_method)&&!demoEnabled())
    return {error:'Estorno eletrônico ainda não possui confirmação integrada do provedor.'};
  if(refund===null||refund<=0)return {error:'Informe o valor devolvido.'};
  const fields=[...form.entries()].filter(([key])=>key.startsWith('quantity:'));
  if(fields.some(([,value])=>typeof value!=='string'||(value.trim()&&!/^\d{1,9}(?:[,.]\d{1,4})?$/.test(value.trim()))))
    return {error:'Informe quantidades positivas com até quatro casas decimais.'};
  const lines=fields.map(([key,value])=>({
    sale_line_id:key.slice(9),quantity:Number(String(value).replace(',','.')),
  })).filter(line=>line.quantity>0);
  if(!lines.length||lines.some(line=>!z.uuid().safeParse(line.sale_line_id).success||
    !Number.isFinite(line.quantity)||line.quantity!==Number(line.quantity.toFixed(4))))
    return {error:'Selecione quantidades válidas para devolução.'};
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'A devolução exige perfil de gestão.'};
  const scoped=await supabase.from('sales').select('id').eq('company_id',v.company_id)
    .eq('branch_id',v.branch_id).eq('id',v.sale_id).maybeSingle();
  if(scoped.error||!scoped.data)return {error:'Venda indisponível nesta filial.'};
  const {error}=await supabase.rpc('return_sale',{p_sale_id:v.sale_id,p_lines:lines,
    p_refund_method:v.refund_method,p_refund_cents:refund,p_session_id:v.session_id||null,
    p_reason:v.reason,p_request_key:v.request_key});
  if(error){
    if(error.message.includes('credit sale'))return {error:'Selecione o abatimento da conta do cliente para devolver esta venda a prazo.'};
    if(error.message.includes('open cash session'))return {error:'Selecione um caixa aberto para devolver a parte já paga.'};
    if(error.message.includes('insufficient cash'))return {error:'Saldo insuficiente no caixa selecionado.'};
    if(error.message.includes('exceeds'))return {error:'Quantidade ou valor maior que o restante da venda.'};
    return {error:'Devolução não concluída. Confira venda, caixa e valores.'};
  }
  const base=`/app/${v.company_id}/${v.branch_id}`;
  revalidatePath(`${base}/pos/sales/${v.sale_id}`);revalidatePath(`${base}/pos`);
  revalidatePath(`${base}/stock`);revalidatePath(`${base}/finance`);revalidatePath(base);
  return {message:'Devolução registrada.'};
}

export async function cancelSuspendedSale(_previous:PosState,form:FormData):Promise<PosState>{
  const parsed=z.object({company_id:z.uuid(),branch_id:z.uuid(),sale_id:z.uuid(),reason:z.string().trim().min(5).max(200)}).safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Informe uma justificativa para cancelar.'};
  const v=parsed.data,{supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Cancelamento exige perfil de gestão.'};
  const {error}=await supabase.rpc('cancel_suspended_sale',{p_sale_id:v.sale_id,p_reason:v.reason});
  if(error)return {error:'Não foi possível cancelar a venda suspensa.'};
  const base=`/app/${v.company_id}/${v.branch_id}`;
  revalidatePath(`${base}/pos/sales/${v.sale_id}`);revalidatePath(`${base}/pos`);
  return {message:'Venda suspensa cancelada.'};
}

export async function approveSaleDiscount(form:FormData):Promise<void>{
  const parsed=z.object({company_id:z.uuid(),branch_id:z.uuid(),sale_id:z.uuid()}).safeParse(Object.fromEntries(form));
  if(!parsed.success)throw new Error('Venda inválida.');
  const v=parsed.data;
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))throw new Error('Aprovação exige perfil de gestão.');
  const {data:sale,error:readError}=await supabase.from('sales').select('id')
    .eq('company_id',v.company_id).eq('branch_id',v.branch_id).eq('id',v.sale_id).maybeSingle();
  if(readError||!sale)throw new Error('Venda indisponível nesta filial.');
  const {error}=await supabase.rpc('approve_sale_discount',{p_sale_id:v.sale_id});
  if(error)throw new Error('Não foi possível aprovar o desconto. Confira o estado da venda.');
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/pos/sales/${v.sale_id}`);
}
