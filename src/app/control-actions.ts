'use server';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {revalidatePath} from 'next/cache';
import {demoEnabled} from '@/lib/demo-enabled';

const id=z.uuid(), date=z.iso.date(),cents=z.int().safe();
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('exercise'),key:id}),
  z.object({action:z.literal('dimension'),kind:z.enum(['center','expense','income']),code:z.string().trim().max(20).regex(/^[a-z0-9][a-z0-9.-]*$/i),name:z.string().trim().min(2).max(80)}),
  z.object({action:z.literal('classify'),entry:id,center:id.nullable(),plan:id.nullable()}),
  z.object({action:z.literal('commission'),seller:id,month:date,amount:cents,due:date,key:id}),
  z.object({action:z.literal('bank'),account:id,rows:z.array(z.object({transaction_id:id,date,amount:cents,
    reference:z.string().trim().min(4).max(120),request:id})).min(1).max(250)}),
  z.object({action:z.enum(['issue','cancel','settle']),entry:id,slip:id.nullable(),account:id.nullable(),amount:cents,key:id}),
  z.object({action:z.literal('batch'),account:id,rows:z.array(z.object({id,entry_id:id,reference:z.string().max(64),
    due_at:date,amount_cents:z.coerce.number().int().positive(),key:id})).min(1).max(250)}),
]);
export type ControlCommand=z.infer<typeof command>;
export async function controlAction(companyId:string,branchId:string,input:ControlCommand){
  const result=command.safeParse(input);
  if(!result.success)return {error:'Confira os dados e os campos obrigatórios do lançamento.'};
  const v=result.data;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'É necessário um perfil de gestão.'};
  const scope={p_company_id:companyId,p_branch_id:branchId};
  const execute=async()=>{
    switch(v.action){
      case 'exercise':return supabase.rpc('prepare_finance_exercise',{...scope,p_key:v.key});
      case 'dimension':case 'classify':return supabase.rpc('configure_ledger',{...scope,p_data:v});
      case 'commission':return supabase.rpc('book_commission',{...scope,p_seller_id:v.seller,p_month:v.month,p_amount:v.amount,p_due:v.due,p_request_key:v.key});
      case 'bank':return supabase.rpc('match_bank_statement',{...scope,p_account_id:v.account,p_rows:v.rows});
      case 'batch':return supabase.rpc('demo_collection_batch',{...scope,p_account:v.account,p_items:v.rows});
      default:return supabase.rpc('demo_collection',{...scope,p_action:v.action,p_entry:v.entry,p_slip:v.slip,p_account:v.account,p_amount:v.amount,p_key:v.key});
    }
  };
  if(['exercise','issue','settle','cancel','batch'].includes(v.action)&&!demoEnabled())return {error:'Boletos reais exigem convênio bancário homologado.'};
  const {error}=await execute();
  if(error){
    const reason=error.message;
    if(reason.includes('commission changed'))return {error:'A comissão mudou ou já foi lançada. Atualize a página.'};
    if(reason.includes('duplicate dimension'))return {error:'O código já existe nesse grupo.'};
    if(reason.includes('statement reference'))return {error:'Uma referência já foi usada nesta conta. Nenhum novo vínculo foi gravado.'};
    if(reason.includes('slip'))return {error:'Confira o valor em aberto, o vencimento e o estado da cobrança. Atualize a lista antes de repetir.'};
    return {error:'Não foi possível confirmar a operação. Confira a filial, os valores e possíveis duplicidades.'};
  }
  const base=`/app/${companyId}/${branchId}`;
  revalidatePath(base+'/finance/control');revalidatePath(base+'/finance');revalidatePath(base+'/salespeople');
  return {message:({exercise:'Exemplo criado no Banco Escola. Confira Boletos e Conciliar extrato.',dimension:'Cadastro salvo.',classify:'Classificação atualizada.',commission:'Lançamento criado. Confira a conta na tesouraria.',
    bank:'Conciliação registrada.',issue:'Boleto fictício gerado.',cancel:'Boleto cancelado. A conta continua em aberto.',
    settle:'Baixa simulada registrada na conta bancária.',batch:'Retorno de teste processado.'})[v.action]};
}
