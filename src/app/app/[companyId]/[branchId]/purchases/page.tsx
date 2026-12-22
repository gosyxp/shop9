import Link from 'next/link';
import { ReceivingPages } from '@/components/receiving-pages';
import { loadPurchasePage, pageNumber, purchaseDetails } from '@/lib/receiving-pages';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { PurchaseForm } from '@/components/purchase-form';
import './purchases-r21.css';

export const metadata={title:'Compras e abastecimento'};
type Product={id:string;name:string;unit:string};
type Supplier={id:string;name:string};
type Request={id:string;products:{name:string;unit:string}|{name:string;unit:string}[]|null;product_id:string;quantity:number;received_quantity:number;origin:string;status:string;selected_quote_id:string|null;created_at:string};
type Quote={id:string;request_id:string;supplier_id:string;unit_cost_cents:number};
type Receipt={id:string;request_id:string;quantity:number;amount_cents:number;received_at:string};
const labels:Record<string,string>={requested:'Solicitada',approved:'Aprovada',ordered:'Pedido emitido',partial:'Recebimento parcial',received:'Recebida',cancelled:'Cancelada'};
export default async function PurchasesPage({params,searchParams}:{params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{product?:string;quantity?:string;origin?:string;request?:string;page?:string;pending?:string}>}){
  const {companyId,branchId}=await params;
  const query=await searchParams;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const requestId=z.uuid().optional().catch(undefined).parse(query.request);
  const page=requestId?1:pageNumber(query.page);
  const pending=query.pending==='1';
  const [productResult,supplierResult,requestResult]=await Promise.all([
    supabase.from('products').select('id,name,unit').eq('company_id',companyId).eq('branch_id',branchId).eq('active',true).eq('kind','product').order('name').limit(500),
    supabase.from('suppliers').select('id,name').eq('company_id',companyId).eq('active',true).order('name').limit(200),
    loadPurchasePage(supabase,{companyId,branchId,page,pending,request:requestId}),
  ]);
  if(productResult.error||supplierResult.error||requestResult.error)
    throw new Error('Não foi possível carregar compras e abastecimento.');
  const products=(productResult.data??[]) as Product[];
  const suppliers=(supplierResult.data??[]) as Supplier[];
  const requests=(requestResult.data??[]) as Request[];
  const [quotes,receipts]=await purchaseDetails(supabase,companyId,branchId,requests.map(row=>row.id)) as [Quote[],Receipt[]];
  const names=new Map(suppliers.map(supplier=>[supplier.id,supplier.name]));
  const missing=[...new Set(quotes.map(quote=>quote.supplier_id).filter(id=>!names.has(id)))];
  for(let i=0;i<missing.length;i+=100){
    const extra=await supabase.from('suppliers').select('id,name').eq('company_id',companyId).in('id',missing.slice(i,i+100));
    if(extra.error)throw new Error('Não foi possível carregar os fornecedores da compra.');
    for(const supplier of extra.data??[])names.set(supplier.id,supplier.name);
  }
  const defaultProduct=z.uuid().safeParse(query.product).success&&products.some(p=>p.id===query.product)?query.product:undefined;
  const parsedQuantity=Number(query.quantity);
  const defaultQuantity=Number.isFinite(parsedQuantity)&&parsedQuantity>0?parsedQuantity:undefined;
  const origin=query.origin==='replenishment'&&defaultProduct?'replenishment':'manual';
  const metrics=[{label:'Nesta página',value:requests.length,tone:'blue'},{label:'Aguardando cotação',value:requests.filter(request=>request.status==='requested').length,tone:'amber'},{label:'Pedidos em aberto',value:requests.filter(request=>['approved','ordered','partial'].includes(request.status)).length,tone:'cyan'},{label:'Recebidas',value:requests.filter(request=>request.status==='received').length,tone:'green'}];
  return <main className="purchases-r21 space-y-6"><header><p className="text-xs font-bold uppercase tracking-[.16em] text-[#0065D1]">Abastecimento</p><h1 className="mt-2 text-3xl font-semibold tracking-[-.05em]">Compras</h1><p className="mt-2 text-sm text-[#71809a]">Solicite, cote, aprove e receba. Cada solicitação corresponde a um produto. A compra exige aprovação.</p><Link className="mt-3 inline-block rounded-xl bg-[#075fc8] px-4 py-3 text-sm font-semibold text-white" href={`/app/${companyId}/${branchId}/purchases/coverage`}>Planejar reposição</Link></header>
    <section className="purchases-r21-metrics" aria-label="Resumo da página de solicitações">{metrics.map(metric=><div key={metric.label} className={`purchases-r21-metric ${metric.tone}`}><strong>{metric.value}</strong><span>{metric.label}</span></div>)}</section>
    <div className="grid gap-5 xl:grid-cols-2"><section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-5"><h2 className="mb-4 font-semibold">Nova solicitação</h2><PurchaseForm companyId={companyId} branchId={branchId} intent="request" products={products} defaultProduct={defaultProduct} defaultQuantity={defaultQuantity} origin={origin}/></section><section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-5"><h2 className="mb-4 font-semibold">Fornecedor</h2><PurchaseForm companyId={companyId} branchId={branchId} intent="supplier"/></section></div>
    <section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-5" id="registros"><h2 className="font-semibold">Solicitações e pedidos</h2><p className="mt-1 text-xs text-[#71809a]">O recebimento atualiza estoque e gera conta a pagar na mesma transação.</p>
      <ReceivingPages page={page} pending={pending} count={requestResult.count??0}/>
      {requests.length?<div className="mt-4 space-y-3">{requests.map(request=>{
        const product=Array.isArray(request.products)?request.products[0]:request.products;
        const requestQuotes=quotes.filter(q=>q.request_id===request.id);
        const selected=requestQuotes.find(q=>q.id===request.selected_quote_id);
        const supplier=selected&&names.get(selected.supplier_id);
        const remaining=Number((Number(request.quantity)-Number(request.received_quantity)).toFixed(4));
        const requestReceipts=receipts.filter(r=>r.request_id===request.id);
        return <details open={request.id===requestId} key={request.id} className="rounded-xl border border-[#e3e9f1] p-4"><summary className="flex cursor-pointer flex-wrap justify-between gap-2 text-sm"><span><strong>{product?.name??'Produto'}</strong><span className="ml-2 text-[#71809a]">{request.quantity} {product?.unit??''} · {request.origin==='replenishment'?'Reposição':'Manual'}</span></span><span className="font-semibold text-[#005DB8]">{labels[request.status]??request.status}</span></summary>
          <div className="mt-4 grid gap-4 text-xs lg:grid-cols-2"><div><p>Solicitada em {new Date(request.created_at).toLocaleString('pt-BR')} · Recebido: {request.received_quantity} {product?.unit??''}</p>{selected&&<p className="mt-2">Fornecedor: {supplier??'Fornecedor'} · Custo unitário: {formatMoney(selected.unit_cost_cents)}</p>}{requestReceipts.length>0&&<div className="mt-3 space-y-1"><strong>Histórico de recebimentos</strong>{requestReceipts.map(receipt=><p key={receipt.id}>{new Date(receipt.received_at).toLocaleString('pt-BR')} · {receipt.quantity} {product?.unit??''} · {formatMoney(receipt.amount_cents)}</p>)}</div>}</div>
            <div className="space-y-4">{request.status==='requested'&&<><div><h3 className="mb-2 font-semibold">Cotação</h3><PurchaseForm companyId={companyId} branchId={branchId} intent="quote" requestId={request.id} suppliers={suppliers}/></div><div><h3 className="mb-2 font-semibold">Aprovação</h3><PurchaseForm companyId={companyId} branchId={branchId} intent="approve" requestId={request.id} quotes={requestQuotes.map(q=>({id:q.id,supplierName:names.get(q.supplier_id)??'Fornecedor',cost:formatMoney(q.unit_cost_cents)}))}/></div></>}
              {request.status==='approved'&&<PurchaseForm companyId={companyId} branchId={branchId} intent="order" requestId={request.id}/>}
              {['ordered','partial'].includes(request.status)&&<PurchaseForm companyId={companyId} branchId={branchId} intent="receive" requestId={request.id} remaining={remaining}/>}
              {['requested','approved','ordered'].includes(request.status)&&<details><summary className="cursor-pointer font-semibold text-[#b42318]">Cancelar solicitação</summary><div className="mt-3"><PurchaseForm companyId={companyId} branchId={branchId} intent="cancel" requestId={request.id}/></div></details>}
            </div></div></details>;
      })}</div>:<p className="mt-4 text-sm text-[#71809a]">Nenhuma solicitação nesta página.</p>}
    </section></main>;
}
