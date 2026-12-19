'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

export type StockState={error?:string;message?:string};
const scopeSchema=z.object({company_id:z.uuid(),branch_id:z.uuid()});
export async function recordMovement(_state:StockState,form:FormData):Promise<StockState>{
  const parsed=scopeSchema.extend({product_id:z.uuid(),location_id:z.uuid(),kind:z.enum(['opening','return','adjustment_in','adjustment_out','loss','damage','expiry','internal_use','production']),quantity:z.coerce.number().positive(),reason:z.string().trim().min(3).max(500),unit_cost:z.string().optional()}).safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira produto, local, quantidade e motivo.'};
  const v=parsed.data;
  if(v.quantity!==Number(v.quantity.toFixed(4)))return {error:'A quantidade aceita até quatro casas decimais.'};
  const cost=v.unit_cost?parseMoney(v.unit_cost):null;
  if(v.unit_cost&&cost===null)return {error:'Custo unitário inválido.'};
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Seu perfil não pode movimentar estoque.'};
  const negative=['adjustment_out','loss','damage','expiry','internal_use'].includes(v.kind);
  const {error}=await supabase.rpc('record_stock_movement',{p_company_id:v.company_id,p_branch_id:v.branch_id,p_location_id:v.location_id,p_product_id:v.product_id,p_kind:v.kind,p_quantity:negative?-v.quantity:v.quantity,p_unit_cost_cents:cost,p_reason:v.reason,p_source_document:null,p_correlation_id:crypto.randomUUID()});
  if(error)return {error:error.message.includes('insufficient stock')?'Saldo insuficiente.':'Não foi possível registrar a movimentação. Verifique permissão e dados.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/stock`);
  return {message:'Movimentação registrada no livro de estoque.'};
}

export async function reverseMovement(form:FormData){
  const p=scopeSchema.extend({movement_id:z.uuid()}).parse(Object.fromEntries(form));
  const {supabase,membership}=await getScope(p.company_id,p.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))throw new Error('Permissão insuficiente.');
  const {data:old,error:readError}=await supabase.from('stock_movements').select('id,product_id,location_id,quantity_delta,kind').eq('company_id',p.company_id).eq('branch_id',p.branch_id).eq('id',p.movement_id).single();
  if(readError||!old||['purchase','sale','return','transfer_in','transfer_out','reversal'].includes(old.kind))throw new Error('Estorno indisponível para movimento comercial.');
  const {error}=await supabase.rpc('record_stock_movement',{p_company_id:p.company_id,p_branch_id:p.branch_id,p_location_id:old.location_id,p_product_id:old.product_id,p_kind:'reversal',p_quantity:-Number(old.quantity_delta),p_unit_cost_cents:null,p_reason:`Estorno de ${old.id}`,p_source_document:null,p_correlation_id:crypto.randomUUID(),p_reversal_of:old.id});
  const path=`/app/${p.company_id}/${p.branch_id}/stock`;
  if(error)redirect(`${path}/movements?notice=reversal`);
  revalidatePath(path);
  revalidatePath(`${path}/movements`);
}

const inventoryScope=scopeSchema.extend({count_id:z.uuid()});
const inventoryInput=z.discriminatedUnion('intent',[
  scopeSchema.extend({intent:z.literal('open'),title:z.string().trim().min(2).max(120),blind:z.string().optional()}),
  inventoryScope.extend({intent:z.literal('count'),line_id:z.uuid(),second:z.enum(['true','false']),
    quantity:z.string().trim().regex(/^\d{1,14}([.,]\d{1,4})?$/)}),
  inventoryScope.extend({intent:z.literal('approve')}),
  inventoryScope.extend({intent:z.enum(['cancel','reopen']),reason:z.string().trim().min(3).max(500)}),
]);

