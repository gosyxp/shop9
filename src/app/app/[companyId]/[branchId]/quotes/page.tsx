import Link from 'next/link';
import { FileText, ShieldCheck } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { formatQuoteDate, quoteDateInput } from '@/lib/quote-date';
import { QuoteComposer } from '@/components/quote-composer';
import './quotes-supreme.css';

export const metadata={title:'Orçamentos'};
const statusLabel:Record<string,string>={draft:'Rascunho',sent:'Enviado',approved:'Aprovado',rejected:'Recusado',cancelled:'Cancelado',converted:'Convertido',expired:'Vencido'};
export default async function QuotesPage({params,searchParams}:{params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{product?:string}>}){
  const {companyId,branchId}=await params;
  const {product}=await searchParams;
  const {supabase,membership,user}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  let documentQuery=supabase.from('commercial_documents').select('id,document_number,status,total_cents,valid_until,created_at,customer_id').eq('company_id',companyId).eq('branch_id',branchId).eq('kind','quote').order('created_at',{ascending:false}).limit(100);
  if(membership.role==='operator')documentQuery=documentQuery.eq('created_by',user.id);
  const [documents,customers,products,sellers,zoneResult,profileResult,assignedResult]=await Promise.all([
    documentQuery,
    supabase.rpc('search_customers',{p_company_id:companyId,p_branch_id:branchId,p_query:'',p_limit:100}),
    supabase.from('products').select('id,name,sku,unit,sale_price_cents').eq('company_id',companyId).eq('branch_id',branchId).eq('active',true).order('name').limit(300),
    supabase.rpc('salesperson_options',{p_company_id:companyId,p_branch_id:branchId}),
    supabase.rpc('company_timezone',{p_company_id:companyId}),
    supabase.from('company_commercial_profiles').select('quote_validity_days,default_quote_notes').eq('company_id',companyId).maybeSingle(),
    supabase.rpc('current_salesperson',{p_company_id:companyId,p_branch_id:branchId}),
  ]);
  if(documents.error||customers.error||products.error||sellers.error||zoneResult.error||profileResult.error||assignedResult.error)throw new Error('Não foi possível carregar orçamentos.');
  const listedProducts=(products.data??[]) as {id:string;name:string;sku:string|null;unit:string;sale_price_cents:number}[];
  if(product&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(product)&&!listedProducts.some(item=>item.id===product)){
    const selected=await supabase.from('products').select('id,name,sku,unit,sale_price_cents').eq('company_id',companyId).eq('branch_id',branchId).eq('id',product).eq('active',true).maybeSingle();
    if(selected.error)throw new Error('Não foi possível carregar o produto selecionado.');
    if(selected.data)listedProducts.push(selected.data);
  }
  const zone=typeof zoneResult.data==='string'?zoneResult.data:'America/Sao_Paulo';
  const dateInZone=(date:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
  const now=new Date();
  const today=dateInZone(now);
  const validUntil=dateInZone(new Date(now.getTime()+(profileResult.data?.quote_validity_days??7)*86400000));
  return <main className="quote-supreme"><header className="quote-hero"><div><p className="quote-eyebrow">TR CONTROL · COMERCIAL SUPREME</p><h1>Orçamentos</h1><p>Monte uma proposta clara em poucos passos, com os produtos da filial.</p></div><div className="quote-hero-badge"><ShieldCheck size={20}/>Documento comercial não fiscal</div></header>
    <QuoteComposer companyId={companyId} branchId={branchId} customers={(customers.data??[]) as {id:string;name:string}[]} sellers={(sellers.data??[]) as {id:string;code:string;name:string;active:boolean}[]} products={listedProducts} validUntil={validUntil} defaultNotes={profileResult.data?.default_quote_notes??''} initialProductId={product} assignedSellerId={membership.role==='operator'?assignedResult.data:null}/>
    <section className="quote-history"><div className="quote-history-head"><h2>Histórico de orçamentos</h2><span>Últimas propostas da filial</span></div>{documents.data?.length?<div className="overflow-x-auto"><table><thead><tr><th>Número</th><th>Data</th><th>Validade</th><th>Situação</th><th>Total</th><th>Ação</th></tr></thead><tbody>{documents.data.map(doc=><tr key={doc.id}><td>#{doc.document_number}</td><td>{new Date(doc.created_at).toLocaleDateString('pt-BR')}</td><td>{formatQuoteDate(doc.valid_until)}</td><td><span className="quote-status">{['draft','sent','approved'].includes(doc.status)&&quoteDateInput(doc.valid_until)<today?'Vencido':statusLabel[doc.status]??doc.status}</span></td><td><strong>{formatMoney(doc.total_cents)}</strong></td><td><Link href={`quotes/${doc.id}`}>Abrir proposta →</Link></td></tr>)}</tbody></table></div>:<div className="quote-history-empty"><FileText size={23}/>Nenhum orçamento nesta filial. A primeira proposta aparecerá aqui.</div>}</section>
  </main>;
}
