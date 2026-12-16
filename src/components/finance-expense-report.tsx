import { ExportCsvButton } from '@/components/export-csv-button';
import { PrintButton } from '@/components/print-button';
import { formatMoney } from '@/lib/money';

type Expense = {
  id: string;
  description: string;
  amount_cents: number;
  paid_cents: number;
  created_at: string;
  due_at: string | Date | null;
  counterparty: string | null;
  responsible_name: string | null;
  category: string | null;
  status: string;
};

export function FinanceExpenseReport({month,category,status,rows,count}:{month:string;category:string;status:string;rows:Expense[];count:number}){
  const dueDate=(value:string|Date|null)=>value?new Date(value).toLocaleDateString('pt-BR',{timeZone:'UTC'}):'—';
  const complete=count<=rows.length;
  const total=rows.reduce((sum,row)=>sum+Number(row.amount_cents),0);
  const csvRows:(string|number|null)[][]=[
    ['Data do lançamento','Descrição','Categoria','Pessoa vinculada','Responsável','Vencimento','Situação','Valor (R$)'],
    ...rows.map(row=>[
      new Date(row.created_at).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}),
      row.description,row.category,row.counterparty,row.responsible_name,dueDate(row.due_at),row.status==='open'?'Em aberto':'Liquidado',
      (Number(row.amount_cents)/100).toFixed(2).replace('.',','),
    ]),
  ];
  return <section id="consulta-despesas" className="tr-card scroll-mt-24 rounded-2xl border border-[#e3e9f1] bg-white p-5" aria-label="Consulta de despesas">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.14em] text-[#0065D1]">Finance 360°</p><h2 className="mt-1 text-xl font-semibold">Despesas por categoria</h2><p className="mt-1 text-xs text-[#71809a]">Data do registro e valor lançado; liquidação financeira é exibida separadamente.</p></div><div className="flex gap-2"><PrintButton label="Imprimir consulta"/><ExportCsvButton rows={csvRows} filename={`tr-control-despesas-${month}.csv`}/></div></div>
    <form method="get" className="mt-5 grid gap-3 sm:grid-cols-[150px_minmax(150px,1fr)_150px_auto] sm:items-end">
      <label className="text-xs font-semibold">Mês<input type="month" name="month" defaultValue={month} required className="mt-1 block w-full rounded-lg border border-[#dce5ef] bg-white px-3 py-2 text-sm"/></label>
      <label className="text-xs font-semibold">Categoria<input name="category" defaultValue={category} maxLength={80} placeholder="Ex.: COMBUSTÍVEL" className="mt-1 block w-full rounded-lg border border-[#dce5ef] bg-white px-3 py-2 text-sm"/></label>
      <label className="text-xs font-semibold">Situação<select name="expenseStatus" defaultValue={status} className="mt-1 block w-full rounded-lg border border-[#dce5ef] bg-white px-3 py-2 text-sm"><option value="all">Todas</option><option value="open">Em aberto</option><option value="settled">Liquidado</option></select></label>
      <button className="rounded-lg bg-[#0065D1] px-5 py-2.5 text-xs font-bold text-white">Consultar</button>
    </form>
    <div className="mt-5 grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-[#dce5ef] bg-[#f6f9fd] p-4"><span className="text-xs text-[#60718b]">Lançamentos encontrados</span><strong className="mt-1 block text-xl">{count}</strong></div><div className="rounded-xl border border-[#dce5ef] bg-[#f6f9fd] p-4"><span className="text-xs text-[#60718b]">Total {complete?'do mês filtrado':'dos registros exibidos'}</span><strong className="mt-1 block text-xl">{formatMoney(total)}</strong></div><div className="rounded-xl border border-[#dce5ef] bg-[#f6f9fd] p-4"><span className="text-xs text-[#60718b]">Período</span><strong className="mt-1 block text-lg">{month.slice(5)}/{month.slice(0,4)}</strong></div></div>
    {!complete&&<p role="status" className="mt-3 text-xs text-[#a15e00]">A consulta exibe os primeiros 1.000 registros. O total mostrado é parcial; refine os filtros para uma apuração completa.</p>}
    {rows.length?<div className="mt-4 overflow-x-auto"><table className="w-full min-w-[850px] border-collapse text-left text-xs"><thead className="bg-[#edf3fb] text-[#273550]"><tr>{['Data','Descrição','Categoria','Pessoa vinculada','Responsável','Vencimento','Situação','Valor'].map(label=><th key={label} className="border-b border-[#dce5ef] px-3 py-2">{label}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.id} className="border-b border-[#e9eef5]"><td className="whitespace-nowrap px-3 py-2">{new Date(row.created_at).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})}</td><td className="px-3 py-2">{row.description}</td><td className="px-3 py-2">{row.category||'Não informada'}</td><td className="px-3 py-2">{row.counterparty||'Não informada'}</td><td className="px-3 py-2">{row.responsible_name||'Não informado'}</td><td className="px-3 py-2">{dueDate(row.due_at)}</td><td className="px-3 py-2">{row.status==='open'?'Em aberto':'Liquidado'}</td><td className="whitespace-nowrap px-3 py-2 font-semibold">{formatMoney(row.amount_cents)}</td></tr>)}</tbody></table></div>:<p className="mt-5 rounded-xl border border-dashed border-[#cbd5e1] p-6 text-center text-sm text-[#71809a]">Nenhuma despesa encontrada para os filtros selecionados.</p>}
    <p className="mt-4 text-xs text-[#71809a]">O responsável é informado nos lançamentos manuais novos. Registros anteriores podem aparecer como “Não informado”.</p>
  </section>;
}
