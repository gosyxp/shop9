'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

export type ProductState = { error?: string };
const optionalId = z.union([z.uuid(),z.literal('')]).optional();
const schema = z.object({
  company_id:z.uuid(), branch_id:z.uuid(), name:z.string().trim().min(2).max(200),
  description:z.string().trim().max(3000).optional(), sku:z.string().trim().max(80).optional(),
  internal_code:z.string().trim().max(80).optional(),barcode:z.string().trim().max(80).optional(),
  kind:z.enum(['product','service']),unit:z.string().trim().min(1).max(12),
  category_id:optionalId,brand_id:optionalId,reference:z.string().trim().max(120).optional(),
  sale_price:z.string(),acquisition_cost:z.string().optional(),wholesale_price:z.string().optional(),
  minimum_quantity:z.coerce.number().min(0).default(0),maximum_quantity:z.union([z.coerce.number().min(0),z.literal('')]).optional(),
  reorder_point:z.union([z.coerce.number().min(0),z.literal('')]).optional(),
  opening_quantity:z.coerce.number().min(0).default(0),
  ncm:z.union([z.string().regex(/^\d{8}$/),z.literal('')]).optional(),
  cest:z.union([z.string().regex(/^\d{7}$/),z.literal('')]).optional(),
  fiscal_origin:z.string().trim().max(60).optional(),
});

export async function createProduct(_state:ProductState, form:FormData):Promise<ProductState> {
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return {error:'Confira os campos obrigatórios, quantidades e classificações fiscais.'};
  const input=parsed.data;
  const sale=parseMoney(input.sale_price);
  const cost=input.acquisition_cost ? parseMoney(input.acquisition_cost) : null;
  const wholesale=input.wholesale_price ? parseMoney(input.wholesale_price) : null;
  if (sale===null || (input.acquisition_cost && cost===null) || (input.wholesale_price && wholesale===null)) return {error:'Informe valores monetários válidos, com até duas casas decimais.'};
  if (input.maximum_quantity!=='' && input.maximum_quantity!==undefined && input.maximum_quantity<input.minimum_quantity) return {error:'O estoque máximo deve ser maior que o mínimo.'};
  if (input.kind==='service' && input.opening_quantity>0) return {error:'Serviços não recebem saldo de estoque.'};
  const {supabase,membership}=await getScope(input.company_id,input.branch_id);
  if (!['owner','admin','manager'].includes(membership.role)) return {error:'Seu perfil não pode cadastrar produtos.'};
  const product={name:input.name,description:input.description,sku:input.sku,internal_code:input.internal_code,barcode:input.barcode,
    kind:input.kind,unit:input.unit,category_id:input.category_id,brand_id:input.brand_id,reference:input.reference,
    sale_price_cents:sale,acquisition_cost_cents:cost,wholesale_price_cents:wholesale,
    minimum_quantity:input.minimum_quantity,maximum_quantity:input.maximum_quantity,reorder_point:input.reorder_point,
    ncm:input.ncm,cest:input.cest,fiscal_origin:input.fiscal_origin,segment_attributes:{}};
  const {data,error}=await supabase.rpc('create_product_with_opening',{
    p_company_id:input.company_id,p_branch_id:input.branch_id,p_product:product,p_opening_quantity:input.opening_quantity,
  });
  if (error) return {error:error.code==='23505'?'SKU, código interno ou código de barras já cadastrado nesta filial.':'Não foi possível cadastrar o produto. Confira dados e permissões.'};
  revalidatePath(`/app/${input.company_id}/${input.branch_id}`);
  redirect(`/app/${input.company_id}/${input.branch_id}/products/${data}`);
}

export async function toggleProduct(form:FormData) {
  const companyId=z.uuid().parse(form.get('company_id'));
  const branchId=z.uuid().parse(form.get('branch_id'));
  const productId=z.uuid().parse(form.get('product_id'));
  const active=form.get('active')==='true';
  const {supabase,membership}=await getScope(companyId,branchId);
  if (!['owner','admin','manager'].includes(membership.role)) throw new Error('Permissão insuficiente.');
  const {error}=await supabase.from('products').update({active}).eq('company_id',companyId).eq('branch_id',branchId).eq('id',productId);
  if (error) throw new Error('Não foi possível alterar o produto.');
  revalidatePath(`/app/${companyId}/${branchId}/products`);
}

export async function updateProductBasics(form:FormData){
  const parsed=z.object({company_id:z.uuid(),branch_id:z.uuid(),product_id:z.uuid(),name:z.string().trim().min(2).max(200),sale_price:z.string()}).safeParse(Object.fromEntries(form));
  if(!parsed.success) throw new Error('Dados inválidos.');
  const {company_id,branch_id,product_id,name,sale_price}=parsed.data;
  const cents=parseMoney(sale_price);
  if(cents===null) throw new Error('Preço inválido.');
  const {supabase,membership}=await getScope(company_id,branch_id);
  if(!['owner','admin','manager'].includes(membership.role)) throw new Error('Permissão insuficiente.');
  const {error}=await supabase.from('products').update({name,sale_price_cents:cents,updated_at:new Date().toISOString()}).eq('company_id',company_id).eq('branch_id',branch_id).eq('id',product_id);
  if(error) throw new Error('Não foi possível atualizar o produto.');
  revalidatePath(`/app/${company_id}/${branch_id}/products/${product_id}`);
  revalidatePath(`/app/${company_id}/${branch_id}/products`);
}
