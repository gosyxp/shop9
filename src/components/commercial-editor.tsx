import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { quoteDateInput } from '@/lib/quote-date';
import { QuoteComposer, type ExistingQuote } from '@/components/quote-composer';

export async function CommercialEditor({companyId,branchId,documentId,kind}:{
  companyId:string;branchId:string;documentId:string;kind:'quote'|'order';
}){
  const order=kind==='order';
  const title=order?'pedido':'orçamento';
  const folder=order?'orders':'quotes';
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const [document,customers,products,sellers]=await Promise.all([
    supabase.rpc('commercial_edit_snapshot',{p_company_id:companyId,p_branch_id:branchId,p_document_id:documentId,p_kind:kind}),
    supabase.rpc('search_customers',{p_company_id:companyId,p_branch_id:branchId,p_query:'',p_limit:100}),
    supabase.from('products').select('id,name,sku,unit,sale_price_cents').eq('company_id',companyId).eq('branch_id',branchId).eq('active',true).order('name').limit(300),
    supabase.rpc('salesperson_options',{p_company_id:companyId,p_branch_id:branchId}),
  ]);
  if(document.error||customers.error||products.error||sellers.error)throw new Error(`Não foi possível carregar o ${title}.`);
  const doc=document.data as ExistingQuote|null;
  if(!doc||!doc.valid_until)notFound();
  const customerList=(customers.data??[]) as {id:string;name:string}[];
  const missingCustomer=!customerList.some(customer=>customer.id===doc.customer_id)
    ?await supabase.rpc('commercial_customer_summary',{p_document_id:documentId}):null;
  if(missingCustomer?.error)throw new Error('Não foi possível carregar o cliente do documento.');
  const currentCustomer=((missingCustomer?.data??[]) as {name:string}[])[0];
  const customerOptions=currentCustomer?[{id:doc.customer_id,name:currentCustomer.name},...customerList]:customerList;
  const listed=(products.data??[]) as {id:string;name:string;sku:string|null;unit:string;sale_price_cents:number}[];
  const missing=doc.lines.map(line=>line.product_id).filter(id=>!listed.some(product=>product.id===id));
  const extra=missing.length?await supabase.from('products').select('id,name,sku,unit,sale_price_cents')
    .eq('company_id',companyId).eq('branch_id',branchId).in('id',missing):null;
  if(extra?.error)throw new Error('Não foi possível carregar os itens do documento.');
  const catalog=[...listed,...((extra?.data??[]) as typeof listed)];
  return <main className="quote-supreme">
    <Link href={`/app/${companyId}/${branchId}/${folder}/${documentId}`} className="text-sm font-semibold text-[#168ae5]">← Voltar ao {title}</Link>
    <header className="quote-hero mt-4"><div>
      <p className="quote-eyebrow">TR CONTROL · COMERCIAL SUPREME</p><h1>Editar {title}</h1>
      <p>{order?'Edição disponível para pedidos pendentes.':'Edição disponível para propostas em rascunho.'} Os preços acompanham o catálogo da filial.</p>
    </div></header>
    <QuoteComposer kind={kind} companyId={companyId} branchId={branchId} customers={customerOptions}
      sellers={(sellers.data??[]) as {id:string;code:string;name:string;active:boolean}[]} products={catalog}
      validUntil={quoteDateInput(doc.valid_until)} existing={doc}/>
  </main>;
}
