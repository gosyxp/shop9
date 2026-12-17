import Link from 'next/link';
import { orderStatus } from '@/components/commercial-confirmation';
import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';

export const metadata={title:'Pedidos de venda'};
export default async function OrdersPage({params}:{params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;
  const {supabase,membership,user}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  let ownQuoteIds:string[]|null=null;
  if(membership.role==='operator'){
    const own=await supabase.from('commercial_documents').select('id').eq('company_id',companyId).eq('branch_id',branchId).eq('kind','quote').eq('created_by',user.id);
    if(own.error)throw new Error('Não foi possível carregar seus orçamentos.');
    ownQuoteIds=(own.data??[]).map(quote=>quote.id);
  }
  const baseQuery=()=>supabase.from('commercial_documents').select('id,document_number,status,total_cents,delivery_due,created_at,source_quote_id,sale_id').eq('company_id',companyId).eq('branch_id',branchId).eq('kind','order').order('created_at',{ascending:false}).limit(100);
  const results=ownQuoteIds===null?[await baseQuery()]:await Promise.all([
    baseQuery().eq('created_by',user.id),
    baseQuery().in('source_quote_id',ownQuoteIds.length?ownQuoteIds:['00000000-0000-0000-0000-000000000000']),
  ]);
  if(results.some(result=>result.error))throw new Error('Não foi possível carregar pedidos.');
  const data=[...new Map(results.flatMap(result=>result.data??[]).map(doc=>[doc.id,doc])).values()]
    .sort((a,b)=>new Date(b.created_at).getTime()-new Date(a.created_at).getTime()).slice(0,100);
  return <main className="space-y-6"><header><p className="text-xs font-bold uppercase tracking-[.2em] text-[#0065d1]">Comercial Supreme</p><h1 className="mt-1 text-3xl font-bold text-[#0b1b34]">Pedidos de venda</h1><p className="mt-1 text-sm text-[#61728a]">Pedidos diretos ou originados de orçamentos. Estoque e financeiro mudam somente na venda concluída.</p><Link href={`/app/${companyId}/${branchId}/orders/new`} className="mt-4 inline-flex rounded-lg bg-[#075bc5] px-4 py-2 text-sm font-bold text-white">Novo pedido</Link>{membership.role!=='operator'&&<Link className="ml-3 mt-4 inline-flex rounded-lg border border-blue-300 px-4 py-2 text-sm font-semibold text-blue-700" href={`/app/${companyId}/${branchId}/orders/channels`}>Loja virtual e entregas →</Link>}</header>
    <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold">Histórico de pedidos</h2><Link href={`/app/${companyId}/${branchId}/quotes`} className="text-sm font-semibold text-[#075bc5]">Criar orçamento →</Link></div>{data?.length?<div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead className="bg-[#eaf2ff] text-[#244270]"><tr><th className="p-3">Número</th><th className="p-3">Data</th><th className="p-3">Entrega</th><th className="p-3">Situação</th><th className="p-3">Total</th><th className="p-3">Ação</th></tr></thead><tbody>{data.map(doc=><tr key={doc.id} className="border-t border-[#e5eaf1]"><td className="p-3 font-semibold">#{doc.document_number}</td><td className="p-3">{new Date(doc.created_at).toLocaleDateString('pt-BR')}</td><td className="p-3">{doc.delivery_due?new Date(doc.delivery_due).toLocaleDateString('pt-BR',{timeZone:'UTC'}):'—'}</td><td className="p-3">{orderStatus(doc.status)}</td><td className="p-3 font-bold">{formatMoney(doc.total_cents)}</td><td className="p-3"><Link href={`orders/${doc.id}`} className="font-semibold text-[#075bc5]">Abrir</Link></td></tr>)}</tbody></table></div>:<p className="text-sm text-[#71809a]">Nenhum pedido nesta filial.</p>}</section>
  </main>;
}
