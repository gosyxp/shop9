'use server';
import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {getScope} from '@/lib/scope';

const quantity=z.number().nonnegative().max(999999999);
const price=z.int().nonnegative().max(99999999999);
const address=z.string().trim().max(40);
const row=z.object({
  name:z.string().trim().min(2).max(200),sku:z.string().trim().max(80),barcode:z.string().trim().max(80),
  unit:z.string().trim().min(1).max(12),price,cost:price.nullable(),qty:quantity,minimum:quantity,maximum:quantity.nullable(),
  aisle:address,shelf:address,slot:address,lot:z.string().trim().max(64),expires:z.iso.date().nullable(),
});
const input=z.object({company:z.uuid(),branch:z.uuid(),file:z.string().trim().min(1).max(160),key:z.uuid(),
  rows:z.array(row).min(1).max(500)});
export async function importProductsBatch(payload:unknown){
  const parsed=input.safeParse(payload);
  if(!parsed.success)return {error:'Verifique o nome do arquivo, quantidades e os valores do lote.'};
  const {company,branch,file,key,rows}=parsed.data;
  const {supabase,membership}=await getScope(company,branch);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'Permissão insuficiente.'};
  const {data,error}=await supabase.rpc('import_stock_catalog',{p_company_id:company,p_branch_id:branch,p_key:key,p_filename:file,p_rows:rows});
  if(error||data?.count!==rows.length)return {error:error?.code==='23505'?
    'SKU ou código de barras já cadastrado na filial. Confira os produtos deste lote.':
    'Lote rejeitado. Confira os cadastros, o depósito e as quantidades.'};
  revalidatePath(`/app/${company}/${branch}`,'layout');
  return {imported:Number(data.count)};
}
