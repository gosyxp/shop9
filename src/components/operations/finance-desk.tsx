'use client';

import Link from 'next/link';
import {useState} from 'react';
import {Wallet,CalendarDays,HandCoins,MessagesSquare,CreditCard,Landmark,ChartColumn,TrendingUp,ReceiptText,Banknote} from 'lucide-react';
import {postFinance} from '@/app/finance-desk-actions';
import {type DeskScope,amount,basePath,dateBR,makeQuery} from '@/lib/desk';
import {type FinanceAction,type FinanceData,type FinanceFilter,type Position,type Totals,financeTabs,totalPosition} from '@/lib/finance-desk';
import {formatMoney as money} from '@/lib/money';
import {type Operation,useOperation} from './shared';
import {FinanceEntries,FinanceCreate} from './finance-entries';
import {Cards,Cash,Profit,Calendar} from './finance-reports';

type Props={scope:DeskScope;owner:boolean;company:string;branch:string;canCombine:boolean;filter:FinanceFilter;
  data:FinanceData;position:Position};
export type FinanceTools=Props&{totals:Totals;op:Operation<FinanceAction>;href:(change:Partial<FinanceFilter>)=>string};
const icons=[Wallet,CalendarDays,HandCoins,MessagesSquare,CreditCard,Landmark,ChartColumn];
export function FinanceDesk(props:Props){
  const {scope,filter,branch,position,canCombine}=props;
  const base=basePath(scope),path=base+'/finance/desk';
  const op=useOperation<FinanceAction>(scope,postFinance);
  const {tab,month,all,entry}=filter;
  const tools={...props,op,totals:totalPosition(position),href:(change:Partial<FinanceFilter>)=>path+makeQuery({...filter,...change})};
  const heading=all?'Filiais autorizadas · '+position.branches.length:branch;
  return <main className="tr-control-ledger ops" data-desk="finance">
    <header>
      <div><Link href={base+'/finance'} className="hub-link">Tesouraria · {heading}</Link>
        <h1>Central financeira</h1><p>Posição de {dateBR(position.today)} · Valores em reais</p></div>
      <div className="hub-row"><Link className="hub-link" href={base+'/finance/control'}>Controladoria</Link>
        <Link className="ops-primary" href={path+'?tab=entries#novo'}>Novo lançamento</Link></div>
    </header>
    <nav className="hub-tabs" aria-label="Central financeira">
      {Object.entries(financeTabs).map(([key,label],i)=>{
        const Icon=icons[i];
        return <Link key={key} aria-current={key===tab?'page':undefined} href={path+makeQuery({tab:key,month,
          all:key==='calendar'||key==='summary'?all:''})}><Icon size={18}/>{label}</Link>;
      })}
    </nav>
    {op.notice}
    {!['entries','late'].includes(tab)&&<form action={path} method="get" className="hub-row ops-period">
      <input type="hidden" name="tab" value={tab}/>
      <label>{tab==='cards'?'Mês dos repasses':tab==='cash'?'Mês das retiradas':'Mês de referência'}
        <input name="month" type="month" required min="1900-01" max="2200-12" defaultValue={month.slice(0,7)}/></label>
      {canCombine&&['summary','calendar'].includes(tab)&&<label>Escopo
        <select name="all" defaultValue={all}><option value="">Somente {branch}</option><option value="1">Todas as filiais autorizadas</option></select></label>}
      <button className="secondary">Atualizar período</button>
    </form>}
    {tab==='summary'&&<Summary {...tools}/>}
    {tab==='calendar'&&<Calendar {...tools}/>}
    {tab==='entries'&&!entry&&<FinanceCreate {...tools}/>}
    {(tab==='entries'||tab==='late')&&<FinanceEntries {...tools}/>}
    {tab==='cards'&&<Cards {...tools}/>}
    {tab==='cash'&&<Cash {...tools}/>}
    {tab==='profit'&&<Profit {...tools}/>}
  </main>;
}

