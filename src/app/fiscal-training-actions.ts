'use server';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {demoEnabled} from '@/lib/demo-enabled';
import {revalidatePath} from 'next/cache';

const input=z.object({company:z.uuid(),branch:z.uuid(),draft:z.uuid(),result:z.enum(['approved','rejected','contingency','cancelled']),
  note:z.string().trim().max(250),step:z.coerce.number().int().min(0).max(199),key:z.uuid()});
export type TrainingResponse={error?:string;success?:string};
export async function simulateFiscalStep(_prev:TrainingResponse,data:FormData):Promise<TrainingResponse>{
  const parsed=input.safeParse(Object.fromEntries(data));
  if(!demoEnabled()||!parsed.success)return {error:'Não foi possível validar esta simulação.'};
  const {company,branch,draft,result,note,step,key}=parsed.data;
  if(result==='cancelled'&&note.length<15)return {error:'Descreva o motivo do cancelamento em pelo menos 15 caracteres.'};
  const {supabase,membership}=await getScope(company,branch);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Perfil de gestão obrigatório.'};
  const {error}=await supabase.rpc('simulate_fiscal_step',{p_company_id:company,p_branch_id:branch,
    p_draft_id:draft,p_result:result,p_note:note,p_step:step,p_key:key});
  if(error){
    if(error.message.includes('another training'))return {error:'Esta venda já tem um exercício ativo em outro modelo. Cancele o anterior para mudar o modelo.'};
    if(error.message.includes('stale exercise'))return {error:'O exercício mudou em outra tela. Atualize antes de continuar.'};
    return {error:'Confira a venda, a etapa do exercício e a justificativa antes de tentar novamente.'};
  }
  const base=`/app/${company}/${branch}/fiscal`;
  revalidatePath(base);revalidatePath(base+'/'+draft);
  return {success:'Evento de demonstração salvo. Nenhum envio à SEFAZ.'};
}
