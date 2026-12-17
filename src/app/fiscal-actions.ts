'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { validateFiscalXsd } from '@/lib/fiscal-xsd';

export type FiscalActionState={error?:string;success?:string};
export type FiscalXsdState={error?:string;valid?:boolean;issues?:string[];package?:string};
const scope=z.object({company_id:z.uuid(),branch_id:z.uuid()});
const str=(value:FormDataEntryValue|null)=>typeof value==='string'?value.trim():'';
const optional=(value:FormDataEntryValue|null)=>str(value)||null;
const canManage=(role:string)=>['owner','admin','manager'].includes(role);

export async function validateFiscalXml(_previous:FiscalXsdState,form:FormData):Promise<FiscalXsdState>{
  const parsed=scope.extend({kind:z.enum(['55','65','event']),event_code:z.string().optional()}).safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Empresa, filial ou tipo de documento inválido.'};
  const file=form.get('file');
  if(!(file instanceof File)||file.size<100||file.size>1048576||!file.name.toLowerCase().endsWith('.xml'))
    return {error:'Selecione um XML de até 1 MB.'};
  const v=parsed.data,{membership}=await getScope(v.company_id,v.branch_id);
  if(!canManage(membership.role))return {error:'Validação fiscal exige perfil de gestão.'};
  try{
    const xml=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
    const result=await validateFiscalXsd(v.kind==='event'?'EventDetail':'NFe',xml,
      v.kind==='event'?v.event_code:undefined,v.kind==='event'?undefined:v.kind);
    return {valid:result.valid,issues:result.issues.slice(0,12),package:result.package};
  }catch(error){return {error:error instanceof Error?error.message:'XML ou XSD inválido.'};}
}

