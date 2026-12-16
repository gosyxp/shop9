import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { BarChart3, Boxes, CircleDollarSign, FileText, ShoppingCart, Users } from 'lucide-react';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { ExportCsvButton } from '@/components/export-csv-button';
import { PrintButton } from '@/components/print-button';
import { SalesTrend } from '@/components/sales-trend';
import './reports-r21.css';

export const metadata={title:'Central de relatórios'};
type Sales={sale_count:number;revenue_cents:number;average_ticket_cents:number;margin_cents:number|null;top_products:{name:string;quantity:number;revenue_cents:number}[];days:{day:string;sales:number;revenue_cents:number}[]};
type Finance={balance_cents:number;receipts_cents:number;expenses_cents:number;receivable_cents:number;payable_cents:number;overdue_cents:number};
type Stock={active_products:number;critical:number;out_of_stock:number;known_value_cents:number|null};
type Seller={seller_name:string;sale_count:number;net_cents:number;commission_estimated_cents:number};
const dateInZone=(date:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
export default async function ReportsPage({params,searchParams}:{params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{from?:string;to?:string}>}){
  const {companyId,branchId}=await params,{from,to}=await searchParams,{supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const today=dateInZone(new Date());
  const first=z.iso.date().safeParse(from).success?from!:`${today.slice(0,7)}-01`;
  const last=z.iso.date().safeParse(to).success?to!:today;
  if(first>last||Date.parse(last)-Date.parse(first)>366*86400000)throw new Error('Período inválido ou acima de 366 dias.');
  const afterLast=new Date(Date.parse(`${last}T00:00:00Z`)+86400000).toISOString();
  const [sales,finance,stock,sellers,quotes,orders]=await Promise.all([
    supabase.rpc('sales_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:first,p_to:last}),
    supabase.rpc('finance_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:first,p_to:last}),
    supabase.rpc('stock_dashboard',{p_company_id:companyId,p_branch_id:branchId}).single(),
    supabase.rpc('salesperson_performance',{p_company_id:companyId,p_branch_id:branchId,p_start:first,p_end:last}),
    supabase.from('commercial_documents').select('id,status,total_cents,created_at').eq('company_id',companyId).eq('branch_id',branchId).eq('kind','quote').gte('created_at',`${first}T00:00:00Z`).lt('created_at',afterLast).limit(1000),
    supabase.from('commercial_documents').select('id,status,total_cents,created_at').eq('company_id',companyId).eq('branch_id',branchId).eq('kind','order').gte('created_at',`${first}T00:00:00Z`).lt('created_at',afterLast).limit(1000),
  ]);
  if(sales.error||finance.error||stock.error||sellers.error||quotes.error||orders.error)throw new Error('Não foi possível carregar os relatórios.');
  const commercial=sales.data as Sales,financial=finance.data as Finance,inventory=stock.data as Stock,ranking=(sellers.data??[]) as Seller[];
  const quoteRows=quotes.data??[],orderRows=orders.data??[],base=`/app/${companyId}/${branchId}`;
  const cards=[{name:'Vendas',value:formatMoney(commercial.revenue_cents),note:`${commercial.sale_count} venda(s)`,icon:ShoppingCart,color:'text-[#008f4a]'},
    {name:'A receber',value:formatMoney(financial.receivable_cents),note:'Saldo aberto',icon:CircleDollarSign,color:'text-[#075bc5]'},
    {name:'A pagar',value:formatMoney(financial.payable_cents),note:'Saldo aberto',icon:CircleDollarSign,color:'text-[#c3323d]'},
    {name:'Estoque',value:inventory.known_value_cents==null?'Custo incompleto':formatMoney(inventory.known_value_cents),note:`${inventory.active_products} produtos`,icon:Boxes,color:'text-[#5445d8]'},
    {name:'Orçamentos',value:String(quoteRows.length),note:`${quoteRows.filter(row=>row.status==='approved').length} aprovados`,icon:FileText,color:'text-[#b97800]'},
    {name:'Pedidos',value:String(orderRows.length),note:'No período',icon:FileText,color:'text-[#075bc5]'}];
  return <main className="reports-r21 space-y-6"><header className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[.2em] text-[#0065d1]">Gestão / Análise</p><h1 className="mt-1 text-3xl font-bold text-[#0b1b34]">Central de relatórios</h1><p className="mt-1 text-sm text-[#61728a]">Dados registrados desta filial, agrupados por período e permissão.</p></div><div className="flex flex-wrap gap-2"><Link href={`${base}/reports/sales/pdf?from=${first}&to=${last}`} className="rounded-lg bg-[#075bc5] px-4 py-2 text-sm font-bold text-white">PDF de vendas</Link><ExportCsvButton filename={`relatorio-vendas-${first}-${last}.csv`} rows={[["Data","Vendas","Receita líquida em centavos"],...commercial.days.map(day=>[day.day,day.sales,day.revenue_cents])]}/><PrintButton label="Imprimir relatório"/></div></header>
    <form method="get" className="flex flex-wrap items-end gap-3 rounded-2xl border border-[#dce5f1] bg-white p-4 text-sm"><label>De<input className="mt-1 block rounded-lg border border-[#cbd6e5] p-2" type="date" name="from" defaultValue={first} required/></label><label>Até<input className="mt-1 block rounded-lg border border-[#cbd6e5] p-2" type="date" name="to" defaultValue={last} required/></label><button className="rounded-lg bg-[#075bc5] px-5 py-2.5 font-bold text-white">Aplicar período</button></form>
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{cards.map(card=><div key={card.name} className="rounded-2xl border border-[#dce5f1] bg-white p-5 shadow-sm"><card.icon size={25} className={card.color}/><h2 className="mt-3 text-sm font-semibold text-[#61728a]">{card.name}</h2><strong className="mt-1 block text-2xl text-[#0b1b34]">{card.value}</strong><small className="text-[#61728a]">{card.note}</small></div>)}</section>
    <div className="grid gap-4 xl:grid-cols-2"><section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="flex items-center gap-2 text-lg font-bold"><BarChart3 size={20}/> Vendas por dia</h2><SalesTrend days={commercial.days}/><p className="mt-4 text-sm">Ticket médio: <strong>{formatMoney(commercial.average_ticket_cents)}</strong> · Margem estimada: <strong>{commercial.margin_cents==null?'Custo incompleto':formatMoney(commercial.margin_cents)}</strong></p></section>
      <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="flex items-center gap-2 text-lg font-bold"><CircleDollarSign size={20}/> Financeiro</h2><dl className="mt-4 space-y-2 text-sm">{[['Recebimentos',financial.receipts_cents],['Despesas pagas',financial.expenses_cents],['A receber',financial.receivable_cents],['A pagar',financial.payable_cents],['Vencidos',financial.overdue_cents],['Saldo das contas',financial.balance_cents]].map(([label,value])=><div key={label} className="flex justify-between border-b pb-2"><dt>{label}</dt><dd className="font-bold">{formatMoney(Number(value))}</dd></div>)}</dl><Link href={`${base}/finance`} className="mt-4 inline-block text-sm font-bold text-[#075bc5]">Abrir financeiro →</Link></section>
      <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="flex items-center gap-2 text-lg font-bold"><ShoppingCart size={20}/> Produtos mais vendidos</h2>{commercial.top_products.length?<div className="mt-4 space-y-2 text-sm">{commercial.top_products.map(row=><div key={row.name} className="flex justify-between gap-2 border-b pb-2"><span>{row.name} · {row.quantity} un</span><strong>{formatMoney(row.revenue_cents)}</strong></div>)}</div>:<p className="mt-4 text-sm text-[#61728a]">Sem produtos vendidos.</p>}<Link href={`${base}/stock`} className="mt-4 inline-block text-sm font-bold text-[#075bc5]">Estoque: {inventory.critical} críticos, {inventory.out_of_stock} sem saldo →</Link></section>
      <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="flex items-center gap-2 text-lg font-bold"><Users size={20}/> Vendedores e comissões</h2>{ranking.length?<div className="mt-4 space-y-2 text-sm">{ranking.map(row=><div key={row.seller_name} className="flex flex-wrap justify-between gap-2 border-b pb-2"><span>{row.seller_name} · {row.sale_count} vendas</span><strong>{formatMoney(row.net_cents)} · comissão est. {formatMoney(row.commission_estimated_cents)}</strong></div>)}</div>:<p className="mt-4 text-sm text-[#61728a]">Sem vendedores com vendas no período.</p>}<Link href={`${base}/salespeople`} className="mt-4 inline-block text-sm font-bold text-[#075bc5]">Ver ranking e exportar CSV →</Link></section></div>
    <p className="text-xs text-[#61728a]">O relatório usa o período selecionado para vendas, recebimentos e documentos. Saldo financeiro, contas em aberto e estoque mostram a posição atual. A comissão é estimada e não representa pagamento aprovado. Orçamentos e pedidos exibem até 1.000 registros no período.</p></main>;
}

