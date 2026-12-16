'use server';

import { revalidatePath } from 'next/cache';
import sharp from 'sharp';
import { z } from 'zod';
import { getScope } from '@/lib/scope';

export type IdentityState={message?:string;error?:string};
const uuid=z.uuid();
const profileSchema=z.object({
  company_id:uuid,branch_id:uuid,trade_name:z.string().trim().min(2).max(120),
  legal_name:z.string().trim().min(2).max(160),tax_id:z.string().trim().min(11).max(18),
  street:z.string().trim().max(160),number:z.string().trim().max(30),
  neighborhood:z.string().trim().max(100),city:z.string().trim().max(100),
  state:z.string().trim().max(2),postal_code:z.string().trim().max(12),
  phone:z.string().trim().max(40),whatsapp:z.string().trim().max(40),
  email:z.union([z.email(),z.literal('')]),thank_you:z.string().trim().max(500),
  default_quote_notes:z.string().trim().max(1000),quote_validity_days:z.coerce.number().int().min(1).max(365),
});

export async function saveCompanyIdentity(_previous:IdentityState,form:FormData):Promise<IdentityState>{
  const parsed=profileSchema.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confira os dados da empresa e a validade dos orçamentos.'};
  const v=parsed.data;
  const {supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!['owner','admin'].includes(membership.role))return {error:'A identidade da empresa exige perfil proprietário ou administrador.'};
  const {error}=await supabase.rpc('save_company_commercial_profile',{
    p_company_id:v.company_id,p_trade_name:v.trade_name,p_legal_name:v.legal_name,
    p_tax_id:v.tax_id,p_address:{street:v.street,number:v.number,neighborhood:v.neighborhood,
      city:v.city,state:v.state,postal_code:v.postal_code},p_phone:v.phone,p_whatsapp:v.whatsapp,
    p_email:v.email,p_thank_you:v.thank_you,p_default_quote_notes:v.default_quote_notes,
    p_quote_validity_days:v.quote_validity_days,
  });
  if(error)return {error:error.message.includes('invalid company commercial profile')?'CNPJ/CPF ou dados comerciais inválidos.':'Não foi possível salvar a identidade da empresa.'};
  revalidatePath(`/app/${v.company_id}/${v.branch_id}`,'layout');
  return {message:'Dados comerciais salvos.'};
}

export async function saveCompanyLogo(_previous:IdentityState,form:FormData):Promise<IdentityState>{
  const companyId=String(form.get('company_id')??''),branchId=String(form.get('branch_id')??'');
  if(!uuid.safeParse(companyId).success||!uuid.safeParse(branchId).success)return {error:'Empresa inválida.'};
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin'].includes(membership.role))return {error:'Envio de logotipo exige perfil proprietário ou administrador.'};
  const file=form.get('logo');
  if(!(file instanceof File)||file.size<1||file.size>5*1024*1024)return {error:'Selecione uma imagem PNG, JPEG ou WebP de até 5 MB.'};
  let png:Buffer;
  try{
    const input=Buffer.from(await file.arrayBuffer());
    const meta=await sharp(input,{limitInputPixels:20_000_000}).metadata();
    if(!['png','jpeg','webp'].includes(meta.format??''))return {error:'Formato não permitido. Use PNG, JPEG ou WebP.'};
    png=await sharp(input,{limitInputPixels:20_000_000}).rotate().resize(1000,400,{fit:'inside',withoutEnlargement:true})
      .png({compressionLevel:9}).toBuffer();
    if(png.length>2*1024*1024)return {error:'A imagem ainda ultrapassa 2 MB após otimização.'};
  }catch{return {error:'Não foi possível ler a imagem. Verifique se o arquivo é válido.'};}
  const {error}=await supabase.rpc('save_company_logo',{p_company_id:companyId,p_base64:png.toString('base64')});
  if(error)return {error:'Não foi possível salvar o logotipo.'};
  revalidatePath(`/app/${companyId}/${branchId}`,'layout');
  return {message:'Logotipo salvo no banco local e incluído no backup do PostgreSQL.'};
}

export async function saveQuotePhotoPreference(_previous:IdentityState,form:FormData):Promise<IdentityState>{
  const companyId=String(form.get('company_id')??''),branchId=String(form.get('branch_id')??'');
  if(!uuid.safeParse(companyId).success||!uuid.safeParse(branchId).success)return {error:'Empresa inválida.'};
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin'].includes(membership.role))return {error:'A preferência de fotos exige proprietário ou administrador.'};
  const {error}=await supabase.rpc('set_quote_pdf_photos',{p_company_id:companyId,p_enabled:form.get('photos')==='on'});
  if(error)return {error:'Não foi possível salvar a preferência de fotos.'};
  revalidatePath(`/app/${companyId}/${branchId}/identity`);
  return {message:'Preferência dos PDFs salva.'};
}
