import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { CustomerForm } from '@/components/customer-form';

export const metadata={title:'Ficha do cliente'};
export default async function CustomerPage({params}:{params:Promise<{companyId:string;branchId:string;customerId:string}>}){
  const {companyId,branchId,customerId}=await params;
  if(!z.uuid().safeParse(customerId).success)notFound();
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const [customerResult,metricsResult,entriesResult,salesResult]=await Promise.all([
    supabase.from('customers').select('id,name,email,phone,classification,preferences,credit_limit_cents,active')
      .eq('company_id',companyId).eq('id',customerId).maybeSingle(),
    supabase.rpc('customer_metrics',{p_company_id:companyId,p_branch_id:branchId,p_customer_id:customerId}),
    supabase.from('financial_entries').select('id,amount_cents,paid_cents,due_at,status,created_at')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('customer_id',customerId)
      .eq('kind','income').order('created_at',{ascending:false}).limit(50),
    supabase.from('sales').select('id,total_cents,status,completed_at').eq('company_id',companyId)
      .eq('branch_id',branchId).eq('customer_id',customerId).order('completed_at',{ascending:false}).limit(50),
  ]);
  if(customerResult.error||metricsResult.error||entriesResult.error||salesResult.error)
    throw new Error('Não foi possível carregar a ficha do cliente.');
  const customer=customerResult.data;
  if(!customer)notFound();
  const metrics=metricsResult.data as {sales:number;revenue_cents:number;average_ticket_cents:number;last_purchase:string|null;debt_cents:number};
  return <main className="space-y-6"><header><Link href={`/app/${companyId}/${branchId}/customers`} className="text-xs font-semibold text-[#005DB8]">← Clientes</Link><h1 className="mt-3 text-3xl font-semibold tracking-[-.05em]">{customer.name}</h1><p className="mt-2 text-sm text-[#71809a]">Histórico e caderneta da filial atual.</p></header>
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[['Compras concluídas',String(metrics.sales)],['Faturamento líquido',formatMoney(metrics.revenue_cents)],['Ticket médio',metrics.sales?formatMoney(metrics.average_ticket_cents):'—'],['Saldo devedor',formatMoney(metrics.debt_cents)]].map(([label,value])=><div key={label} className="tr-card rounded-xl border border-[#e3e9f1] bg-white p-4"><span className="text-xs text-[#71809a]">{label}</span><strong className="mt-2 block text-xl">{value}</strong></div>)}</section>
    <p className="text-xs text-[#71809a]">Última compra: {metrics.last_purchase?new Date(metrics.last_purchase).toLocaleString('pt-BR'):'Nenhuma nesta filial'} · Limite de crédito da empresa: {formatMoney(customer.credit_limit_cents)}</p>
    <section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-5"><h2 className="mb-4 font-semibold">Editar cadastro</h2><CustomerForm companyId={companyId} branchId={branchId} customer={customer}/></section>
    <div className="grid gap-5 xl:grid-cols-2"><section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-5"><h2 className="font-semibold">Caderneta recente</h2>{entriesResult.data?.length?<div className="mt-3 divide-y divide-[#edf1f6]">{entriesResult.data.map(entry=><div key={entry.id} className="flex justify-between gap-2 py-3 text-sm"><span>{entry.due_at??'Sem vencimento'} · {entry.status==='open'?'Em aberto':'Liquidado'}</span><strong>{formatMoney(Number(entry.amount_cents)-Number(entry.paid_cents))}</strong></div>)}</div>:<p className="mt-3 text-sm text-[#71809a]">Sem lançamentos nesta filial.</p>}</section><section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-5"><h2 className="font-semibold">Vendas recentes</h2>{salesResult.data?.length?<div className="mt-3 divide-y divide-[#edf1f6]">{salesResult.data.map(sale=><div key={sale.id} className="flex justify-between gap-2 py-3 text-sm"><Link href={`/app/${companyId}/${branchId}/pos/sales/${sale.id}`} className="text-[#005DB8]">{sale.completed_at?new Date(sale.completed_at).toLocaleDateString('pt-BR'):'Suspensa'}</Link><strong>{formatMoney(sale.total_cents)}</strong></div>)}</div>:<p className="mt-3 text-sm text-[#71809a]">Sem vendas nesta filial.</p>}</section></div>
  </main>;
}
