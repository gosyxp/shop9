import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { generateProductLabelsPdf, type LabelSize } from '@/lib/product-label-pdf';

export const runtime='nodejs';
type Props={params:Promise<{companyId:string;branchId:string}>};
export async function POST(request:Request,{params}:Props){
  const {companyId,branchId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const form=await request.formData();
  const size=z.enum(['a4','thermal40','thermal50']).safeParse(form.get('size'));
  const ids=[...new Set(form.getAll('product').map(String))];
  if(!size.success||ids.length<1||ids.length>100||ids.some(id=>!z.uuid().safeParse(id).success))
    return new Response('Selecione de 1 a 100 produtos e um modelo válido.',{status:400});
  const quantities=new Map<string,number>();
  let total=0;
  for(const id of ids){
    const raw=String(form.get(`quantity:${id}`)??'');
    if(!/^\d{1,3}$/.test(raw))return new Response('Quantidade de etiquetas inválida.',{status:400});
    const quantity=Number(raw);total+=quantity;
    if(quantity<1||quantity>100||total>240)return new Response('Limite de 240 etiquetas por PDF.',{status:400});
    quantities.set(id,quantity);
  }
  const [productsResult,companyResult]=await Promise.all([
    supabase.from('products').select('id,name,sku,barcode,sale_price_cents').eq('company_id',companyId).eq('branch_id',branchId)
      .eq('active',true).eq('kind','product').in('id',ids),
    supabase.from('companies').select('trade_name').eq('id',companyId).single(),
  ]);
  if(productsResult.error||companyResult.error)return new Response('Produtos indisponíveis para etiquetas.',{status:503});
  if(!companyResult.data||(productsResult.data??[]).length!==ids.length)
    return new Response('Um produto selecionado não está disponível nesta filial.',{status:409});
  const byId=new Map((productsResult.data??[]).map(product=>[product.id,product]));
  const rows=ids.map(id=>({...byId.get(id)!,quantity:quantities.get(id)!}));
  const pdf=await generateProductLabelsPdf(companyResult.data.trade_name,rows,size.data as LabelSize);
  return new Response(Buffer.from(pdf),{headers:{'Content-Type':'application/pdf',
    'Content-Disposition':'inline; filename="etiquetas-tr-control.pdf"',
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