export function MoneyCards({totals:t,path,all,month}:{totals:Totals;path:string;all:string;month:string}){
  const tiles=[
    ['Disponível',money(t.available),'Caixa e bancos após reservas','summary',Wallet],
    ['A receber',money(t.receivable),money(t.delinquent)+' em atraso','entries&kind=income',HandCoins],
    ['A pagar',money(t.payable),money(t.overdue)+' vencidos','entries&kind=expense',ReceiptText],
    ['Cartões a receber',money(t.cards),'Líquido dos repasses pendentes','cards',CreditCard],
    ['Lucro estimado',money(t.profit),t.missing||t.uncertain?'Parcial · confira custos e taxas':'Competência '+month.slice(5,7)+'/'+month.slice(0,4),'profit',TrendingUp],
    ['Meta de vendas',t.reached==null?'Sem meta':amount(Math.round(t.reached*10)/10)+'%',t.goal?money(t.sales)+' de '+money(t.goal):'Defina em Resultado e metas','profit',ChartColumn],
    ['Ponto de equilíbrio',money(t.breakEven),'Faturamento mensal planejado','profit',Banknote],
    ['Vencidos',money(t.delinquent+t.overdue),'Contas a pagar e a receber','entries&view=overdue',CalendarDays],
  ] as const;
  return <section className="ops-cards" aria-label="Posição financeira">{tiles.map(([label,total,info,link,Icon])=>
    <Link key={label} className="hub-metric" href={path+'?tab='+(all?'summary&all=1':link)+'&month='+month+(all?'#filiais':'')}>
      <span><Icon size={18}/>{label}</span><strong className={total.startsWith('-')?'negative':''}>{total}</strong>
      <small>{info}</small></Link>)}</section>;
}
function Summary({scope,position,totals:t,filter,href}:FinanceTools){
  const base=basePath(scope),[horizon,set]=useState(30);
  const rows=t.forecast.slice(0,horizon+1);
  const high=Math.max(0,...rows.map(d=>d.balance)),low=Math.min(0,...rows.map(d=>d.balance));
  const extent=Math.max(high-low,1),zero=100*high/extent;
  const [selected,show]=useState(30);
  const row=rows[Math.min(selected,horizon)];
  return <>
    <MoneyCards totals={t} path={base+'/finance/desk'} all={filter.all} month={position.month}/>
    <section className="hub-panel">
      <div className="hub-head"><h2>Previsão de saldo</h2>
        <div className="ops-toggle">{[7,15,30,90].map(n=><button key={n} aria-pressed={horizon===n} className="secondary" type="button"
          onClick={()=>{set(n);show(n)}}>{n} dias</button>)}</div></div>
      <div className="ops-facts">{[7,15,30,90].map(n=><div key={n}>
        <small>Em {n} dias</small><strong className={t.forecast[n].balance<0?'negative':''}>{money(t.forecast[n].balance)}</strong>
      </div>)}</div>
      {t.negative&&<Link className="hub-note negative" href={href({tab:'calendar',day:t.negative.day,month:t.negative.day.slice(0,7)+'-01'})}>
        Saldo negativo previsto em {dateBR(t.negative.day)} · {money(t.negative.balance)}. Conferir calendário.</Link>}
      <div className="ledger-chart" aria-label="Saldo ao fim de cada dia">
        <div className="ledger-zero" style={{top:zero+'%'}}/>
        {rows.map((d,i)=><button type="button" key={d.day} data-loss={d.balance<0} aria-pressed={d===row}
          title={dateBR(d.day)+' · '+money(d.balance)} aria-label={dateBR(d.day)+' · '+money(d.balance)} onClick={()=>show(i)}>
          <span style={{top:(d.balance>0?zero-100*d.balance/extent:zero)+'%',height:100*Math.abs(d.balance)/extent+'%'}}/></button>)}
      </div>
      <div className="hub-head">
        <label>Conferir um dia<select value={row.day} onChange={e=>show(rows.findIndex(d=>d.day===e.target.value))}>
          {rows.map(d=><option key={d.day} value={d.day}>{dateBR(d.day)} · {money(d.balance)}</option>)}</select></label>
        <Link className="hub-link" href={href({tab:'calendar',day:row.day,month:row.day.slice(0,7)+'-01'})}>Ver calendário</Link>
      </div>
      <div role="status" className="hub-note">Em {dateBR(row.day)} · Entradas {money(row.incoming)} · Saídas {money(row.outgoing)} · Cartões {money(row.cards)}
        <br/><strong>Saldo previsto {money(row.balance)}</strong></div>
      <details><summary>Como calculamos o saldo</summary>
        <p>Partimos de caixa e bancos, descontando o bruto dos cartões ainda em trânsito. Somamos os repasses líquidos e os títulos em aberto nas datas de vencimento. Reservamos hoje as contas vencidas e as despesas sem data.</p>
        <p>Ficam fora da previsão os recebimentos em atraso ({money(t.delinquent)}), sem data ({money(t.undatedIn)}) e os repasses atrasados ({money(t.lateCards)}). Atualize os acordos para incluí-los.</p>
        <p>Os saldos e a previsão usam a posição de hoje. O mês selecionado afeta as metas e o resultado.</p>
      </details>
    </section>
    <section className="hub-panel" id="filiais">
      <div className="hub-head"><h2>Fluxo por filial</h2>
        <button type="button" className="secondary" onClick={async()=>{
          const {downloadSheet}=await import('@/lib/workbook');
          downloadSheet('Previsão '+position.today,[['Dia','Receber','Pagar','Cartões líquidos','Saldo final'],
            ...t.forecast.map(d=>[d.day,d.incoming/100,d.outgoing/100,d.cards/100,d.balance/100])]);
        }}>Exportar 90 dias em Excel</button></div>
      {position.branches.map(b=>{
        const s=totalPosition({...position,branches:[b]});
        return <div key={b.id} className="hub-entry">
          <div><Link className="hub-link" href={basePath({...scope,br:b.id})+'/finance/desk?month='+position.month}>{b.name}</Link>
            <small>Receber {money(b.receivable)} · Pagar {money(b.payable)} · Cartões {money(b.cards)}</small></div>
          <div><strong>{money(b.available)} disponíveis</strong><small>Em {horizon} dias · {money(s.forecast[horizon].balance)}</small></div>
        </div>;
      })}
      {filter.all&&<small>O consolidado inclui apenas as filiais permitidas ao seu usuário. Abra uma filial para lançar ou baixar valores.</small>}
    </section>
  </>;
}
