import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { quoteDateInput } from '@/lib/quote-date';
import { QuoteComposer } from '@/components/quote-composer';
import '../../quotes-supreme.css';

export const metadata={title:'Editar orçamento'};
export default async function EditQuotePage({params}:{params:Promise<{companyId:string;branchId:string;quoteId:string}>}){
  const {companyId,branchId,quoteId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const [document,lines,customers,products,sellers]=await Promise.all([
    supabase.from('commercial_documents').select('id,updated_at,customer_id,seller_id,valid_until,discount_cents,surcharge_cents,shipping_cents,notes,payment_terms,delivery_terms,status').eq('company_id',companyId).eq('branch_id',branchId).eq('kind','quote').eq('id',quoteId).maybeSingle(),
    supabase.from('commercial_document_lines').select('product_id,quantity,discount_cents').eq('company_id',companyId).eq('branch_id',branchId).eq('document_id',quoteId),
    supabase.rpc('search_customers',{p_company_id:companyId,p_branch_id:branchId,p_query:'',p_limit:100}),
    supabase.from('products').select('id,name,sku,unit,sale_price_cents').eq('company_id',companyId).eq('branch_id',branchId).eq('active',true).order('name').limit(300),
    supabase.rpc('salesperson_options',{p_company_id:companyId,p_branch_id:branchId}),
  ]);
  if(document.error||lines.error||customers.error||products.error||sellers.error)throw new Error('Não foi possível carregar o orçamento.');
  const doc=document.data;
  if(!doc||doc.status!=='draft'||!doc.valid_until)notFound();
  const customerList=(customers.data??[]) as {id:string;name:string}[];
  const missingCustomer=!customerList.some(customer=>customer.id===doc.customer_id)
    ?await supabase.rpc('quote_customer_summary',{p_quote_id:quoteId}):null;
  if(missingCustomer?.error)throw new Error('Não foi possível carregar o cliente do orçamento.');
  const currentCustomer=((missingCustomer?.data??[]) as {name:string}[])[0];
  const customerOptions=currentCustomer?[{id:doc.customer_id,name:currentCustomer.name},...customerList]:customerList;
  const listed=(products.data??[]) as {id:string;name:string;sku:string|null;unit:string;sale_price_cents:number}[];
  const missing=(lines.data??[]).map(line=>line.product_id).filter(id=>!listed.some(product=>product.id===id));
  const extra=missing.length?await supabase.from('products').select('id,name,sku,unit,sale_price_cents')
    .eq('company_id',companyId).eq('branch_id',branchId).in('id',missing):null;
  if(extra?.error)throw new Error('Não foi possível carregar os itens do orçamento.');
  const catalog=[...listed,...((extra?.data??[]) as typeof listed)];
  return <main className="quote-supreme"><Link href={`/app/${companyId}/${branchId}/quotes/${quoteId}`} className="text-sm font-semibold text-[#168ae5]">← Voltar ao orçamento</Link>
    <header className="quote-hero mt-4"><div><p className="quote-eyebrow">TR CONTROL · COMERCIAL SUPREME</p><h1>Editar orçamento</h1><p>Alterações permitidas enquanto a proposta estiver em rascunho. Preços acompanham o catálogo da filial.</p></div></header>
    <QuoteComposer companyId={companyId} branchId={branchId} customers={customerOptions} sellers={(sellers.data??[]) as {id:string;code:string;name:string;active:boolean}[]} products={catalog}
      validUntil={quoteDateInput(doc.valid_until)} existing={{id:doc.id,updated_at:new Date(doc.updated_at).toISOString(),customer_id:doc.customer_id,seller_id:doc.seller_id,valid_until:quoteDateInput(doc.valid_until),
        discount_cents:doc.discount_cents,surcharge_cents:doc.surcharge_cents,shipping_cents:doc.shipping_cents,notes:doc.notes,payment_terms:doc.payment_terms,delivery_terms:doc.delivery_terms,
        lines:(lines.data??[]) as {product_id:string;quantity:number;discount_cents:number}[]}}/>
  </main>;
}
