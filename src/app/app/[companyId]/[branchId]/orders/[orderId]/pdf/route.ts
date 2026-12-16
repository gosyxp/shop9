import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { generateQuotePdf } from '@/lib/quote-pdf';

export const runtime='nodejs';
type Params={params:Promise<{companyId:string;branchId:string;orderId:string}>};
type Address=Record<string,unknown>;
const field=(data:Address,key:string)=>typeof data[key]==='string'?String(data[key]).trim():'';
const addressLine=(data:Address)=>[
  [field(data,'street'),field(data,'number')].filter(Boolean).join(', '),field(data,'neighborhood'),
  [field(data,'city'),field(data,'state')].filter(Boolean).join(' / '),
  field(data,'postal_code')?`CEP ${field(data,'postal_code')}`:'',
].filter(Boolean).join(' · ');

export async function GET(request:Request,{params}:Params){
  const {companyId,branchId,orderId}=await params;
  if(!z.uuid().safeParse(orderId).success)notFound();
  const {supabase,membership,user}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  const [docResult,linesResult,customerResult,companyResult,branchResult,profileResult,logoResult]=await Promise.all([
    supabase.from('commercial_documents').select('*').eq('company_id',companyId).eq('branch_id',branchId).eq('id',orderId).eq('kind','order').maybeSingle(),
    supabase.from('commercial_document_lines').select('product_name,quantity,unit,unit_price_cents,discount_cents,total_cents')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('document_id',orderId).order('id'),
    supabase.rpc('commercial_customer_summary',{p_document_id:orderId}),
    supabase.from('companies').select('trade_name,legal_name,tax_id,address').eq('id',companyId).single(),
    supabase.from('branches').select('name,tax_id,address').eq('company_id',companyId).eq('id',branchId).single(),
    supabase.from('company_commercial_profiles').select('phone,whatsapp,email,thank_you').eq('company_id',companyId).maybeSingle(),
    supabase.rpc('company_logo_data',{p_company_id:companyId}),
  ]);
  if([docResult,linesResult,customerResult,companyResult,branchResult,profileResult,logoResult].some(result=>result.error))
    return new Response('Não foi possível gerar o pedido.',{status:503});
  const doc=docResult.data;
  if(!doc)notFound();
  if(membership.role==='operator'&&doc.created_by!==user.id){
    const source=doc.source_quote_id?await supabase.from('commercial_documents').select('created_by')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('id',doc.source_quote_id).eq('kind','quote').maybeSingle():null;
    if(source?.error||source?.data?.created_by!==user.id)notFound();
  }
  const company=companyResult.data,branch=branchResult.data,profile=profileResult.data;
  if(!company||!branch)notFound();
  const customer=(customerResult.data as {name:string;tax_id:string|null;phone:string|null}[]|null)?.[0];
  const address=(Object.values((branch.address??{}) as Address).some(Boolean)?branch.address:company.address??{}) as Address;
  const logo=(logoResult.data as {data_base64:string}[]|null)?.[0];
  let seller='';
  if(doc.seller_id){
    const {data,error}=await supabase.rpc('salesperson_options',{p_company_id:companyId,p_branch_id:branchId});
    if(error)return new Response('Não foi possível carregar o vendedor.',{status:503});
    const found=(data as {id:string;code:string;name:string}[]|null)?.find(item=>item.id===doc.seller_id);
    seller=found?`${found.code} · ${found.name}`:'';
  }
  const lines=(linesResult.data??[]) as {product_name:string;quantity:number;unit:string;unit_price_cents:number;discount_cents:number;total_cents:number}[];
  const pdf=await generateQuotePdf({kind:'order',number:doc.document_number,issuedAt:doc.created_at,
    validUntil:doc.delivery_due?new Date(doc.delivery_due).toISOString().slice(0,10):'',status:doc.status,
    company:{tradeName:company.trade_name,legalName:company.legal_name,taxId:branch.tax_id||company.tax_id,
      address:addressLine(address),phone:profile?.phone??'',whatsapp:profile?.whatsapp??'',email:profile?.email??''},
    customer:{name:customer?.name??'Cliente cadastrado',taxId:customer?.tax_id??'',phone:customer?.phone??''},seller,
    lines:lines.map(item=>({name:item.product_name,quantity:Number(item.quantity),unit:item.unit,
      unitPriceCents:item.unit_price_cents,discountCents:item.discount_cents,totalCents:item.total_cents})),
    subtotalCents:lines.reduce((sum,item)=>sum+item.total_cents,0),discountCents:doc.discount_cents,
    surchargeCents:doc.surcharge_cents,shippingCents:doc.shipping_cents,totalCents:doc.total_cents,
    paymentTerms:doc.payment_terms??'',deliveryTerms:doc.delivery_terms??'',notes:doc.notes??'',thankYou:profile?.thank_you??'',
    logoPng:logo?new Uint8Array(Buffer.from(logo.data_base64,'base64')):undefined});
  const download=new URL(request.url).searchParams.get('download')==='1';
  return new Response(Buffer.from(pdf),{headers:{'Content-Type':'application/pdf',
    'Content-Disposition':`${download?'attachment':'inline'}; filename="pedido-${String(doc.document_number).replace(/[^0-9A-Za-z-]/g,'')}.pdf"`,
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
