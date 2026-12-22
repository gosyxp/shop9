'use client';

import {useState} from 'react';
import Link from 'next/link';
import {Box,Barcode,ShoppingCart,Tags,ChartColumn,PackageSearch,Clock3,PackageX,Wallet} from 'lucide-react';
import {postStock} from '@/app/stock-desk-actions';
import {type DeskScope,basePath,makeQuery,amount,dateBR,grossMargin} from '@/lib/desk';
import {type StockData,type StockFilter,type Story,type StockAction,stockTabs,stockViews,shelf} from '@/lib/stock-desk';
import {formatMoney as money} from '@/lib/money';
import {useOperation,type Operation,Pager} from './shared';
import {SavedFilters} from './saved-filters';
import {StockScanner} from './stock-scanner';
import {ProductCard} from './product-card';
import {StockPricing,OrderSuggestions,StockExport} from './stock-bulk';

export type StockTools={scope:DeskScope;data:StockData;op:Operation<StockAction>};
const icons=[Box,Barcode,ShoppingCart,Tags,ChartColumn];
export function StockDesk({scope,data,filter,story,branch}:Omit<StockTools,'op'>&{filter:StockFilter;story:Story|null;branch:string}){
  const base=basePath(scope),path=base+'/stock/desk',m=data.metrics;
  const op=useOperation<StockAction>(scope,postStock);
  const tools={scope,data,op};
  const href=(changes:Partial<StockFilter>)=>path+makeQuery({...filter,...changes});
  const {tab,view,page}=filter;
  const [expanded,setExpanded]=useState(false);
  const list=tab==='list',abc=tab==='analysis',scan=tab==='scan';
  const cards=[
    {name:'Valor em estoque',total:money(m.value),info:m.products+' produtos'+(m.unpriced?' · '+m.unpriced+' sem custo':''),view:'all',icon:Wallet},
    {name:'Comprar agora',total:m.buy,info:money(m.needed)+' estimados'+(m.unknown?' · parcial':''),view:'buy',icon:ShoppingCart},
    {name:'Risco de falta',total:m.short,info:'Sem saldo ou até 7 dias',view:'short',icon:PackageX},
    {name:'Validade em até 30 dias',total:m.lots,info:m.expired+' com lote vencido',view:'lots',icon:Clock3},
  ];
  return <main className="tr-control-ledger ops" data-desk="stock">
    <header>
      <div><Link href={base+'/stock'} className="hub-link">Estoque · {branch}</Link>
        <h1>{story?'Ficha de estoque':'Central de estoque'}</h1>
        <p>{story?'Acompanhe o produto do recebimento à venda.':'Posição da filial em '+dateBR(data.today)}</p></div>
      <div className="hub-row">
        <Link className="hub-link" href={base+'/nfe-imports'}>Ler NF-e</Link>
        <Link className="ops-primary" href={base+'/products/new'}>Novo produto</Link>
      </div>
    </header>
    <nav className="hub-tabs" aria-label="Central de estoque">{Object.entries(stockTabs).map(([key,label],i)=>{
      const Icon=icons[i];return <Link key={key} aria-current={!story&&key===tab?'page':undefined}
        href={path+'?tab='+key}><Icon size={18}/>{label}</Link>;
    })}</nav>
    {op.notice}
    {story?<ProductCard {...tools} row={data.items[0]} story={story} page={filter.history} href={href}/>:
    scan?<StockScanner {...tools}/>:<>
      {list&&<section className="ops-cards" aria-label="Situação da filial">{cards.map(c=>
        <Link key={c.view} className="hub-metric" aria-current={view===c.view?'true':undefined}
          href={path+makeQuery({tab:c.view==='buy'?'buy':'list',view:c.view})}>
          <span><c.icon size={18}/> {c.name}</span><strong>{c.total}</strong><small>{c.info}</small></Link>)}</section>}
      <section className="hub-panel ops-search">
        <form method="get" action={path}>
          <input type="hidden" name="tab" value={tab}/>
          <div className="hub-row">
            <label className="ops-grow">Produto, lote ou endereço<input type="search" maxLength={120} name="q" defaultValue={filter.q} placeholder="Nome, SKU, barras ou corredor"/></label>
            <label>Situação<select name="view" defaultValue={view}>{Object.entries(stockViews).map(([v,label])=>
              <option key={v} value={v}>{label}</option>)}</select></label>
            <button type="button" className="secondary" onClick={()=>setExpanded(!expanded)} aria-expanded={expanded}>
              {expanded?'Menos filtros':'Mais filtros'}{filter.category||filter.supplier?' •':''}</button>
            <button>Pesquisar</button>
          </div>
          <div className="hub-grid ops-extra" hidden={!expanded}>
            <label>Categoria<select name="category" defaultValue={filter.category}><option value="">Todas</option>
              {data.categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>Fornecedor<select name="supplier" defaultValue={filter.supplier}><option value="">Todos</option>
              {data.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label>Ordenar por<select name="sort" defaultValue={filter.sort}><option value="name">Nome</option>
              <option value="abc">Maior receita</option><option value="days">Menor cobertura</option></select></label>
          </div>
        </form>
        <div className="hub-head"><SavedFilters scope={scope} path={path} query={makeQuery({...filter,page:1})}/>
          <Link href={path+'?tab='+tab} className="hub-link">Limpar filtros</Link></div>
      </section>
      {tab==='pricing'?<StockPricing {...tools} filter={filter}/>:tab==='buy'?<OrderSuggestions {...tools} filter={filter}/>:<section className="hub-panel">
        <div className="hub-head"><h2>{abc?'Curva ABC por receita':'Produtos'} · {data.count}</h2>
          <StockExport {...tools} filter={filter}/></div>
        {abc&&<div className="hub-note">Usamos a receita dos últimos 30 dias da filial, já com descontos e devoluções.
          A classe A abrange os primeiros 80% da receita, B os 15% seguintes e C o restante, inclusive itens sem venda.
          O item que cruza a faixa fica na classe que iniciou.</div>}
        {list&&<div className="ops-chips">
          <Link href={path+'?view=idle'}>{m.idle} sem venda há 90 dias · {money(m.tied)}</Link>
          <Link href={path+'?view=below'}>{m.below} abaixo do custo</Link>
          <Link href={path+'?view=higher'}>{m.higher} com aumento de fornecedor</Link>
        </div>}
        {!!data.items.length&&<div className="hub-scroll"><table className="ops-table">
          <thead><tr><th>Produto</th><th>Classe</th>{abc?<><th>Unidades</th><th>Receita</th><th>Lucro bruto</th><th>Margem</th></>:
            <><th>Disponível</th><th>Cobertura</th><th>Preço</th><th>Repor</th></>}</tr></thead>
          <tbody>{data.items.map(p=><tr key={p.id}>
            <td><Link className="hub-link" href={path+'?product='+p.id}>{p.name}</Link>
              <small>{[p.sku,p.kit?'Kit':'',shelf(p)].filter(Boolean).join(' · ')||p.barcode||p.unit}</small>
              {p.expiring>0&&<small className="negative">{amount(p.expiring)} {p.unit} · validade a partir de {dateBR(p.expires)}</small>}</td>
            <td><span className={'ops-grade grade-'+p.abc}>{p.abc}</span></td>
            {abc?<><td>{amount(p.sold)} {p.unit}</td><td>{money(p.revenue)}</td>
              <td>{money(p.cost==null?null:p.revenue-p.cost)}</td><td>{grossMargin(p.revenue,p.cost)}</td></>:
              <><td className={p.available===0?'negative':''}>{amount(p.available)} {p.unit}
                {p.expired>0&&<small>{amount(p.expired)} vencidos</small>}</td>
                <td>{p.days_left===null?'Sem giro':amount(p.days_left)+' dias'}<small>{amount(p.daily)} por dia</small></td>
                <td className={p.below?'negative':''}>{money(p.price)}<small>{grossMargin(p.price,p.purchase)} de margem</small></td>
                <td>{p.suggested>0?<Link className="hub-link" href={path+'?product='+p.id+'#comprar'}>{amount(p.suggested)} {p.unit}</Link>:'—'}
                  {p.pending>0&&<small>{amount(p.pending)} em aberto</small>}</td></>}
          </tr>)}</tbody></table></div>}
        {!data.items.length&&<p className="ops-empty"><PackageSearch size={25}/> Nenhum produto com esses filtros.</p>}
      </section>}
      <Pager size={32} count={data.count} page={page} href={page=>href({page})}/>
    </>}
  </main>;
}
