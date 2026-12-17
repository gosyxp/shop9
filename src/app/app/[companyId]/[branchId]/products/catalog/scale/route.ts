import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {scaleCode} from '@/lib/scale';
import {lineAmountCents} from '@/lib/money';
import {generateProductLabelsPdf} from '@/lib/product-label-pdf';
export async function GET(request:Request,{params}:{params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;
  const query=z.object({id:z.uuid(),grams:z.coerce.number().int().min(1).max(99999)}).safeParse(Object.fromEntries(new URL(request.url).searchParams));
  const fail=()=>new Response('Confira o peso e o código de balança.',{status:400});
  if(!query.success)return fail();
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))return new Response('Acesso restrito.',{status:403});
  const {id,grams}=query.data;
  const {data:p,error}=await supabase.from('products').select('id,name,scale_plu,sale_price_cents').eq('id',id).eq('company_id',companyId)
    .eq('branch_id',branchId).eq('active',true).eq('unit','KG').maybeSingle();
  if(!p||error||!p.scale_plu)return fail();
  const barcode=scaleCode(p.scale_plu,grams),amount=lineAmountCents(grams/1000,p.sale_price_cents);
  if(!barcode||amount===null)return fail();
  const file=await generateProductLabelsPdf('TR Control | Preco de varejo por peso',[
    {id,name:`${(grams/1000).toFixed(3).replace('.',',')} kg - ${p.name}`,sku:p.scale_plu,barcode,quantity:1,sale_price_cents:amount},
  ],'thermal50');
  return new Response(new Uint8Array(file),{headers:{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="peso-${barcode}.pdf"`,'Cache-Control':'no-store'}});
}
