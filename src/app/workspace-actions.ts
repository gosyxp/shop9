'use server';

import {z} from 'zod';
import {revalidatePath} from 'next/cache';
import {getScope} from '@/lib/scope';
import {demoEnabled} from '@/lib/demo-enabled';
import type {Receipt} from '@/lib/desk';
import {postFinance} from './finance-desk-actions';

const scope=z.object({co:z.uuid(),br:z.uuid()});
const person=z.object({name:z.string().trim().min(2).max(160)});
const cents=z.int().min(0).max(99999999999);
const product=person.extend({name:z.string().trim().min(2).max(200),sku:z.string().trim().min(1).max(80),
  unit:z.string().trim().min(1).max(12),barcode:z.string().trim().max(80),cost:cents.nullable(),price:cents});

export async function registerQuick(input:unknown):Promise<Receipt>{
  const parsed=scope.extend({key:z.uuid(),action:z.enum(['product','customer','supplier','income','expense']),body:z.unknown()}).safeParse(input);
  if(!parsed.success)return {error:'Confira os dados do cadastro.'};
  const {co,br,key,action,body}=parsed.data;
  if(action==='income'||action==='expense'){
    const title=z.object({description:z.string().trim(),amount:cents.positive(),due:z.iso.date(),party:z.string().trim()}).safeParse(body);
    if(!title.success)return {error:'Confira o vencimento e o valor do título.'};
    return postFinance({co,br,key,action:'create',body:{rows:[{kind:action,parts:1,category:'',...title.data}]}});
  }
  const fields=(action==='product'?product:person).safeParse(body);
  if(!fields.success)return {error:'Confira o nome e os dados obrigatórios.'};
  const {supabase,membership}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Sem permissão para este cadastro.'};
  const {data,error}=await supabase.rpc('quick_registration',{p_company_id:co,p_branch_id:br,p_action:action,p_payload:fields.data,p_key:key});
  if(error||!data)return {error:error?.code==='23505'?'Já existe um registro com esse nome ou código. Confira na busca geral.':'Não foi possível salvar o cadastro.'};
  const base='/app/'+co+'/'+br;
  for(const path of ['','/products','/customers','/purchases','/stock/desk','/overview','/search','/commercial','/pos'])revalidatePath(base+path);
  return {id:data.id};
}

export async function startPractice(input:unknown):Promise<Receipt>{
  const parsed=scope.safeParse(input);
  if(!parsed.success||!demoEnabled())return {error:'Disponível apenas na demonstração.'};
  const {co,br}=parsed.data;
  const {supabase,membership}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Sem permissão na filial.'};
  const {data,error}=await supabase.rpc('v3_practice',{p_company_id:co,p_branch_id:br,p_create:true});
  if(error||!data?.ready)return {error:'Os exemplos não foram criados. Confira a filial de demonstração e tente de novo.'};
  revalidatePath('/app/'+co+'/'+br+'/overview');
  return {id:data.product};
}
