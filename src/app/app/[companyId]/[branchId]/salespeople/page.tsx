import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { SalespersonForm } from '@/components/salesperson-form';
import { SalespersonOperatorLink } from '@/components/salesperson-operator-link';
import { PrintDocumentButton } from '@/components/print-document-button';

export const metadata={title:'Vendedores e desempenho'};
type Seller={id:string;code:string;name:string;contact:string;active:boolean;monthly_goal_cents:number;
  commission_percent:number;commission_fixed_cents:number;operator_user_id:string|null};
type Performance={seller_id:string;seller_name:string;sale_count:number;gross_cents:number;refund_cents:number;
  net_cents:number;ticket_cents:number;goal_cents:number;commission_estimated_cents:number};
export default async function SalespeoplePage({params,searchParams}:{params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{start?:string;end?:string}>}){
  const {companyId,branchId}=await params,{start,end}=await searchParams;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
  const localToday=`${parts.year}-${parts.month}-${parts.day}`,defaultStart=`${parts.year}-${parts.month}-01`;
  const first=z.iso.date().safeParse(start).success?start!:defaultStart;
  const last=z.iso.date().safeParse(end).success?end!:localToday;
  if(first>last)throw new Error('O início deve ser anterior ao fim do período.');
  const [sellers,performance,sales,operatorAccounts]=await Promise.all([
    supabase.from('salespeople').select('id,code,name,contact,active,monthly_goal_cents,commission_percent,commission_fixed_cents,operator_user_id').eq('company_id',companyId).eq('branch_id',branchId).order('name'),
    supabase.rpc('salesperson_performance',{p_company_id:companyId,p_branch_id:branchId,p_start:first,p_end:last}),
    supabase.from('sales').select('id,seller_id,operator_id,total_cents,completed_at').eq('company_id',companyId).eq('branch_id',branchId).eq('status','completed').gte('completed_at',`${first}T03:00:00Z`).lt('completed_at',new Date(Date.parse(`${last}T03:00:00Z`)+86400000).toISOString()).order('completed_at',{ascending:false}).limit(100),
    supabase.rpc('operator_account_options',{p_company_id:companyId,p_branch_id:branchId}),
  ]);
  if(sellers.error||performance.error||sales.error||operatorAccounts.error)throw new Error('Não foi possível carregar vendedores e vendas.');
  const people=(sellers.data??[]) as Seller[],ranking=(performance.data??[]) as Performance[];
  return <main className="space-y-6"><header><p className="text-xs font-bold uppercase tracking-[.2em] text-[#0065d1]">Sales Performance</p><h1 className="mt-1 text-3xl font-bold text-[#0b1b34]">Vendedores</h1><p className="mt-1 text-sm text-[#61728a]">Vendedor e operador de caixa são responsáveis distintos. Indicadores usam vendas concluídas e descontam devoluções.</p></header>
    <div className="flex flex-wrap gap-2 print:hidden"><a href={`/app/${companyId}/${branchId}/salespeople/export?start=${first}&end=${last}`} className="rounded-xl border border-[#bbcee9] bg-white px-4 py-2 text-sm font-semibold text-[#16427b]">Exportar CSV</a><PrintDocumentButton/></div>
    <section className="space-y-3 print:hidden"><h2 className="text-lg font-bold">Cadastrar vendedor</h2><SalespersonForm companyId={companyId} branchId={branchId}/></section>
    <form method="get" className="flex flex-wrap items-end gap-3 rounded-xl border border-[#dce5f1] bg-white p-4 text-xs font-semibold"><label>De<input className="mt-1 block h-10 rounded-lg border px-3" type="date" name="start" defaultValue={first}/></label><label>Até<input className="mt-1 block h-10 rounded-lg border px-3" type="date" name="end" defaultValue={last}/></label><button className="h-10 rounded-lg bg-[#075bc5] px-5 font-bold text-white">Aplicar período</button></form>
    <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="mb-3 text-lg font-bold">Ranking e comissões estimadas</h2>
    <Link href={`/app/${companyId}/${branchId}/finance/control?tab=comissoes`} className="mb-4 inline-block rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white">Conferir e lançar comissões</Link><div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left text-sm"><thead className="bg-[#eaf2ff]"><tr><th className="p-3">Vendedor</th><th className="p-3">Vendas</th><th className="p-3">Bruto</th><th className="p-3">Devoluções</th><th className="p-3">Líquido</th><th className="p-3">Ticket</th><th className="p-3">Meta mensal</th><th className="p-3">Comissão est.</th></tr></thead><tbody>{ranking.map(row=><tr key={row.seller_id} className="border-t"><td className="p-3 font-semibold">{row.seller_name}</td><td className="p-3">{row.sale_count}</td><td className="p-3">{formatMoney(row.gross_cents)}</td><td className="p-3">{formatMoney(row.refund_cents)}</td><td className="p-3 font-bold">{formatMoney(row.net_cents)}</td><td className="p-3">{formatMoney(row.ticket_cents)}</td><td className="p-3">{formatMoney(row.goal_cents)}</td><td className="p-3 text-[#047a45]">{formatMoney(row.commission_estimated_cents)}</td></tr>)}</tbody></table>{!ranking.length&&<p className="p-4 text-sm text-[#61728a]">Nenhum vendedor cadastrado.</p>}</div><p className="mt-3 text-xs text-[#61728a]">A comissão é estimada sobre o valor líquido após devoluções. Não é folha de pagamento nem valor aprovado para pagamento. A meta configurada é mensal.</p></section>
    <section className="space-y-3"><h2 className="text-lg font-bold">Cadastro e regras</h2>{people.map(person=><details key={person.id} className="rounded-xl border border-[#dce5f1] bg-white"><summary className="cursor-pointer p-4 text-sm font-bold">{person.code} · {person.name} · {person.active?'Ativo':'Inativo'} · {person.commission_percent}% + {formatMoney(person.commission_fixed_cents)} por venda</summary><div className="px-4 pb-4"><SalespersonForm companyId={companyId} branchId={branchId} seller={person}/><SalespersonOperatorLink companyId={companyId} branchId={branchId} sellerId={person.id} currentUserId={person.operator_user_id} accounts={(operatorAccounts.data??[]) as {user_id:string;label:string}[]}/></div></details>)}</section>
    <section className="rounded-2xl border border-[#dce5f1] bg-white p-5"><h2 className="mb-3 text-lg font-bold">Últimas vendas com vendedor no período</h2>{(sales.data??[]).filter(sale=>sale.seller_id).length?<div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm"><thead className="bg-[#eaf2ff]"><tr><th className="p-3">Data</th><th className="p-3">Vendedor</th><th className="p-3">Operador</th><th className="p-3">Venda</th><th className="p-3">Valor bruto</th></tr></thead><tbody>{(sales.data??[]).filter(sale=>sale.seller_id).map(sale=><tr key={sale.id} className="border-t"><td className="p-3">{sale.completed_at?new Date(sale.completed_at).toLocaleString('pt-BR'):'—'}</td><td className="p-3">{people.find(person=>person.id===sale.seller_id)?.name??'Vendedor cadastrado'}</td><td className="p-3 font-mono text-xs">{sale.operator_id.slice(0,8)}</td><td className="p-3 font-mono text-xs">{sale.id.slice(0,8)}</td><td className="p-3 font-semibold">{formatMoney(sale.total_cents)}</td></tr>)}</tbody></table></div>:<p className="text-sm text-[#61728a]">Nenhuma venda atribuída a vendedor neste período.</p>}</section>
  </main>;
}
