import { demoEnabled } from '@/lib/demo-enabled';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { generateQuotePdf, type QuotePdfData } from '@/lib/quote-pdf';
import { generateThermalReceipt } from '@/lib/thermal-receipt';

export const runtime='nodejs';
type Params={params:Promise<{companyId:string;branchId:string;saleId:string}>};
type Address=Record<string,unknown>;
const field=(data:Address,key:string)=>typeof data[key]==='string'?String(data[key]).trim():'';
const addressLine=(data:Address)=>[
  [field(data,'street'),field(data,'number')].filter(Boolean).join(', '),field(data,'neighborhood'),
  [field(data,'city'),field(data,'state')].filter(Boolean).join(' / '),
  field(data,'postal_code')?`CEP ${field(data,'postal_code')}`:'',
].filter(Boolean).join(' · ');
const paymentLabels:Record<string,string>={cash:'Dinheiro',pix:'Pix registrado',credit_card:'Crédito registrado',
  debit_card:'Débito registrado',on_account:'A prazo',voucher:'Vale-troca'};

export async function GET(request:Request,{params}:Params){
  const {companyId,branchId,saleId}=await params;
  if(!z.uuid().safeParse(saleId).success)notFound();
  const {supabase,membership,user}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  const saleResult=await supabase.from('sales').select('id,status,operator_id,seller_id,subtotal_cents,discount_cents,surcharge_cents,total_cents,customer_name,created_at,completed_at')
    .eq('company_id',companyId).eq('branch_id',branchId).eq('id',saleId).maybeSingle();
  if(saleResult.error)return new Response('Não foi possível consultar a venda.',{status:503});
  const sale=saleResult.data;
  if(!sale||sale.status!=='completed'||membership.role==='operator'&&sale.operator_id!==user.id)notFound();
  const [linesResult,paymentsResult,returnsResult,companyResult,branchResult,profileResult,logoResult]=await Promise.all([
    supabase.from('sale_lines').select('product_name,quantity,unit,unit_price_cents,discount_cents,total_cents')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('sale_id',saleId).order('id'),
    supabase.from('sale_payments').select('method,amount_cents').eq('company_id',companyId).eq('branch_id',branchId).eq('sale_id',saleId),
    supabase.from('sale_returns').select('refund_cents').eq('company_id',companyId).eq('branch_id',branchId).eq('sale_id',saleId),
    supabase.from('companies').select('trade_name,legal_name,tax_id,address').eq('id',companyId).single(),
    supabase.from('branches').select('name,tax_id,address').eq('company_id',companyId).eq('id',branchId).single(),
    supabase.from('company_commercial_profiles').select('phone,whatsapp,email,thank_you').eq('company_id',companyId).maybeSingle(),
    supabase.rpc('company_logo_data',{p_company_id:companyId}),
  ]);
  if([linesResult,paymentsResult,returnsResult,companyResult,branchResult,profileResult,logoResult].some(result=>result.error))
    return new Response('Não foi possível gerar o comprovante.',{status:503});
  const company=companyResult.data,branch=branchResult.data,profile=profileResult.data;
  if(!company||!branch)notFound();
  const address=(Object.values((branch.address??{}) as Address).some(Boolean)?branch.address:company.address??{}) as Address;
  const logo=(logoResult.data as {data_base64:string}[]|null)?.[0];
  let seller='';
  if(sale.seller_id){
    const {data,error}=await supabase.rpc('salesperson_options',{p_company_id:companyId,p_branch_id:branchId});
    if(error)return new Response('Não foi possível carregar o vendedor.',{status:503});
    const found=(data as {id:string;code:string;name:string}[]|null)?.find(item=>item.id===sale.seller_id);
    seller=found?`${found.code} · ${found.name}`:'';
  }
  const lines=(linesResult.data??[]) as {product_name:string;quantity:number;unit:string;unit_price_cents:number;discount_cents:number;total_cents:number}[];
  const returned=(returnsResult.data??[]).reduce((sum,item)=>sum+Number(item.refund_cents),0);
  const notes=returned>0?`Devoluções registradas separadamente: ${formatMoney(returned)}. O total acima é o valor original da venda.`:'';
  const payments=(paymentsResult.data??[]).map(item=>`${paymentLabels[item.method]??item.method}: ${formatMoney(item.amount_cents)}`).join('\n');
  const receipt:QuotePdfData={kind:'sale',number:sale.id.slice(0,8).toUpperCase(),
    issuedAt:sale.completed_at??sale.created_at,validUntil:'',status:sale.status,
    company:{tradeName:(demoEnabled()?'DEMO - ':'')+company.trade_name,legalName:company.legal_name,taxId:branch.tax_id||company.tax_id,
      address:addressLine(address),phone:profile?.phone??'',whatsapp:profile?.whatsapp??'',email:profile?.email??''},
    customer:{name:sale.customer_name??'Consumidor não identificado',taxId:'',phone:''},seller,
    lines:lines.map(item=>({name:item.product_name,quantity:Number(item.quantity),unit:item.unit,
      unitPriceCents:item.unit_price_cents,discountCents:item.discount_cents,totalCents:item.total_cents})),
    subtotalCents:sale.subtotal_cents,discountCents:sale.discount_cents,surchargeCents:sale.surcharge_cents,
    shippingCents:0,totalCents:sale.total_cents,paymentTerms:(demoEnabled()?'DEMONSTRAÇÃO - SEM COBRANÇA\n':'')+payments,deliveryTerms:'',notes,thankYou:profile?.thank_you??'',
    logoPng:logo?new Uint8Array(Buffer.from(logo.data_base64,'base64')):undefined};
  const query=new URL(request.url).searchParams;
  const paper=query.get('paper');
  const thermal=paper==='58'||paper==='80';
  const pdf=thermal?await generateThermalReceipt(receipt,paper==='58'?58:80):await generateQuotePdf(receipt);
  const download=query.get('download')==='1';
  return new Response(Buffer.from(pdf),{headers:{'Content-Type':'application/pdf',
    'Content-Disposition':`${download?'attachment':'inline'}; filename="comprovante-${sale.id.slice(0,8)}${thermal?'-'+paper+'mm':''}.pdf"`,
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
