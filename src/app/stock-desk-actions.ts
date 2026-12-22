'use server';

import {z} from 'zod';
import {revalidatePath} from 'next/cache';
import {getScope} from '@/lib/scope';
import type {Receipt} from '@/lib/desk';
import type {ScanMatch} from '@/lib/stock-desk';

const scope=z.object({co:z.uuid(),br:z.uuid()});
const price=z.int().nonnegative().max(99999999999);
const qty=z.number().min(0).max(999999999);
const name=z.string().trim().min(2).max(160);
const lot=z.string().trim().min(1).max(64);
const part=z.object({id:z.uuid(),qty:qty.positive()});
const reason=z.string().trim().min(3).max(200);
const scanned=z.array(z.object({
  id:z.uuid().nullable(),qty:qty.positive(),cost:price.positive(),lot:lot.optional(),expires:z.iso.date().optional(),
  create_product:z.object({name:name.max(200),sku:z.string().trim().min(1).max(80),barcode:z.string().trim().max(80),
    price,unit:z.string().trim().min(1).max(12)}).optional(),
})).min(1).max(150);
const item={product:z.uuid()};
const address=z.string().trim().max(40);
const inputs={
  address:z.object({...item,aisle:address,shelf:address,slot:address}),
  supplier:z.object({name}),offer:z.object({...item,supplier:z.uuid(),price:price.positive()}),
  lot:z.object({...item,qty:qty.positive(),lot,expires:z.iso.date()}),
  loss:z.object({...item,qty:qty.positive(),reason,kind:z.enum(['loss','damage','expiry']),lotId:z.uuid().optional()}),
  reverse:z.object({movement:z.uuid()}),
  transfer:z.object({...item,qty:qty.positive(),branch:z.uuid()}),
  prices:z.object({rows:z.array(z.object({id:z.uuid(),old:price,price,cost:price.optional()})).min(1).max(500)}),
  undoPrices:z.object({operation:z.uuid()}),
  order:z.object({rows:z.array(part.extend({supplier:z.uuid(),price:price.positive()})).min(1).max(100)}),
  kit:z.object({...item,parts:z.array(part).max(60)}),
  assemble:z.object({...item,parts:z.array(part).min(1).max(60),qty:z.int().positive().max(999999),
    lot:lot.optional(),expires:z.iso.date().optional()}),
  openCount:z.object({title:name.max(120),blind:z.boolean()}),
  count:z.object({inventory:z.uuid(),rows:z.array(z.object({id:z.uuid(),line:z.uuid(),qty,first:qty.nullable(),second:qty.nullable()})).min(1).max(150)}),
  intake:z.object({rows:scanned,reason}),
  receive:z.object({rows:scanned,supplier:z.uuid(),due:z.iso.date()}),
};
const messages:Record<string,string>={
  'insufficient stock':'Saldo insuficiente. Confira os componentes e a quantidade.',
  'expired stock':'Há unidades vencidas. Confira o saldo disponível antes de continuar.',
  'insufficient lot':'O lote selecionado não tem essa quantidade.',
  'lot exceeds':'A quantidade ultrapassa o saldo ainda sem lote.',
  'destination lot date':'A filial de destino tem este lote com outra validade. Confira as duas fichas antes de expedir.',
  'lot date':'Esse número de lote já tem outra validade.',
  'lot changed':'O lote mudou. Confira o saldo atual e os movimentos.',
  'invalid lot':'Preencha o lote e sua validade.',
  'invalid kit expiry':'Identifique o lote e respeite a validade mais próxima dos componentes.',
  'invalid kit':'Selecione componentes diferentes e informe quantidades positivas.',
  'kit cycle':'A composição faria o kit depender dele mesmo.',
  'kit changed':'A composição mudou. Recarregue antes de montar.',
  'unknown kit cost':'Há um componente sem custo médio. Confira a entrada antes de montar.',
  'count changed':'Outra pessoa atualizou a contagem. Recarregue antes de contar novamente.',
  'active inventory':'Já existe uma contagem aberta nesta filial.',
  'coverage changed':'A necessidade de compra mudou. Atualize as sugestões antes de pedir.',
  'price changed':'O preço, o custo ou o histórico mudou. Recarregue para revisar os valores atuais.',
  'invalid reversal':'Esse movimento não permite estorno ou já foi desfeito.',
  'reversal leaves':'O estorno deixaria o estoque com custo incoerente. Confira os movimentos seguintes.',
  'transfer products':'O produto de destino deve ter o mesmo SKU, unidade e código de barras compatível.',
  'receipt amount':'O total do item precisa somar pelo menos um centavo.',
  'permission denied':'Acesso insuficiente nesta filial.',
  'operation key':'Operação já utilizada. Confira o histórico.',
};
export async function postStock(input:unknown):Promise<Receipt>{
  const parsed=scope.extend({key:z.uuid(),action:z.enum(Object.keys(inputs) as [keyof typeof inputs,...(keyof typeof inputs)[]]),body:z.unknown()}).safeParse(input);
  if(!parsed.success)return {error:'Verifique a filial e a operação.'};
  const {co,br,key,action,body}=parsed.data;
  const args=inputs[action].safeParse(body);
  if(!args.success)return {error:'Confira os campos obrigatórios, as datas, os valores e as quantidades.'};
  const {supabase,membership}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Sem acesso à gestão do estoque.'};
  const {data,error}=await supabase.rpc('stock_operation',{p_company_id:co,p_branch_id:br,p_action:action,p_payload:args.data,p_key:key});
  if(error||!data){
    if(error?.code==='23505')return {error:'Registro duplicado. Confira códigos, fornecedores e componentes.'};
    const match=Object.keys(messages).find(k=>error?.message.includes(k));
    return {error:match?messages[match]:'Não foi possível concluir. Confira os itens e atualize a página antes de tentar outra vez.'};
  }
  const base=`/app/${co}/${br}`;
  for(const page of ['','/stock','/stock/inventory','/stock/movements','/stock/transfers','/products','/purchases',
    '/purchases/coverage','/finance','/finance/desk','/overview','/stock/desk'])revalidatePath(base+page);
  return {count:data.count,total:data.total,id:data.id,reference:data.reference??undefined};
}
export async function scanStock(input:unknown):Promise<{items:ScanMatch[];error?:string}>{
  const parsed=scope.extend({q:z.string().trim().min(1).max(120),inventory:z.uuid().nullable()}).safeParse(input);
  if(!parsed.success)return {items:[],error:'Informe nome, SKU ou código de barras.'};
  const {co,br,q,inventory}=parsed.data;
  const {supabase,membership}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))return {items:[],error:'Sem acesso à leitura.'};
  const {data,error}=await supabase.rpc('stock_scan',{p_company_id:co,p_branch_id:br,p_query:q,p_count:inventory});
  if(error||!data)return {items:[],error:'Confira se a contagem ainda está aberta e tente novamente.'};
  return {items:data as ScanMatch[]};
}

export async function exportStockPage(input:unknown){
  const parsed=scope.extend({page:z.int().min(1).max(10000),q:z.string().max(120),view:z.string().max(20),
    category:z.union([z.uuid(),z.literal('')]),supplier:z.union([z.uuid(),z.literal('')]),sort:z.string().max(10)}).safeParse(input);
  if(!parsed.success)return null;
  const {co,br,...filter}=parsed.data;
  const {supabase,membership}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))return null;
  const {data,error}=await supabase.rpc('stock_console',{p_company_id:co,p_branch_id:br,p_filter:{...filter,size:500}});
  if(error||!data)return null;
  return {items:data.items as import('@/lib/stock-desk').StockItem[],count:Number(data.count)};
}
