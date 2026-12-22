'use server';

import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import type {Receipt} from '@/lib/desk';
import type {FinanceData} from '@/lib/finance-desk';

const scope=z.object({co:z.uuid(),br:z.uuid()});
const cents=z.int().min(0).max(99999999999);
const kind=z.enum(['income','expense']);
const date=z.iso.date().refine(s=>s>='1900-01-01'&&s<='2200-12-31');
const text=(min:number,max:number)=>z.string().trim().min(min).max(max);
const reason=text(5,250),parts=z.int().min(1).max(48);
const open={entry:z.uuid(),expected:cents.positive(),prior:z.iso.date().nullable()};
const inputs={
  create:z.object({rows:z.array(z.object({kind,description:text(3,200),amount:cents.positive(),parts,due:date,party:text(0,160),category:text(0,80)})).min(1).max(150)}),
  settle:z.object({kind,account:z.uuid(),rows:z.array(z.object({id:z.uuid(),expected:cents.positive(),amount:cents.positive(),due:z.iso.date().nullable()})).min(1).max(150)}),
  due:z.object({...open,due:date}),
  renegotiate:z.object({...open,due:date,parts,reason}),
  contact:z.object({...open,note:text(3,300),next:date.optional()}),
  document:z.object({entry:z.uuid(),mime:z.enum(['application/pdf','image/png','image/jpeg']),
    name:text(1,120).regex(/^[^/\\]+$/),content:z.string().min(20).max(699052).regex(/^[A-Za-z0-9+/]+={0,2}$/)}),
  cancel:z.object({entry:z.uuid(),amount:cents.positive(),paid:cents,reason}),
  review:z.object({session:z.uuid(),reason,variance:z.int()}),
  target:z.object({month:date,sales:cents.positive(),fixed:cents,margin:z.int().min(1).max(10000)}),
  draw:z.object({partner:text(2,120),reason:text(3,200),amount:cents.positive(),account:z.uuid()}),
  undoDraw:z.object({draw:z.uuid()}),
  account:z.object({name:text(2,80),kind:z.enum(['cash','bank'])}),
  plan:z.object({name:text(2,80),method:z.enum(['credit_card','debit_card']),rate:z.int().min(0).max(9999),
    delay:z.int().min(0).max(365),preferred:z.boolean()}),
  assign:z.object({payment:z.uuid(),plan:z.uuid()}),
  deposit:z.object({payment:z.uuid(),part:z.int().min(0).max(48),expected:z.int(),gross:z.int(),actual:z.int(),
    account:z.uuid(),reason:text(0,250)}),
};
const reasons:Record<string,string>={
  'entry changed':'O título mudou. Atualize os valores e vencimentos antes de confirmar novamente.',
  'duplicate entry':'Selecione cada título uma única vez.',
  'account unavailable':'Confira a conta e a filial escolhidas.',
  'invalid instalments':'Confira o total e as parcelas. Cada uma precisa ter pelo menos um centavo, até 500 por lote.',
  'invalid agreement':'Escolha o primeiro vencimento de hoje em diante.',
  'agreement exists':'O título possui acordo. Use a renegociação para alterar as datas.',
  'invalid document':'Use PDF, PNG ou JPEG válido. Cada título aceita até 5 arquivos.',
  'file too large':'O documento não pode ultrapassar 512 KB.',
  'cannot cancel':'Não foi possível estornar. Confira a origem, as baixas e a conciliação.',
  'owner required':'Apenas proprietário e administração podem movimentar retiradas.',
  'insufficient account':'O saldo da conta é insuficiente para essa retirada.',
  'draw not reversible':'Retirada já estornada ou conciliada.',
  'plan unavailable':'O plano é incompatível ou a venda já teve repasse.',
  'card agenda changed':'A agenda mudou. Atualize a página e confira a primeira parcela pendente.',
  'invalid deposit':'O valor recebido deve ficar entre zero e o bruto. Para estornos, confirme o débito integral.',
  'permission denied':'Seu perfil não permite esta operação na filial.',
};
export async function postFinance(input:unknown):Promise<Receipt>{
  const parsed=scope.extend({key:z.uuid(),action:z.enum(Object.keys(inputs) as [keyof typeof inputs,...(keyof typeof inputs)[]]),body:z.unknown()}).safeParse(input);
  if(!parsed.success)return {error:'Confira a operação financeira.'};
  const {co,br,key,action,body}=parsed.data;
  const args=inputs[action].safeParse(body);
  if(!args.success)return {error:'Confira as datas, os valores e os campos obrigatórios.'};
  const {supabase,membership}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Sem acesso financeiro nesta filial.'};
  const {data,error}=await supabase.rpc('finance_operation',{p_company_id:co,p_branch_id:br,p_action:action,p_payload:args.data,p_key:key});
  if(error||!data){
    const match=Object.keys(reasons).find(k=>error?.message.includes(k));
    return {error:error?.code==='23505'?'Registro duplicado. Confira o nome ou a operação anterior.':match?reasons[match]:
      'A operação não foi concluída. Confira os dados e a situação dos títulos.'};
  }
  const base=`/app/${co}/${br}`;
  for(const page of ['','/finance','/finance/control','/overview','/finance/desk'])revalidatePath(base+page);
  return {id:data.id,count:data.count,total:data.total,confirmed:data.confirmed};
}

export async function readFinanceFile(input:unknown):Promise<{name:string;mime:string;content:string}|null>{
  const parsed=scope.extend({id:z.uuid()}).safeParse(input);
  if(!parsed.success)return null;
  const {co,br,id}=parsed.data;
  const {supabase,membership}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))return null;
  const {data,error}=await supabase.rpc('read_finance_document',{p_company_id:co,p_branch_id:br,p_id:id});
  return error?null:data;
}

export async function exportFinancePage(input:unknown):Promise<FinanceData|null>{
  const parsed=scope.extend({page:z.int().min(1).max(10000),q:z.string().max(120),tab:z.enum(['entries','late','profit']),
    kind:z.enum(['all','expense','income']),view:z.string().max(20),month:date}).safeParse(input);
  if(!parsed.success)return null;
  const {co,br,...filter}=parsed.data;
  const {supabase,membership}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))return null;
  const {data,error}=await supabase.rpc('finance_console',{p_company_id:co,p_branch_id:br,p_filter:{...filter,size:500}});
  if(error||!data)return null;
  return {...data,entries:data.entries?.map((row:NonNullable<FinanceData['entries']>[number])=>({...row,contacts:[],files:[],terms:[]}))};
}
