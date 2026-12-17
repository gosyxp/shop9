import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { PrintDocumentButton } from '@/components/print-document-button';
import { transitionOrder,convertOrderToSale } from '@/app/commercial-actions';

export const metadata={title:'Pedido de venda'};
export default async function OrderPage({params}:{params:Promise<{companyId:string;branchId:string;orderId:string}>}){
  const {companyId,branchId,orderId}=await params;
  const {supabase,membership,branch,user}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  const [document,lines,events,customers,sessions]=await Promise.all([
    supabase.from('commercial_documents').select('*').eq('company_id',companyId).eq('branch_id',branchId).eq('id',orderId).eq('kind','order').maybeSingle(),
    supabase.from('commercial_document_lines').select('*').eq('company_id',companyId).eq('branch_id',branchId).eq('document_id',orderId).order('id'),
    supabase.from('commercial_document_events').select('id,from_status,to_status,created_at,details').eq('company_id',companyId).eq('branch_id',branchId).eq('document_id',orderId).order('created_at'),
    supabase.rpc('commercial_customer_summary',{p_document_id:orderId}),
    supabase.from('cash_sessions').select('id,register_name').eq('company_id',companyId).eq('branch_id',branchId).eq('status','open').limit(20),
  ]);
  if(document.error||lines.error||events.error||customers.error||sessions.error)throw new Error('Não foi possível carregar o pedido.');
  const doc=document.data;if(!doc)notFound();
  if(membership.role==='operator'&&doc.created_by!==user.id){
    const source=doc.source_quote_id?await supabase.from('commercial_documents').select('created_by').eq('company_id',companyId).eq('branch_id',branchId).eq('id',doc.source_quote_id).eq('kind','quote').maybeSingle():null;
    if(source?.error||source?.data?.created_by!==user.id)notFound();
  }
  const sellerOptions=doc.seller_id?(await supabase.rpc('salesperson_options',{p_company_id:companyId,p_branch_id:branchId})):null;
  if(sellerOptions?.error)throw new Error('Não foi possível carregar o vendedor.');
  const seller=(sellerOptions?.data as {id:string;code:string;name:string}[]|undefined)?.find(item=>item.id===doc.seller_id);
  const customer=((customers.data??[]) as {name:string}[])[0]?.name??'Cliente cadastrado';
  const deliveryDue=doc.delivery_due?new Date(doc.delivery_due).toLocaleDateString('pt-BR',{timeZone:'UTC'}):'Não informada';
  const manager=['owner','admin','manager'].includes(membership.role);
  const base=`/app/${companyId}/${branchId}`;
  const action=(status:string)=><form action={transitionOrder}><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="document_id" value={orderId}/><input type="hidden" name="status" value={status}/><button className="rounded-xl border border-[#a8c4eb] px-4 py-2 text-sm font-bold text-[#075bc5]">{({confirmed:'Confirmar',picking:'Iniciar separação',ready:'Pronto',delivered:'Entregue',cancelled:'Cancelar'} as Record<string,string>)[status]}</button></form>;
  return <main className="mx-auto max-w-5xl space-y-5"><div className="flex flex-wrap items-center justify-between gap-3 print:hidden"><Link href={`${base}/orders`} className="text-sm font-semibold text-[#075bc5]">← Pedidos</Link><div className="flex items-center gap-3"><Link href={`${base}/orders/${orderId}/pdf`} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-[#075bc5]">Visualizar PDF</Link><Link href={`${base}/orders/${orderId}/pdf?download=1`} className="text-sm font-semibold text-[#075bc5]">Baixar PDF</Link><PrintDocumentButton/></div></div>
    <article className="rounded-2xl border border-[#dce5f1] bg-white p-6 shadow-sm print:border-0 print:shadow-none"><header className="flex flex-wrap justify-between gap-4 border-b border-[#dce5f1] pb-5"><div><strong className="text-2xl text-[#0b3883]">TR Control</strong><p className="text-sm">{membership.company?.trade_name} · {branch.name}</p><p className="text-xs text-[#66788e]">Pedido comercial não fiscal</p></div><div className="text-right"><h1 className="text-2xl font-bold">Pedido #{doc.document_number}</h1><p className="text-sm">Situação: {doc.status}</p><p className="text-sm">Entrega: {deliveryDue}</p></div></header>
      <div className="grid gap-3 py-5 text-sm sm:grid-cols-2"><p><b>Cliente:</b> {customer}</p><p><b>Filial:</b> {branch.name}</p><p><b>Emissão:</b> {new Date(doc.created_at).toLocaleDateString('pt-BR')}</p><p><b>Vendedor:</b> {seller?`${seller.code} · ${seller.name}`:'Não atribuído'}</p></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-[#eaf2ff]"><tr><th className="p-3">Produto</th><th className="p-3">Qtd.</th><th className="p-3">Preço</th><th className="p-3">Desconto</th><th className="p-3">Total</th></tr></thead><tbody>{(lines.data??[]).map(line=><tr key={line.id} className="border-t border-[#e5eaf1]"><td className="p-3">{line.product_name}</td><td className="p-3">{line.quantity} {line.unit}</td><td className="p-3">{formatMoney(line.unit_price_cents)}</td><td className="p-3">{formatMoney(line.discount_cents)}</td><td className="p-3 font-bold">{formatMoney(line.total_cents)}</td></tr>)}</tbody></table></div>
      <div className="mt-5 ml-auto max-w-xs space-y-1 text-sm"><p>Desconto geral: {formatMoney(doc.discount_cents)}</p><p>Acréscimo: {formatMoney(doc.surcharge_cents)}</p><p>Frete: {formatMoney(doc.shipping_cents)}</p><p className="border-t pt-2 text-xl font-bold text-[#0b3883]">Total: {formatMoney(doc.total_cents)}</p></div>
      {doc.payment_terms&&<p className="mt-5 text-sm"><b>Pagamento:</b> {doc.payment_terms}</p>}
      {doc.delivery_terms&&<p className="mt-2 text-sm"><b>Entrega ou retirada:</b> {doc.delivery_terms}</p>}
      {doc.notes&&<p className="mt-2 text-sm"><b>Observações:</b> {doc.notes}</p>}
    </article>
    {manager&&<section className="flex flex-wrap gap-2 print:hidden">{doc.status==='pending'&&<><Link className="rounded-xl border border-[#a8c4eb] px-4 py-2 text-sm font-bold text-[#075bc5]" href={`${base}/orders/${orderId}/edit`}>Editar pedido</Link>{action('confirmed')}{action('cancelled')}</>}{doc.status==='confirmed'&&<>{action('picking')}{action('cancelled')}</>}{doc.status==='picking'&&<>{action('ready')}{action('cancelled')}</>}{doc.status==='ready'&&<>{action('delivered')}{action('cancelled')}</>}{['confirmed','picking','ready','delivered'].includes(doc.status)&&<form action={convertOrderToSale} className="flex flex-wrap items-end gap-2"><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="document_id" value={orderId}/><label className="text-xs font-semibold">Caixa aberto<select name="session_id" required className="mt-1 block h-10 rounded-lg border border-[#a8c4eb] px-2"><option value="">Selecione</option>{(sessions.data??[]).map(session=><option key={session.id} value={session.id}>{session.register_name}</option>)}</select></label><button disabled={!sessions.data?.length} className="h-10 rounded-xl bg-[#047a45] px-4 text-sm font-bold text-white disabled:opacity-50">Converter em venda em dinheiro</button></form>}{doc.status==='converted'&&doc.sale_id&&<Link href={`${base}/pos/sales/${doc.sale_id}`} className="rounded-xl bg-[#eaf2ff] px-4 py-2 text-sm font-semibold text-[#075bc5]">Abrir comprovante</Link>}</section>}
    <section className="rounded-2xl border border-[#dce5f1] bg-white p-5 text-sm print:hidden"><h2 className="font-bold">Histórico</h2>{(events.data??[]).map(event=><p key={event.id} className="mt-2 border-t pt-2">{new Date(event.created_at).toLocaleString('pt-BR')} · {event.details?.action==='revised'?`Pedido revisado · ${formatMoney(event.details.previous_total_cents)} → ${formatMoney(event.details.new_total_cents)}`:`${event.from_status??'Criação'} → ${event.to_status}`}</p>)}</section>
  </main>;
}
