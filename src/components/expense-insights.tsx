'use client';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { formatMoney } from '@/lib/money';

export type ExpenseInsightsData={total_count:number;period_count:number;today_cents:number;week_cents:number;
  month_cents:number;year_cents:number;prior_month_cents:number;rows:{id:string;description:string;
  category:string|null;responsible_name:string|null;expense_note:string|null;amount_cents:number;
  status:string;paid_cents:number;expense_day:string;payment_kind:string}[]};
type Filters={q:string;category:string;responsible:string;payment:string;from:string;to:string};
const paymentLabel:Record<string,string>={cash:'Dinheiro',bank:'Banco',other:'Outra conta',open:'Pendente',mixed:'Misto'};
const date=(value:string)=>`${value.slice(8,10)}/${value.slice(5,7)}/${value.slice(0,4)}`;
export function ExpenseInsights({data,filters,companyId,branchId}:{data:ExpenseInsightsData;filters:Filters;companyId:string;branchId:string}){
  const [draft,setDraft]=useState(filters),[shown,setShown]=useState(data),[loading,setLoading]=useState(false),[error,setError]=useState('');
  const [revision,setRevision]=useState(0),initial=useRef(true),immediate=useRef(false);
  useEffect(()=>{
    const refresh=()=>{immediate.current=true;setRevision(value=>value+1);};
    window.addEventListener('tr-control-expense-saved',refresh);
    return()=>window.removeEventListener('tr-control-expense-saved',refresh);
  },[]);
  useEffect(()=>{
    if(initial.current){initial.current=false;return;}
    const abort=new AbortController();
    const delay=immediate.current?0:350;immediate.current=false;
    const timer=setTimeout(async()=>{
      setLoading(true);setError('');
      try{
        const query=new URLSearchParams({company:companyId,branch:branchId,...draft});
        const response=await fetch(`/api/finance/expenses?${query}`,{cache:'no-store',signal:abort.signal});
        const payload=await response.json();
        if(!response.ok)throw new Error(payload.error??'Consulta indisponível.');
        if(!abort.signal.aborted)setShown(payload as ExpenseInsightsData);
      }catch(cause){if(!abort.signal.aborted)setError(cause instanceof Error?cause.message:'Consulta indisponível.');}
      finally{if(!abort.signal.aborted)setLoading(false);}
    },delay);
    return()=>{clearTimeout(timer);abort.abort();};
  },[draft,revision,companyId,branchId]);
  const onChange=(event:ChangeEvent<HTMLFormElement>)=>{
    const fields=new FormData(event.currentTarget);
    setDraft({q:String(fields.get('q')??''),category:String(fields.get('category')??''),
      responsible:String(fields.get('responsible')??''),payment:String(fields.get('payment')??'all'),
      from:String(fields.get('from')??''),to:String(fields.get('to')??'')});
  };
  const cards=[['Hoje',data.today_cents],['Semana',data.week_cents],['Mês',data.month_cents],['Ano',data.year_cents]] as const;
  return <section id="pesquisa-despesas" className="finance-insights tr-card" aria-label="Pesquisa inteligente de despesas">
    <div className="finance-insights-heading"><div><p>DESPESAS · PESQUISA INTELIGENTE</p><h2>Veja as despesas por categoria</h2><span>Os totais consideram despesas pagas e pendentes que correspondem à pesquisa.</span></div><strong>{shown.total_count} lançamento(s)</strong></div>
    <form method="get" className="finance-insights-filters" onChange={onChange} onSubmit={event=>{event.preventDefault();immediate.current=true;setRevision(value=>value+1);}}>
      <label>Pesquisar<input name="q" type="search" defaultValue={filters.q} maxLength={120} placeholder="Gasolina, água, manutenção..."/></label>
      <label>Categoria<input name="category" defaultValue={filters.category} maxLength={80} placeholder="Todas"/></label>
      <label>Responsável<input name="responsible" defaultValue={filters.responsible} maxLength={120} placeholder="Todos"/></label>
      <label>Pagamento<select name="payment" defaultValue={filters.payment}><option value="all">Todos</option><option value="cash">Dinheiro</option><option value="bank">Banco</option><option value="other">Outra conta</option><option value="open">Pendente</option></select></label>
      <label>De<input name="from" type="date" defaultValue={filters.from}/></label>
      <label>Até<input name="to" type="date" defaultValue={filters.to}/></label>
      <button>Pesquisar despesas</button>
    </form>
    {loading&&<p role="status" className="finance-insights-limit">Atualizando resultados...</p>}{error&&<p role="alert" className="finance-insights-limit">{error}</p>}
    <div className="finance-insights-metrics">{cards.map(([label],index)=><div key={label}><span>{label}</span><strong>{formatMoney(Number([shown.today_cents,shown.week_cents,shown.month_cents,shown.year_cents][index]))}</strong></div>)}</div>
    <p className="finance-insights-compare">Mês anterior completo: <strong>{formatMoney(Number(shown.prior_month_cents))}</strong> · Mês atual até hoje: <strong>{formatMoney(Number(shown.month_cents))}</strong>. Os períodos têm durações diferentes.</p>
    <div className="finance-insights-list-head"><h3>Lançamentos encontrados</h3><span>{shown.period_count} no período escolhido · até 100 exibidos</span></div>
    {shown.rows.length?<div className="finance-insights-list">{shown.rows.map(row=><div key={row.id}><time>{date(row.expense_day)}</time><div><strong>{row.description}</strong><small>{row.category||'Sem categoria'} · {row.responsible_name||'Responsável não informado'} · {paymentLabel[row.payment_kind]??row.payment_kind}{row.status==='open'&&Number(row.paid_cents)>0?' · Parcial':''}</small>{row.expense_note&&<small>{row.expense_note}</small>}</div><b>{formatMoney(Number(row.amount_cents))}</b></div>)}</div>:<p className="finance-insights-empty">Nenhuma despesa corresponde aos filtros.</p>}
    {shown.period_count>shown.rows.length&&<p className="finance-insights-limit">A lista mostra os 100 lançamentos mais recentes. Refine o período para consultar os demais; os totais permanecem completos.</p>}
  </section>;
}
