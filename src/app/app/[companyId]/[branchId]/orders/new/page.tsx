import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ClipboardList } from 'lucide-react';
import { getScope } from '@/lib/scope';
import { QuoteComposer } from '@/components/quote-composer';
import '../../quotes/quotes-supreme.css';

export const metadata={title:'Novo pedido comercial'};
export default async function NewOrderPage({params,searchParams}:{
  params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{product?:string}>;
}){
  const {companyId,branchId}=await params,{product}=await searchParams;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  const [customers,products,sellers,zoneResult,profileResult,assignedResult]=await Promise.all([
    supabase.rpc('search_customers',{p_company_id:companyId,p_branch_id:branchId,p_query:'',p_limit:100}),
    supabase.from('products').select('id,name,sku,unit,sale_price_cents').eq('company_id',companyId)
      .eq('branch_id',branchId).eq('active',true).order('name').limit(300),
    supabase.rpc('salesperson_options',{p_company_id:companyId,p_branch_id:branchId}),
    supabase.rpc('company_timezone',{p_company_id:companyId}),
    supabase.from('company_commercial_profiles').select('default_quote_notes').eq('company_id',companyId).maybeSingle(),
    supabase.rpc('current_salesperson',{p_company_id:companyId,p_branch_id:branchId}),
  ]);
  if(customers.error||products.error||sellers.error||zoneResult.error||profileResult.error||assignedResult.error)
    throw new Error('Não foi possível carregar o novo pedido.');
  const catalog=(products.data??[]) as {id:string;name:string;sku:string|null;unit:string;sale_price_cents:number}[];
  if(product&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(product)
    &&!catalog.some(item=>item.id===product)){
    const selected=await supabase.from('products').select('id,name,sku,unit,sale_price_cents')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('id',product).eq('active',true).maybeSingle();
    if(selected.error)throw new Error('Não foi possível carregar o produto.');
    if(selected.data)catalog.push(selected.data);
  }
  const zone=typeof zoneResult.data==='string'?zoneResult.data:'America/Sao_Paulo';
  const now=new Date();
  const due=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})
    .format(new Date(now.getTime()+7*86400000));
  const base=`/app/${companyId}/${branchId}`;
  return <main className="quote-supreme"><Link href={`${base}/orders`} className="text-sm font-semibold text-[#168ae5]">← Pedidos</Link>
    <header className="quote-hero mt-4"><div><p className="quote-eyebrow">TR CONTROL · COMERCIAL SUPREME</p><h1>Novo pedido</h1>
      <p>Selecione os produtos, confirme as condições e registre o pedido pendente.</p></div>
      <div className="quote-hero-badge"><ClipboardList size={20}/>Documento comercial não fiscal</div></header>
    <QuoteComposer kind="order" companyId={companyId} branchId={branchId}
      customers={(customers.data??[]) as {id:string;name:string}[]}
      sellers={(sellers.data??[]) as {id:string;code:string;name:string;active:boolean}[]}
      products={catalog} validUntil={due} defaultNotes={profileResult.data?.default_quote_notes??''}
      initialProductId={product} assignedSellerId={membership.role==='operator'?assignedResult.data:null}/>
  </main>;
}
