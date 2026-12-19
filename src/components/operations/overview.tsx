'use client';

import Link from 'next/link';
import {Bell,History,ShoppingBasket,Star,ArrowRight,LayoutDashboard,Settings2,CheckCircle2,ClipboardList} from 'lucide-react';
import {startPractice} from '@/app/workspace-actions';
import {countLabel,amount,basePath,dateBR,type DeskScope} from '@/lib/desk';
import {formatMoney as money} from '@/lib/money';
import type {StockData,StockItem} from '@/lib/stock-desk';
import type {Totals} from '@/lib/finance-desk';
import type {Notice} from '@/lib/workspace-alerts';
import type {HistoryData,Practice} from '@/lib/workspace';
import {MoneyCards} from './finance-desk';
import {useOperation} from './shared';
import {FavoriteLinks,Personalize,usePersonal,type PersonalProps} from './personal';
import {Activity} from './workspace-history';
import {QuickButton} from './quick-add';

export type Summary={metrics:StockData['metrics'];items:StockItem[];totals:Totals;month:string;today:string;
  alerts:Notice[];practice:Practice|null};
type Props=PersonalProps&{tab:string;branch:string;manager:boolean;summary:Summary|null;history:HistoryData|null;page:number;group:string};

function PracticeGuide({practice:p,scope}:{practice:Practice;scope:DeskScope}){
  const op=useOperation<'sample'>(scope,startPractice),base=basePath(scope);
  if(!p.ready)return <section className="hub-panel ops-practice">
    <div className="hub-head">
      <div><h2 className="ops-inline"><ClipboardList size={20}/> Experimente a V3</h2>
        <p>Adicione dois produtos, um lote, cotações e contas fictícias. Um caixa de treino separado simula uma venda de R$ 120 em duas vezes.</p>
        <small>Uma vez por filial. A meta de demonstração só será criada se o mês estiver sem meta.</small></div>
      <button disabled={op.pending} onClick={()=>op.run('sample',{},'Exemplos criados.',
        'Adicionar exemplos à demonstração desta filial? Os registros entram nos totais e ficam visíveis a quem usa a mesma base.')}>Criar exemplos da V3</button>
    </div>{op.notice}</section>;
  return <details className="ops-guide">
    <summary>Treino V3 · exercícios com dados fictícios</summary>
    <ol>
      <li><Link href={base+'/stock/desk?product='+p.product}>Confira o mix de frutas</Link>. Veja o lote, compare as cotações e revise a compra sugerida.</li>
      <li><Link href={base+'/stock/desk?tab=pricing&q='+encodeURIComponent('Chá gelado · treino V3')}>Ajuste o preço do chá</Link>. Calcule uma margem de 30%, confira e desfaça o lote.</li>
      <li><Link href={base+'/finance/desk?tab=late&q=Treino+V3'}>Abra uma cobrança</Link>. Revise a mensagem e renegocie o saldo em parcelas.</li>
      <li><Link href={base+'/finance/desk?tab=entries&q=Treino+V3'}>Selecione as despesas</Link> e confira o total antes de baixar em lote.</li>
      <li>{p.sale?<><Link href={base+'/finance/desk?tab=cards&q='+p.sale}>Confira os repasses</Link> da venda simulada e teste uma diferença no valor recebido.</>:
        <>Para experimentar cartões, <Link href={base+'/pos'}>simule uma venda a crédito</Link>.</>}</li>
    </ol>
  </details>;
}
function Alerts({rows,base,full}:{rows:Notice[];base:string;full:boolean}){
  return <section className="hub-panel">
    <div className="hub-head"><h2 className="ops-inline"><Bell size={19}/> {full?'Central de notificações':'Atenção hoje'} · {rows.length}</h2>
      {!full&&<Link className="hub-link" href={base+'/overview?tab=alerts'}>Ver todas <ArrowRight size={15}/></Link>}</div>
    {full&&<p>Alertas desta filial calculados ao abrir o painel. Conforme as pendências são resolvidas, os avisos saem da lista.</p>}
    {!rows.length&&<div className="ops-inline positive"><CheckCircle2 size={19}/> Nenhuma pendência identificada pelas regras do painel.</div>}
    <div className="ops-notices">{rows.slice(0,full?rows.length:4).map(n=>
      <Link href={base+'/'+n.href} key={n.title} data-priority={n.priority}>
        <span>{n.priority==='urgent'?'Prioridade alta':n.priority==='attention'?'Acompanhar':'Conferir'}</span>
        <strong>{n.title}</strong><small>{n.body}</small><ArrowRight size={17}/>
      </Link>)}</div>
  </section>;
}
function Shopping({summary,base}:{summary:Summary;base:string}){
  const {items,metrics:m}=summary;
  return <section className="hub-panel">
    <div className="hub-head"><h2 className="ops-inline"><ShoppingBasket size={20}/> O que preciso comprar?</h2>
      <Link className="hub-link" href={base+'/stock/desk?tab=buy'}>Planejar por fornecedor <ArrowRight size={15}/></Link></div>
    <div className="ops-facts">
      <div><small>Para repor</small><strong>{m.buy} de {m.products}</strong></div>
      <div><small>Compra estimada{m.unknown?' · parcial':''}</small><strong>{money(m.needed)}</strong></div>
      <div><small>Cobertura de até 7 dias</small><strong>{m.short}</strong></div>
      <div><small>Estoque a custo{m.unpriced?' · parcial':''}</small><strong>{money(m.value)}</strong></div>
    </div>
    {m.unknown>0&&<small>Há {countLabel(m.unknown,'produto')} sem custo ou cotação. O total estimado considera os preços conhecidos.</small>}
    {items.length>0?<div className="ops-shopping">{items.map(p=>
      <Link key={p.id} href={base+'/stock/desk?product='+p.id+'#comprar'}>
        <div><strong>{p.name}</strong><small>{p.available<=0?'Sem saldo disponível':p.days_left==null?'Abaixo do nível de reposição':
          'Cobertura de '+amount(p.days_left)+' dias'} · Saldo {amount(p.available)} {p.unit}</small></div>
        <div><strong>{amount(p.suggested)} {p.unit}</strong>
          <small>{p.offers.length?p.offers[0].name+' · '+money(p.offers[0].price):'Custo '+money(p.purchase)}</small></div>
        <ArrowRight size={17}/>
      </Link>)}</div>:<p>Não há sugestões de compra neste momento. Confira o estoque mínimo nas fichas e as compras em andamento.</p>}
    {m.buy>items.length&&<small>Exibindo {items.length} de {m.buy} sugestões. As quantidades já descontam pedidos em andamento.</small>}
  </section>;
}
export function Overview(props:Props){
  const {scope,branch,manager,summary,tab,history,demo,group,page}=props;
  const base=basePath(scope),path=base+'/overview',personal=usePersonal(props);
  const {hidden}=personal.prefs;
  return <main className="tr-control-ledger ops" data-desk="overview">
    <header><div><h1>Meu painel</h1><p>{branch}{summary?' · '+dateBR(summary.today):''}</p></div>
      <div className="hub-row">{manager&&<QuickButton caption="Cadastro rápido"/>}
        <Link className="hub-link" href={base+'/search'}>Busca geral</Link>
        {manager&&<><Link className="hub-link" href={base+'/stock/desk'}>Estoque</Link>
          <Link className="hub-link" href={base+'/finance/desk'}>Financeiro</Link></>}</div>
    </header>
    <nav className="hub-tabs" aria-label="Meu painel">
      <Link href={path} aria-current={tab==='home'?'page':undefined}><LayoutDashboard size={17}/> Resumo</Link>
      {manager&&<>
        <Link href={path+'?tab=alerts'} aria-current={tab==='alerts'?'page':undefined}><Bell size={17}/> Notificações{summary?' · '+summary.alerts.length:''}</Link>
        <Link href={path+'?tab=history'} aria-current={tab==='history'?'page':undefined}><History size={17}/> Histórico</Link>
      </>}
      <Link href={path+'?tab=settings'} aria-current={tab==='settings'?'page':undefined}><Settings2 size={17}/> Personalizar</Link>
    </nav>
    {tab==='home'&&<>
      {demo&&summary?.practice&&<PracticeGuide scope={scope} practice={summary.practice}/>}
      <section className="hub-panel ops-favorites">
        <div><h2 className="ops-inline"><Star size={17}/> Favoritos</h2><FavoriteLinks info={personal} base={base}/></div>
        {!hidden.includes('popular')&&<div><h2>Mais utilizados</h2><FavoriteLinks info={personal} base={base} frequent/></div>}
      </section>
      {summary&&<>
        {!hidden.includes('money')&&<MoneyCards totals={summary.totals} path={base+'/finance/desk'} all="" month={summary.month}/>}
        {!hidden.includes('alerts')&&<Alerts rows={summary.alerts} base={base} full={false}/>}
        {!hidden.includes('buy')&&<Shopping summary={summary} base={base}/>}
      </>}
    </>}
    {tab==='alerts'&&summary&&<Alerts rows={summary.alerts} base={base} full/>}
    {tab==='settings'&&<Personalize info={personal} manager={manager}/>}
    {tab==='history'&&history&&<Activity scope={scope} history={history} demo={demo} group={group} page={page}/>}
  </main>;
}
