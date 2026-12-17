'use server';
import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {demoEnabled} from '@/lib/demo-enabled';
import {getScope} from '@/lib/scope';
import {channelSchema,type ChannelOrder} from '@/lib/channel-order';

const id=z.uuid(),weight=z.coerce.number().nonnegative().max(9999999).refine(n=>Number(n.toFixed(3))===n);
const shipment=z.object({
  carrier:id,packages:z.coerce.number().int().min(1).max(9999),gross:weight,net:weight,eta:z.iso.date(),
  tracking:z.string().trim().max(80),destination:z.string().trim().min(3).max(200),note:z.string().trim().max(180),
  state:z.enum(['planned','shipped','delivered','returned']),payer:z.enum(['store','customer','third_party']),
  key:id,step:z.coerce.number().int().min(0),
}).refine(x=>x.gross>0&&x.net<=x.gross&&(x.state!=='returned'||x.note.length>=4));
const carrier=z.object({name:z.string().trim().min(2).max(100),contact:z.string().trim().max(100)});
export type DispatchResponse={error?:string;message?:string;id?:string};
const manager=(role:string)=>['owner','admin','manager'].includes(role);
export async function saveCarrier(company:string,branch:string,form:FormData):Promise<DispatchResponse>{
  const data=carrier.safeParse(Object.fromEntries(form));
  if(!data.success)return {error:'Informe o nome da transportadora e confira o contato.'};
  const {supabase,membership}=await getScope(company,branch);
  if(!manager(membership.role))return {error:'Acesso restrito à gestão.'};
  const {name,contact}=data.data;
  const result=await supabase.rpc('register_carrier',{p_company_id:company,p_branch_id:branch,p_name:name,p_contact:contact});
  if(result.error)return {error:result.error.code==='23505'?'Esta transportadora já existe.':'Confira o cadastro da transportadora.'};
  revalidatePath(`/app/${company}/${branch}/orders/channels`);
  return {message:'Transportadora cadastrada.',id:result.data};
}
export async function saveDispatch(company:string,branch:string,order:string,updated:string,form:FormData):Promise<DispatchResponse>{
  const parsed=shipment.safeParse(Object.fromEntries(form));
  if(!parsed.success||!id.safeParse(order).success||!z.iso.datetime({offset:true}).safeParse(updated).success)
    return {error:'Confira a data, os volumes, o peso bruto e o peso líquido. Em caso de retorno, descreva o motivo.'};
  const {supabase,membership}=await getScope(company,branch);
  if(!manager(membership.role))return {error:'Acesso restrito à gestão.'};
  const {error}=await supabase.rpc('save_order_dispatch',{p_company_id:company,p_branch_id:branch,p_order_id:order,p_expected:updated,p_data:parsed.data});
  if(error)return {error:error.message.includes('stale')?'O pedido ou a expedição mudou em outra tela. Atualize antes de continuar.':
    'Confira a etapa do pedido, o cadastro da transportadora e os dados da expedição.'};
  const base=`/app/${company}/${branch}/orders`;
  revalidatePath(base);revalidatePath(base+'/channels');revalidatePath(base+'/'+order);
  return {message:'Histórico da entrega atualizado.'};
}
export async function importChannelOrder(company:string,branch:string,customer:string,order:ChannelOrder):Promise<DispatchResponse>{
  const data=channelSchema.safeParse(order);
  if(!demoEnabled()||!data.success||!id.safeParse(customer).success)return {error:'Confira o pedido de teste e o cliente escolhido.'};
  const {supabase,membership}=await getScope(company,branch);
  if(!manager(membership.role))return {error:'Acesso restrito à gestão.'};
  const response=await supabase.rpc('import_training_order',{p_company_id:company,p_branch_id:branch,p_customer_id:customer,p_payload:data.data});
  if(response.error){
    const reason=response.error.message;
    if(reason.includes('mismatch'))return {error:'Esse número do canal já existe com conteúdo ou cliente diferente.'};
    if(reason.includes('stock or subtotal'))return {error:'A quantidade supera o estoque atual ou o item ficou abaixo de um centavo. Confira o catálogo da filial.'};
    if(reason.includes('unknown SKU'))return {error:'SKU ausente, inativo ou sem preço nesta filial.'};
    if(reason.includes('price changed'))return {error:'O preço informado difere do catálogo ou a quantidade não é válida para a unidade.'};
    if(reason.includes('delivery date'))return {error:'Escolha uma entrega de hoje até os próximos dois anos.'};
    return {error:'O pedido não foi importado. Confira o arquivo e o cliente.'};
  }
  const base=`/app/${company}/${branch}/orders`;
  revalidatePath(base);revalidatePath(base+'/channels');
  return {message:'Pedido localizado no sistema.',id:response.data};
}