export async function inventoryAction(_previous:StockState,form:FormData):Promise<StockState>{
  const parsed=inventoryInput.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira os campos. Use até quatro casas decimais para quantidades.'};
  const p=parsed.data;
  const {supabase,membership}=await getScope(p.company_id,p.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Somente a gestão pode alterar o inventário.'};
  const scope={p_company_id:p.company_id,p_branch_id:p.branch_id};
  const path=`/app/${p.company_id}/${p.branch_id}/stock`;
  if(p.intent==='open'){
    const {error}=await supabase.rpc('open_inventory',{...scope,p_title:p.title,p_blind:p.blind==='on'});
    if(error)return {error:error.message.includes('active inventory')?'Já há uma contagem aberta. Atualize a página.':'Não foi possível abrir o inventário.'};
  }else{
    const current=await supabase.from('inventory_counts').select('status')
      .eq('company_id',p.company_id).eq('branch_id',p.branch_id).eq('id',p.count_id).maybeSingle();
    if(current.error||!['open','review'].includes(current.data?.status))
      return {error:'Contagem indisponível nesta filial. Atualize a página.'};
    if(p.intent==='count'){
      const {error}=await supabase.rpc('count_inventory_line',{p_count_id:p.count_id,p_line_id:p.line_id,
        p_quantity:p.quantity.replace(',','.'),p_second:p.second==='true'});
      if(error)return {error:'Não foi possível salvar. Confira o valor e se a contagem continua aberta.'};
    }else if(p.intent==='approve'){
      const {error}=await supabase.rpc('approve_inventory',{p_count_id:p.count_id});
      if(error?.message.includes('stock changed'))return {error:'O estoque mudou durante a conferência. Cancele e reabra para atualizar os saldos antes de contar novamente.'};
      if(error?.message.includes('unfinished count'))return {error:'Faltam itens da primeira contagem. Confira todas as páginas.'};
      if(error)return {error:'Não foi possível aprovar o inventário. Atualize a página e confira os itens.'};
      revalidatePath(path);
      revalidatePath(`${path}/movements`);
    }else{
      const {error}=await supabase.rpc('cancel_inventory',{...scope,p_count_id:p.count_id,p_reason:p.reason,p_reopen:p.intent==='reopen'});
      if(error)return {error:'Não foi possível cancelar a contagem. Confira a situação no histórico.'};
    }
  }
  revalidatePath(`${path}/inventory`);
  return {message:p.intent==='count'?'Contagem salva.':'Inventário atualizado.'};
}

export async function requestTransfer(form:FormData){
  const [from_product_id,to_product_id]=String(form.get('pair')??'').split('/');
  const p=scopeSchema.extend({to_branch_id:z.uuid(),from_product_id:z.uuid(),to_product_id:z.uuid(),quantity:z.coerce.number().positive()})
    .parse({...Object.fromEntries(form),from_product_id,to_product_id});
  const {supabase,membership}=await getScope(p.company_id,p.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))throw new Error('Permissão insuficiente.');
  const {error}=await supabase.rpc('request_stock_transfer',{p_company_id:p.company_id,p_from_branch:p.branch_id,p_to_branch:p.to_branch_id,p_from_product:p.from_product_id,p_to_product:p.to_product_id,p_quantity:p.quantity});
  if(error)redirect(`/app/${p.company_id}/${p.branch_id}/stock/transfers?notice=request`);
  revalidatePath(`/app/${p.company_id}/${p.branch_id}/stock/transfers`);
}
export async function advanceTransfer(form:FormData){
  const p=scopeSchema.extend({transfer_id:z.uuid(),action:z.enum(['approve','pick','ship','receive','complete','cancel'])}).parse(Object.fromEntries(form));
  const {supabase,membership}=await getScope(p.company_id,p.branch_id);
  if(!['owner','admin','manager'].includes(membership.role))throw new Error('Permissão insuficiente.');
  const side=['receive','complete'].includes(p.action)?'to_branch_id':'from_branch_id';
  const transfer=await supabase.from('stock_transfers').select('id').eq('company_id',p.company_id)
    .eq(side,p.branch_id).eq('id',p.transfer_id).maybeSingle();
  if(transfer.error||!transfer.data)redirect(`/app/${p.company_id}/${p.branch_id}/stock/transfers?notice=advance`);
  const {error}=await supabase.rpc('advance_stock_transfer',{p_id:p.transfer_id,p_action:p.action});
  if(error)redirect(`/app/${p.company_id}/${p.branch_id}/stock/transfers?notice=${error.message.includes('lot date')?'lot':'advance'}`);
  revalidatePath(`/app/${p.company_id}/${p.branch_id}/stock`);
  revalidatePath(`/app/${p.company_id}/${p.branch_id}/stock/transfers`);
}
