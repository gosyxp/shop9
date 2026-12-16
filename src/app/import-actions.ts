'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';

const rowSchema=z.object({name:z.string().trim().min(2).max(200),sku:z.string().trim().max(80).optional(),barcode:z.string().trim().max(80).optional(),unit:z.string().trim().min(1).max(12).default('UN'),price:z.string()});
export async function importProductsBatch(companyId:string,branchId:string,filename:string,rawRows:unknown){
  const company=z.uuid().parse(companyId),branch=z.uuid().parse(branchId);
  const file=z.string().trim().min(1).max(160).parse(filename);
  const rows=z.array(rowSchema).min(1).max(500).parse(rawRows);
  const parsed=rows.map((row,index)=>{
    const cents=parseMoney(row.price);
    if(cents===null)throw new Error(`Preço inválido na linha ${index+1} do lote.`);
    return {name:row.name,sku:row.sku||null,barcode:row.barcode||null,unit:row.unit,sale_price_cents:cents};
  });
  const {supabase,membership}=await getScope(company,branch);
  if(!['owner','admin','manager'].includes(membership.role))throw new Error('Permissão insuficiente.');
  const {data,error}=await supabase.rpc('import_products',{p_company_id:company,p_branch_id:branch,p_filename:file,p_rows:parsed});
  if(error)throw new Error(error.code==='23505'?'SKU ou código de barras duplicado neste lote ou filial.':'Lote rejeitado. Confira duplicidades e campos obrigatórios.');
  revalidatePath(`/app/${company}/${branch}/products`);
  return {imported:Number(data?.[0]?.imported??0)};
}
