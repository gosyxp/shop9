import Link from 'next/link';
import { formatMoney } from '@/lib/money';

export type FinanceTitaniumData={from:string;to:string;sales_cents:number;gross_margin_cents:number|null;
  operating_expenses_cents:number;managerial_result_cents:number|null;opening_balance_cents:number;
  closing_balance_cents:number;current_balance_cents:number;receipts_cents:number;payments_cents:number;
  due_receivables_30d_cents:number;due_payables_30d_cents:number;overdue_receivables_cents:number;
  overdue_payables_cents:number;available_cents:number;cash_projection_cents:number;pending_cards_cents:number};
const money=(value:number|null)=>value===null?'Custo incompleto':formatMoney(Number(value));
export function FinanceTitaniumOverview({data,base}:{data:FinanceTitaniumData;base:string}){
  const cards=[
    {label:'Vendas líquidas',value:money(data.sales_cents),note:'Faturamento comercial, incluindo devoluções',href:`${base}/reports?from=${data.from}&to=${data.to}`},
    {label:'Recebimentos registrados',value:money(data.receipts_cents),note:'Incluem vendas em cartão antes do repasse',href:'#contas'},
    {label:'Pagamentos efetivos',value:money(data.payments_cents),note:'Saídas registradas em contas financeiras',href:'#pesquisa-despesas'},
    {label:'Saldo disponível agora',value:money(data.available_cents),note:'Caixa e bancos com o saldo bruto de cartões pendentes descontado',href:`${base}/finance/desk`},
    {label:'Margem bruta estimada',value:money(data.gross_margin_cents),note:'Vendas líquidas menos custo conhecido dos produtos',href:`${base}/reports?from=${data.from}&to=${data.to}`},
    {label:'Resultado gerencial estimado',value:money(data.managerial_result_cents),note:'Margem bruta menos despesas manuais e recorrentes',href:'#consulta-despesas'},
  ];
  return <section id="visao-financeira" className="tr-card rounded-2xl border border-[#d4e4f5] bg-white p-5" aria-label="Visão financeira Titanium">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[.14em] text-[#0065D1]">VISÃO GERENCIAL</p><h2 className="mt-1 text-xl font-semibold">Vendas, caixa e compromissos</h2><p className="mt-1 text-xs text-[#71809a]">Dados da filial. Valores de vendas e recebimentos representam fatos diferentes.</p></div>
      <form method="get" className="flex flex-wrap items-end gap-2 text-xs"><label>De<input name="overviewFrom" type="date" required defaultValue={data.from} className="mt-1 block rounded-lg border border-[#dce5ef] p-2"/></label><label>Até<input name="overviewTo" type="date" required defaultValue={data.to} className="mt-1 block rounded-lg border border-[#dce5ef] p-2"/></label><button className="rounded-lg bg-[#0065D1] px-4 py-2.5 font-bold text-white">Aplicar período</button></form></div>
    <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{cards.map(card=><Link key={card.label} href={card.href} className="rounded-xl border border-[#dce5ef] bg-[#f6f9fd] p-4 hover:border-[#88b4e8]"><span className="block text-xs font-semibold text-[#48617d]">{card.label}</span><strong className="mt-2 block text-xl text-[#123458]">{card.value}</strong><small className="mt-1 block text-[#61728a]">{card.note}</small></Link>)}</div>
    <div className="mt-4 grid gap-3 text-sm md:grid-cols-2 xl:grid-cols-4">
      <div><span className="block text-[#61728a]">Saldo contábil inicial</span><strong>{money(data.opening_balance_cents)}</strong></div>
      <div><span className="block text-[#61728a]">Saldo contábil final</span><strong>{money(data.closing_balance_cents)}</strong></div>
      <div><span className="block text-[#61728a]">Despesas operacionais do período</span><strong>{money(data.operating_expenses_cents)}</strong></div>
      <div><span className="block text-[#61728a]">Saldo projetado em 30 dias</span><strong>{money(data.cash_projection_cents)}</strong></div>
    </div>
    <div className="mt-4 grid gap-3 rounded-xl border border-[#dce5ef] p-4 text-sm sm:grid-cols-2"><div><b>Contas a vencer em 30 dias</b><p>Receber: {money(data.due_receivables_30d_cents)} · Pagar: {money(data.due_payables_30d_cents)}</p></div><div><b>Contas vencidas</b><p>Receber: {money(data.overdue_receivables_cents)} · Pagar: {money(data.overdue_payables_cents)}</p></div></div>
    <p className="mt-4 text-xs text-[#61728a]">Cartões pendentes, líquidos de taxas, somam {money(data.pending_cards_cents)}. A projeção usa o saldo disponível com os repasses previstos. Reserva despesas vencidas e sem data e exclui recebimentos atrasados ou sem vencimento. <Link className="underline" href={`${base}/finance/desk?tab=calendar`}>Abrir calendário.</Link> O resultado gerencial considera despesas manuais pela data da despesa e recorrências pelo vencimento. Para incluir perdas de estoque e taxas de cartão, consulte o <Link className="underline" href={`${base}/finance/desk`}>resultado mensal da V3</Link>.</p>
  </section>;
}