export async function saveFiscalSettings(_previous:FiscalActionState,form:FormData):Promise<FiscalActionState>{
  const parsed=scope.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Empresa ou filial inválida.'};
  const v=parsed.data,{supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!canManage(membership.role))return {error:'Cadastro fiscal exige perfil de gestão.'};
  const legalName=str(form.get('legal_name'));
  if(legalName.length<2||legalName.length>160)return {error:'Informe a razão social.'};
  const {error}=await supabase.rpc('save_fiscal_establishment',{
    p_company_id:v.company_id,p_branch_id:v.branch_id,p_legal_name:legalName,
    p_cnpj:optional(form.get('cnpj')),p_state_registration:optional(form.get('state_registration')),
    p_tax_regime:optional(form.get('tax_regime')),p_uf:optional(form.get('uf')),
    p_city_ibge:optional(form.get('city_ibge')),p_postal_code:optional(form.get('postal_code')),
    p_street:optional(form.get('street')),p_street_number:optional(form.get('street_number'))});
  if(error)return {error:'Cadastro fiscal recusado. Confira CNPJ ou CPF, município, UF e CEP.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/fiscal`);
  return {success:'Cadastro fiscal sintético salvo para esta filial.'};
}

export async function saveFiscalProfile(_previous:FiscalActionState,form:FormData):Promise<FiscalActionState>{
  const parsed=scope.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Empresa ou filial inválida.'};
  const v=parsed.data,{supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!canManage(membership.role))return {error:'Perfil fiscal exige perfil de gestão.'};
  const id=optional(form.get('id'));
  if(id&&!z.uuid().safeParse(id).success)return {error:'Perfil inválido.'};
  const effectiveFrom=str(form.get('effective_from'));
  if(!z.iso.date().safeParse(effectiveFrom).success)return {error:'Informe início de vigência válido.'};
  const effectiveUntil=optional(form.get('effective_until'));
  if(effectiveUntil&&!z.iso.date().safeParse(effectiveUntil).success)return {error:'Fim de vigência inválido.'};
  const {error}=await supabase.rpc('save_fiscal_tax_profile',{
    p_company_id:v.company_id,p_branch_id:v.branch_id,p_id:id,p_name:str(form.get('name')),
    p_operation:str(form.get('operation')),p_cfop:optional(form.get('cfop')),
    p_effective_from:effectiveFrom,p_effective_until:effectiveUntil,
    p_legal_basis:str(form.get('legal_basis')),p_notes:str(form.get('notes'))});
  if(error)return {error:'Perfil não foi salvo. Confira operação, CFOP e vigência.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/fiscal`);
  return {success:'Perfil salvo como configuração pendente de revisão contábil.'};
}

export async function saveFiscalProduct(_previous:FiscalActionState,form:FormData):Promise<FiscalActionState>{
  const parsed=scope.extend({product_id:z.uuid()}).safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Produto ou filial inválidos.'};
  const v=parsed.data,{supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!canManage(membership.role))return {error:'Tributação de produto exige perfil de gestão.'};
  const profile=optional(form.get('profile_id'));
  if(profile&&!z.uuid().safeParse(profile).success)return {error:'Perfil inválido.'};
  const conversion=optional(form.get('unit_conversion'));
  if(conversion&&(!/^\d+(?:[.,]\d{1,6})?$/.test(conversion)||Number(conversion.replace(',','.'))<=0))
    return {error:'Conversão de unidade inválida.'};
  const {error}=await supabase.rpc('save_fiscal_product',{
    p_company_id:v.company_id,p_branch_id:v.branch_id,p_product_id:v.product_id,
    p_ncm:optional(form.get('ncm')),p_cest:optional(form.get('cest')),
    p_origin:optional(form.get('origin')),p_gtin:optional(form.get('gtin')),
    p_commercial_unit:optional(form.get('commercial_unit')),p_taxable_unit:optional(form.get('taxable_unit')),
    p_unit_conversion:conversion?Number(conversion.replace(',','.')):null,p_profile_id:profile});
  if(error)return {error:'Dados fiscais não foram salvos. Confira NCM, CEST, origem e perfil da filial.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/fiscal`);
  return {success:'Dados fiscais do produto salvos para revisão.'};
}

export async function createFiscalDraft(form:FormData):Promise<void>{
  const parsed=scope.extend({sale_id:z.uuid(),model:z.enum(['55','65'])}).safeParse(Object.fromEntries(form));
  if(!parsed.success)throw new Error('Venda ou modelo inválido.');
  const v=parsed.data,{supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!canManage(membership.role))throw new Error('Permissão fiscal negada.');
  const {data,error}=await supabase.rpc('create_fiscal_draft_from_sale',{
    p_company_id:v.company_id,p_branch_id:v.branch_id,p_sale_id:v.sale_id,p_model:v.model});
  if(error||!data)throw new Error('Não foi possível criar o rascunho fiscal. Confira a venda.');
  revalidatePath(`/app/${v.company_id}/${v.branch_id}/fiscal`);
  redirect(`/app/${v.company_id}/${v.branch_id}/fiscal/${data}`);
}

export async function reserveSyntheticFiscalNumber(_previous:FiscalActionState,form:FormData):Promise<FiscalActionState>{
 const parsed=scope.extend({draft_id:z.uuid(),series:z.coerce.number().int().min(1).max(999)}).safeParse(Object.fromEntries(form));
 if(!parsed.success)return {error:'Documento ou série inválidos.'};
 const v=parsed.data,{supabase,membership}=await getScope(v.company_id,v.branch_id);
 if(!canManage(membership.role))return {error:'Numeração exige perfil de gestão.'};
 const {data,error}=await supabase.rpc('reserve_synthetic_fiscal_number',{
  p_company_id:v.company_id,p_branch_id:v.branch_id,p_draft_id:v.draft_id,p_series:v.series});
 if(error||typeof data!=='number')return {error:'Não foi possível reservar o número sintético. Confira o rascunho e a série.'};
 revalidatePath(`/app/${v.company_id}/${v.branch_id}/fiscal/${v.draft_id}`);
 return {success:`Número sintético ${v.series}/${data} reservado. Não possui validade fiscal.`};
}

export async function enqueueSyntheticFiscalPreparation(form:FormData):Promise<void>{
 const parsed=scope.extend({draft_id:z.uuid()}).safeParse(Object.fromEntries(form));
 if(!parsed.success)throw new Error('Rascunho fiscal inválido.');
 const v=parsed.data,{supabase,membership}=await getScope(v.company_id,v.branch_id);
 if(!canManage(membership.role))throw new Error('Permissão fiscal negada.');
 const {error}=await supabase.rpc('enqueue_fiscal_preparation',{
  p_company_id:v.company_id,p_branch_id:v.branch_id,p_draft_id:v.draft_id,p_request_key:v.draft_id});
 if(error)throw new Error('Não foi possível registrar a preparação sintética.');
 revalidatePath(`/app/${v.company_id}/${v.branch_id}/fiscal/queue`);
 redirect(`/app/${v.company_id}/${v.branch_id}/fiscal/queue`);
}
