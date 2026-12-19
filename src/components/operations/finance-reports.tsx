'use client';

import Link from 'next/link';
import {useState} from 'react';
import {CalendarDays,BadgePercent,Store,Landmark,ReceiptText} from 'lucide-react';
import {countLabel,amount,basePath,dateBR,decimalBR,grossMargin,momentBR} from '@/lib/desk';
import {type Card,methods,shiftMonth} from '@/lib/finance-desk';
import {formatMoney as money,parseMoney} from '@/lib/money';
import type {FinanceTools} from './finance-desk';
import {AccountForm,AccountSelect,FinanceEntries,FinanceExport} from './finance-entries';
import {askForm,Pager,value} from './shared';

export function Calendar(tools:FinanceTools){
  const {data,position,totals:t,filter,href,scope}=tools;
  const offset=new Date(position.month+'T12:00:00Z').getUTCDay();
  const active=t.calendar.find(c=>c.day===filter.day);
  const change=(by:number)=>href({month:shiftMonth(position.month,by),page:1,day:''});
  return <>
    <section className="hub-panel" id="calendario">
      <div className="hub-head">
        <Link className="hub-link" href={change(-1)}>Mês anterior</Link>
        <h2 className="ops-inline"><CalendarDays size={20}/>{new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(position.month))}</h2>
        <Link className="hub-link" href={change(1)}>Próximo mês</Link>
      </div>
      <div className="ops-chips"><span className="positive">+ A receber</span><span className="negative">− A pagar</span><span>Cartões líquidos</span></div>
      <div className="ops-calendar">
        {['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map(w=><strong key={w}>{w}</strong>)}
        {Array.from({length:offset},(_,i)=><div key={i}/>)}
        {t.calendar.map(d=><Link key={d.day} href={href({day:d.day,page:1})+'#dia'} aria-current={d===active?'date':undefined}
          data-today={d.day===data.today} data-active={!!d.count}
          aria-label={dateBR(d.day)+' · Receber '+money(d.incoming)+' · Pagar '+money(d.outgoing)+' · Cartões '+money(d.cards)}>
          <b>{Number(d.day.slice(-2))}</b>
          <span className="ops-day-tally">{d.count||''}</span>
          {!!d.incoming&&<small className="positive">+ {money(d.incoming)}</small>}
          {!!d.outgoing&&<small className="negative">− {money(d.outgoing)}</small>}
          {!!d.cards&&<small>Cartão {money(d.cards)}</small>}
        </Link>)}
      </div>
      <small>Escolha uma data para conferir os lançamentos. Em telas menores, o número abaixo do dia indica quantos vencimentos e repasses estão previstos.</small>
      {active&&<div id="dia" className="hub-note">
        <strong>{dateBR(active.day)} · Saldo do dia {money(active.incoming-active.outgoing+active.cards)}</strong>
        <p>Receber {money(active.incoming)} · Pagar {money(active.outgoing)} · Cartões {money(active.cards)}</p>
      </div>}
      {active&&filter.all&&position.branches.map(b=>{
        const c=b.calendar.find(d=>d.day===active.day);
        return c?<div className="hub-entry" key={b.id}><div><strong>{b.name}</strong><small>Receber {money(c.incoming)} · Pagar {money(c.outgoing)} · Cartões {money(c.cards)}</small></div>
          <Link className="hub-link" href={basePath({...scope,br:b.id})+'/finance/desk?tab=calendar&month='+filter.month+'&day='+active.day+'#dia'}>Conferir filial</Link></div>:null;
      })}
    </section>
    {active&&!filter.all&&<>
      <FinanceEntries {...tools}/>
      {!!data.cardCount&&<section className="hub-panel"><h2>Cartões do dia</h2>
        {data.cards?.map(c=><div key={c.payment+c.part} className="hub-entry"><div>{c.provider||methods[c.method]} · {c.reference}</div>
          <strong>{money(c.net)}</strong></div>)}
        <Link className="hub-link" href={href({tab:'cards',page:1,day:''})}>Conferir agenda completa</Link>
        <Pager size={30} count={data.cardCount} page={filter.page} href={page=>href({page})+'#dia'}/>
      </section>}
    </>}
  </>;
}

function PendingCard({card:c,tools:{data,op,scope}}:{card:Card;tools:FinanceTools}){
  const [raw,set]=useState(decimalBR(Math.abs(c.reviewed??c.net)));
  const gross=c.gross,net=c.net;
  const input=parseMoney(raw);
  const actual=input===null?null:gross<0?-input:input;
  const difference=actual!=null&&actual!==net;
  const review=difference&&actual===c.reviewed;
  const plans=data.plans?.filter(p=>p.method===c.method)||[];
  const submit=askForm(f=>{
    if(actual===null||actual>gross||(gross<0&&actual!==gross))return op.fail('Confira o valor do repasse.');
    const reason=value(f,'reason');
    op.run('deposit',{payment:c.payment,part:c.part,expected:c.net,gross:c.gross,actual,reason,account:value(f,'account')},
      'Conferência registrada.',difference&&!review?'Guardar a divergência para revisar, sem alterar o saldo?':
        'Confirmar movimento de '+money(actual)+' na conta selecionada?'+(review?' A diferença será registrada no histórico.':''),
      result=>op.message(result.confirmed?'Repasse confirmado e lançado na conta.':'Diferença registrada. Verifique com a operadora antes de aceitar.'));
  });
  return <article className="ops-title">
    <div className="hub-head">
      <div><strong>{c.provider||'Sem plano'} · {methods[c.method]}</strong>
        <small>{c.part===0?'Estorno após repasse':'Parcela '+c.part+' de '+c.parts} · {dateBR(c.due)}</small>
        <Link className="hub-link" href={basePath(scope)+'/pos/sales/'+c.sale}>{c.reference}</Link></div>
      <div><strong>{money(net)} líquidos</strong>
        <small>Bruto {money(gross)} · Taxa {money(c.fee)} {c.fee_bps!=null?'('+amount(c.fee_bps/100)+'%)':'a confirmar'}</small></div>
    </div>
    {!c.provider&&<small>Sem tarifa contratada. A previsão considera taxa zero até você associar um plano.</small>}
    {c.reviewed!=null&&<strong className="negative">Diferença em aberto · {money(c.reviewed-c.net)} · Informado {money(c.reviewed)}</strong>}
    {c.part===1&&plans.length>0&&<details><summary>Associar plano a esta venda</summary>
      <form className="hub-row" onSubmit={askForm(f=>op.run('assign',{payment:c.payment,plan:value(f,'plan')},
        'Prazo e taxas desta venda atualizados.','Recalcular todas as parcelas desta venda com o plano escolhido?'))}>
        <label>Plano de taxas<select name="plan">{plans.map(p=><option key={p.id} value={p.id}>{p.name} · {amount(p.fee_bps/100)}%</option>)}</select></label>
        <button disabled={op.pending}>Aplicar à venda</button>
      </form>
    </details>}
    {c.ready?<details><summary>{c.reviewed!=null?'Revisar diferença':'Conferir repasse'}</summary>
      <form className="hub-grid" onSubmit={submit}>
        <AccountSelect label="Conta do repasse" accounts={data.accounts.filter(a=>a.kind!=='other'&&!a.method)}/>
        <label>{gross<0?'Valor debitado':'Valor recebido'} (R$)<input required inputMode="decimal" value={raw} readOnly={gross<0} onChange={e=>set(e.target.value)}/></label>
        {review&&<label>Justificativa da diferença<input name="reason" required minLength={5} maxLength={250}/></label>}
        <button disabled={op.pending}>{review?'Aceitar diferença':difference?'Registrar divergência':'Confirmar repasse'}</button>
      </form>
    </details>:<small>Confirme as parcelas anteriores primeiro.</small>}
  </article>;
}
export function Cards(tools:FinanceTools){
  const {scope,data,op,filter,href,totals}=tools,base=basePath(scope);
  return <>
    <section className="hub-panel">
      <div className="hub-head"><h2 className="ops-inline"><BadgePercent size={20}/> Taxas das maquininhas</h2>
        <Link className="hub-link" href={base+'/pos'}>Frente de caixa</Link></div>
      <p>Escolha um plano padrão por modalidade. A taxa incide sobre o bruto e o prazo usa dias corridos. O crédito parcelado acrescenta 30 dias entre repasses.</p>
      {data.plans?.map(p=><div key={p.id} className="hub-entry"><div><strong>{p.name} · {methods[p.method]}</strong>
        <small>{p.preferred?'Padrão para novas vendas':'Disponível para associação manual'}</small></div>
        <strong>{amount(p.fee_bps/100)}% · {p.delay_days} dias</strong></div>)}
      <form className="hub-grid" onSubmit={askForm((f,node)=>{
        const rate=parseMoney(value(f,'rate'));
        if(rate===null||rate>=10000)return op.fail('Use uma taxa de 0 a 99,99%.');
        op.run('plan',{rate,delay:Number(value(f,'delay')),method:value(f,'method'),name:value(f,'name'),preferred:f.has('preferred')},
          'Plano salvo. Repasses existentes mantêm as taxas anteriores.',
          'Salvar as condições da maquininha? O mesmo nome e modalidade atualizam o plano.',()=>node.reset());
      })}>
        <label>Maquininha ou plano<input name="name" required minLength={2} maxLength={80}/></label>
        <label>Modalidade<select name="method"><option value="credit_card">Crédito</option><option value="debit_card">Débito</option></select></label>
        <label>Taxa (%)<input name="rate" required placeholder="2,50" inputMode="decimal"/></label>
        <label>Prazo em dias<input type="number" required name="delay" min="0" max="365" defaultValue={30}/></label>
        <label className="ops-check"><input type="checkbox" name="preferred" defaultChecked/>Usar nas próximas vendas</label>
        <button disabled={op.pending}>Salvar plano</button>
      </form>
    </section>
    <section className="hub-panel">
      <div className="hub-head"><h2>Agenda de cartões · {data.cardCount}</h2><strong>{money(totals.cards)} a receber</strong></div>
      <form method="get" className="hub-row" action={base+'/finance/desk'}>
        <input name="tab" type="hidden" value="cards"/><input name="month" type="hidden" value={filter.month}/>
        <label className="ops-grow">Venda, referência ou maquininha<input type="search" name="q" maxLength={120} defaultValue={filter.q}/></label>
        <button>Filtrar agenda</button>
      </form>
      <AccountForm op={op}/>
      {data.cards?.map(c=><PendingCard key={[c.payment,c.part,c.net,c.reviewed].join('-')} card={c} tools={tools}/>)}
      {!data.cardCount&&<p>Sem repasses em aberto para a pesquisa.</p>}
      <Pager size={30} page={filter.page} count={data.cardCount||0} href={page=>href({page})}/>
    </section>
    <section className="hub-panel">
      <h2>Repasses confirmados no mês</h2>
      {data.deposits?.map(d=><div className="hub-entry" key={d.id}>
        <div><strong>{d.reference} · {d.account}</strong><small>{momentBR(d.at)} · {d.part?'Parcela '+d.part:'Estorno'}</small>
          {d.reason&&<small>{d.reason}</small>}</div>
        <div><strong>{money(d.actual)}</strong><small>Taxa efetiva {money(d.gross-d.actual)} · Diferença {money(d.actual-d.expected)}</small></div>
      </div>)}
      {!data.deposits?.length&&<p>Sem repasses confirmados neste mês.</p>}
    </section>
  </>;
}

export function Cash({data,filter,op,owner,href}:FinanceTools){
  const draws=data.draws||[],posting=data.accounts.filter(a=>!a.method&&a.kind!=='other');
  const total=draws.reduce((t,d)=>t+(d.reversed?0:d.amount),0);
  return <>
    <section className="hub-panel">
      <div className="hub-head"><h2 className="ops-inline"><Landmark size={19}/> Contas e retiradas</h2>
        <strong>{money(total)} retirados no mês</strong></div>
      <div className="ops-chips">{posting.map(a=><span key={a.id} className="hub-chip">{a.name} · {money(a.balance)}</span>)}</div>
      <p>As retiradas reduzem o dinheiro disponível e ficam fora do resultado operacional. O registro é financeiro e não substitui a sangria do caixa de atendimento.</p>
      <AccountForm op={op}/>
      {owner?<form className="hub-grid" onSubmit={askForm((f,node)=>{
        const amount=parseMoney(value(f,'amount')),partner=value(f,'partner');
        if(!amount)return op.fail('Use um valor de retirada positivo.');
        op.run('draw',{partner,amount,account:value(f,'account'),reason:value(f,'reason')},
          'Retirada registrada no histórico.',`Registrar a retirada de ${money(amount)} para ${partner} hoje?`,()=>node.reset());
      })}>
        <label>Nome do sócio<input name="partner" required minLength={2} maxLength={120}/></label>
        <AccountSelect accounts={posting} label="Conta de saída"/>
        <label>Valor da retirada (R$)<input name="amount" inputMode="decimal" required/></label>
        <label>Finalidade<input name="reason" required minLength={3} maxLength={200}/></label>
        <button disabled={op.pending}>Registrar retirada</button>
      </form>:<p>Retiradas disponíveis para lançamento pelo proprietário e pela administração.</p>}
      {draws.map(d=><div key={d.id} className="hub-entry">
        <div><strong>{d.partner} · {money(d.amount)}</strong><small>{d.reason} · {d.account} · {momentBR(d.created)}</small></div>
        {d.reversed?<span>Estornada</span>:owner&&<button type="button" className="secondary" disabled={op.pending}
          onClick={()=>op.run('undoDraw',{draw:d.id},'Retirada estornada.','Devolver '+money(d.amount)+' à conta de origem?')}>Estornar retirada</button>}
      </div>)}
    </section>
    <section className="hub-panel">
      <h2 className="ops-inline"><Store size={19}/> Conferência dos fechamentos</h2>
      <p>As diferenças ainda sem justificativa aparecem primeiro, independentemente do mês. A conferência preserva o valor contado no caixa.</p>
      {data.sessions?.map(s=><article className="ops-title" key={s.id}>
        <div className="hub-head"><div><strong>{s.name}</strong>
          <small>{momentBR(s.closed_at)} · Esperado {money(s.expected)} · Contado {money(s.counted)}</small></div>
          <strong className={s.variance?'negative':'positive'}>{s.variance?'Diferença '+money(s.variance):'Conferido'}</strong></div>
        {s.reason?<p>{s.reason}</p>:s.variance!==0&&<form className="hub-row" onSubmit={askForm(f=>
          op.run('review',{session:s.id,variance:s.variance,reason:value(f,'reason')},'Diferença conferida.',
            'Registrar a justificativa desta diferença? O valor original permanece no histórico.'))}>
          <label className="ops-grow">Justificativa<input name="reason" minLength={5} maxLength={250} required/></label>
          <button disabled={op.pending}>Conferir diferença</button>
        </form>}
      </article>)}
      {!data.count&&<p>Sem fechamentos nesta filial.</p>}
      <Pager count={data.count||0} page={filter.page} size={30} href={page=>href({page})}/>
    </section>
  </>;
}

export function Profit(tools:FinanceTools){
  const {scope,position,totals:t,op,data,filter,href}=tools;
  const target=position.branches[0].target,base=basePath(scope);
  return <>
    <section className="hub-panel">
      <div className="hub-head"><h2>Resultado gerencial do mês</h2>
        <Link className="hub-link" href={base+'/finance/control?tab=dre&month='+filter.month.slice(0,7)}>Consultar DRE</Link></div>
      <div className="ops-facts">
        {[['Vendas líquidas',money(t.sales)],['Custo vendido',money(t.cost)],['Lucro estimado',money(t.profit)],
          ['Margem bruta',grossMargin(t.sales,t.cost)],['Perdas e avarias',money(t.loss)],['Taxas de cartões',money(t.fees)],
          ['Meta atingida',t.reached==null?'Sem meta':amount(Math.round(t.reached*10)/10)+'%'],['Ponto de equilíbrio',money(t.breakEven)]]
          .map(([name,v])=><div key={name}><small>{name}</small><strong>{v}</strong></div>)}
      </div>
      {(t.missing>0||t.uncertain>0)&&<div className="hub-note">Resultado parcial. Há {[t.missing?countLabel(t.missing,'movimento')+' sem custo':'',
        t.uncertain?countLabel(t.uncertain,'repasse')+' sem taxa definida':''].filter(Boolean).join(' e ')}.</div>}
      <p>O resultado considera vendas líquidas, custo vendido, receitas e despesas operacionais, juros, descontos, perdas e taxas de cartão estimadas ou confirmadas. É uma estimativa para gestão.</p>
      <form key={JSON.stringify(target)} className="hub-grid" onSubmit={askForm(f=>{
        const sales=parseMoney(value(f,'sales')),fixed=parseMoney(value(f,'fixed')),margin=parseMoney(value(f,'margin'));
        if(!sales||fixed===null||!margin||margin>10000)return op.fail('Confira os valores e use uma margem de contribuição entre 0,01% e 100%.');
        op.run('target',{month:position.month,sales,fixed,margin},'Meta e ponto de equilíbrio atualizados.',
          'Salvar a meta de '+money(sales)+' para '+dateBR(position.month).slice(3)+'?');
      })}>
        <label>Meta de vendas (R$)<input name="sales" required inputMode="decimal" defaultValue={decimalBR(target?.sales??null)}/></label>
        <label>Custos fixos (R$)<input name="fixed" required inputMode="decimal" defaultValue={decimalBR(target?.fixed??null)}/></label>
        <label>Margem de contribuição (%)<input name="margin" inputMode="decimal" required defaultValue={decimalBR(target?.margin??null)}/></label>
        <button disabled={op.pending}>Salvar meta mensal</button>
      </form>
      <small>Para calcular o ponto de equilíbrio, dividimos os custos fixos pela margem de contribuição planejada após custos e despesas variáveis.</small>
      {t.goal>0&&<><progress aria-label="Meta atingida" className="ops-progress" max={t.goal} value={Math.max(0,t.sales)}/>
        <strong>{t.sales>=t.goal?'Meta atingida':'Faltam '+money(t.goal-t.sales)+' para a meta'}</strong></>}
    </section>
    <section className="hub-panel">
      <div className="hub-head"><h2 className="ops-inline"><ReceiptText size={18}/> Lucratividade por produto</h2><FinanceExport {...tools}/></div>
      <p>Vendas do mês ajustadas pelas devoluções conhecidas. O lucro bruto desconta o custo registrado na venda. Itens sem custo ficam sem margem.</p>
      <form method="get" action={base+'/finance/desk'} className="hub-row">
        <input type="hidden" name="tab" value="profit"/><input type="hidden" name="month" value={filter.month}/>
        <label className="ops-grow">Produto ou SKU<input type="search" name="q" maxLength={120} defaultValue={filter.q}/></label><button>Pesquisar</button>
      </form>
      {data.items?.length?<div className="hub-scroll"><table className="ops-table">
        <thead><tr><th>Produto</th><th>Qtd.</th><th>Receita</th><th>Custo</th><th>Lucro bruto</th><th>Margem</th></tr></thead>
        <tbody>{data.items.map(r=><tr key={r.id}><td><Link className="hub-link" href={base+'/products/'+r.id}>{r.name}</Link><small>{r.sku}</small></td>
          <td>{amount(r.sold)} {r.unit}</td><td>{money(r.revenue)}</td><td>{money(r.cost)}</td>
          <td className={(r.profit||0)<0?'negative':''}>{money(r.profit)}</td><td>{grossMargin(r.revenue,r.cost)}</td></tr>)}</tbody>
      </table></div>:<p>Sem vendas para os filtros deste mês.</p>}
      <Pager count={data.count||0} size={30} page={filter.page} href={page=>href({page})}/>
    </section>
  </>;
}
