import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowDownRight, ArrowRight, ArrowUpRight, BarChart3, Boxes, CircleDollarSign, Package, ReceiptText, ShoppingCart, TrendingUp } from 'lucide-react';
import { getScope } from '@/lib/scope';
import { ExportCsvButton } from '@/components/export-csv-button';
import { PrintButton } from '@/components/print-button';
import './dashboard-premium.css';
import './dashboard-r21.css';

export const metadata={title:'Visão Geral da Gestão'};
type Props={params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{period?:string;from?:string;to?:string}>};
type Day={day:string;sales:number;revenue_cents:number};
type Commercial={sale_count:number;revenue_cents:number;average_ticket_cents:number;margin_cents:number|null;top_products:{name:string;quantity:number;revenue_cents:number}[];days:Day[]};
type Seller={seller_id:string;seller_name:string;sale_count:number;net_cents:number};
type Financial={balance_cents:number;receipts_cents:number;expenses_cents:number;receivable_cents:number;payable_cents:number;overdue_cents:number;projection_cents:number};
type Inventory={active_products:number;out_of_stock:number;critical:number;known_value_cents:number|null;unknown_cost_products:number|null};
type Overview={managerial_result_cents:number|null;operating_expenses_cents:number;available_cents:number;cash_projection_cents:number;due_receivables_30d_cents:number;due_payables_30d_cents:number};
type Replenishment={product_id:string;product_name:string;unit:string;on_hand:number;minimum_quantity:number;suggested_quantity:number|null};
const money=(cents:number|string|null|undefined)=>cents==null?'Acesso restrito':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(cents)/100);
const dateInZone=(date:Date,zone:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
const formatDay=(value:string)=>value.split('-').reverse().join('/');
const offsetDay=(value:string,n:number)=>new Date(Date.parse(value)+n*86400000).toISOString().slice(0,10);
const orderStatus:Record<string,string>={pending:'Pendente',confirmed:'Confirmado',picking:'Em separação',ready:'Pronto'};
const validDate=(value:string|undefined):value is string=>typeof value==='string'&&value>='0003-01-01'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;

function TrendChart({days}:{days:Day[]}){
  if(!days.length)return <div className="premium-empty">Sem vendas concluídas no período.</div>;
  const max=Math.max(...days.map(day=>Number(day.revenue_cents)),1);
  const points=days.map((day,index)=>({x:days.length===1?350:28+index*644/(days.length-1),y:192-158*Number(day.revenue_cents)/max}));
  const line=points.map((point,index)=>`${index?'L':'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  const n=Math.min(days.length,5);
  const marks=Array.from({length:n},(_,i)=>Math.round(i*(days.length-1)/Math.max(1,n-1)));
  return <div className="premium-chart"><svg viewBox="0 0 700 225" role="img" aria-label="Evolução diária de vendas"><defs><linearGradient id="salesShade" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#2d7ceb" stopOpacity=".35"/><stop offset="1" stopColor="#2d7ceb" stopOpacity=".02"/></linearGradient></defs>{[34,87,140,192].map(y=><line key={y} x1="28" y1={y} x2="672" y2={y} stroke="#dce5f0"/>)}<path d={`${line} L ${points.at(-1)!.x.toFixed(1)} 192 L 28 192 Z`} fill="url(#salesShade)"/><path d={line} fill="none" stroke="#075ee4" strokeWidth="3"/>{points.map((point,index)=><circle key={days[index].day} cx={point.x} cy={point.y} r={days.length>45?1.5:4} fill="#fff" stroke="#075ee4" strokeWidth="2">
      <title>{formatDay(days[index].day)} · {money(days[index].revenue_cents)}</title>
    </circle>)}</svg><div className="premium-chart-labels">{marks.map(i=><span key={days[i].day}>{formatDay(days[i].day).slice(0,5)}</span>)}</div></div>;
}

export default async function Dashboard({params,searchParams}:Props){
  const {companyId,branchId}=await params;
  const {period,from,to}=await searchParams;
  const {supabase,membership,branch}=await getScope(companyId,branchId);
  if(membership.role==='operator')redirect(`/app/${companyId}/${branchId}/commercial`);
  const {data:timeZone,error:timezoneError}=await supabase.rpc('company_timezone',{p_company_id:companyId});
  if(timezoneError)throw new Error('Não foi possível obter o fuso horário da empresa.');
  const zone=typeof timeZone==='string'?timeZone:'America/Sao_Paulo',now=new Date(),today=dateInZone(now,zone);
  const [year,month]=today.slice(0,7).split('-').map(Number);
  const yesterday=offsetDay(today,-1);
  const ranges:Record<string,[string,string]>={today:[today,today],yesterday:[yesterday,yesterday],seven:[offsetDay(today,-6),today],thirty:[offsetDay(today,-29),today],month:[`${today.slice(0,7)}-01`,today],previous:[new Date(Date.UTC(year,month-2,1)).toISOString().slice(0,10),new Date(Date.UTC(year,month-1,0)).toISOString().slice(0,10)]};
  const customValid=validDate(from)&&validDate(to)&&from<=to&&to<=today&&(Date.parse(to)-Date.parse(from))/86400000<366;
  const activePeriod=period==='custom'&&customValid?'custom':typeof period==='string'&&Object.hasOwn(ranges,period)?period:'month';
  const chosen:[string,string]=activePeriod==='custom'?[from!,to!]:ranges[activePeriod];
  const spanDays=Math.round((Date.parse(chosen[1])-Date.parse(chosen[0]))/86400000)+1;
  const preceding:[string,string]=[
    offsetDay(chosen[0],-spanDays),offsetDay(chosen[0],-1),
  ];
  const canManage=['owner','admin','manager'].includes(membership.role);
  const [dashboard,stock,finance,sales,executive,cash,previousSales,replenishment,todaySales,weekSales,monthSales,sellers,operations,pendingOrders,overview]=await Promise.all([
    supabase.rpc('dashboard_period',{p_company_id:companyId,p_branch_id:branchId,p_from:chosen[0],p_to:chosen[1]}).single(),
    supabase.rpc('stock_dashboard',{p_company_id:companyId,p_branch_id:branchId}).single(),
    canManage?supabase.rpc('finance_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:chosen[0],p_to:chosen[1]}):Promise.resolve({data:null,error:null}),
    canManage?supabase.rpc('sales_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:chosen[0],p_to:chosen[1]}):Promise.resolve({data:null,error:null}),
    canManage?supabase.rpc('executive_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:chosen[0],p_to:chosen[1]}):Promise.resolve({data:null,error:null}),
    canManage?supabase.from('cash_sessions').select('register_name,opening_cents',{count:'exact'}).eq('company_id',companyId).eq('branch_id',branchId).eq('status','open').order('opened_at',{ascending:false}).limit(1).maybeSingle():Promise.resolve({data:null,error:null,count:0}),
    canManage?supabase.rpc('sales_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:preceding[0],p_to:preceding[1]}):Promise.resolve({data:null,error:null}),
    supabase.rpc('stock_replenishment',{p_company_id:companyId,p_branch_id:branchId,p_limit:10}),
    canManage?supabase.rpc('sales_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:today,p_to:today}):Promise.resolve({data:null,error:null}),
    canManage?supabase.rpc('sales_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:ranges.seven[0],p_to:today}):Promise.resolve({data:null,error:null}),
    canManage?supabase.rpc('sales_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:ranges.month[0],p_to:today}):Promise.resolve({data:null,error:null}),
    canManage?supabase.rpc('salesperson_performance',{p_company_id:companyId,p_branch_id:branchId,p_start:chosen[0],p_end:chosen[1]}):Promise.resolve({data:[],error:null}),
    supabase.rpc('operational_alerts',{p_company_id:companyId,p_branch_id:branchId}),
    canManage?supabase.from('commercial_documents').select('id,document_number,delivery_due,status',{count:'exact'}).eq('company_id',companyId).eq('branch_id',branchId).eq('kind','order').in('status',['pending','confirmed','picking','ready']).order('delivery_due',{ascending:true}).limit(5):Promise.resolve({data:[],count:0,error:null}),
    canManage?supabase.rpc('finance_titanium_overview',{p_company_id:companyId,p_branch_id:branchId,p_from:chosen[0],p_to:chosen[1]}):Promise.resolve({data:null,error:null}),
  ]);
  const failedQueries=Object.entries({dashboard,stock,finance,sales,executive,cash,previousSales,replenishment,todaySales,weekSales,monthSales,sellers,operations,pendingOrders,overview})
    .filter(([,result])=>result.error).map(([name,result])=>`${name}: ${result.error?.message}`);
  if(failedQueries.length){console.error('Falha nos indicadores do dashboard:',failedQueries.join('; '));throw new Error('Não foi possível carregar os indicadores.');}
  const values=dashboard.data as {receipts_cents:number|null;expenses_cents:number|null;receivable_cents:number|null;payable_cents:number|null;stock_in:number;stock_out:number};
  const inventory=stock.data as Inventory,commercial=sales.data as Commercial|null,financial=finance.data as Financial|null;
  const management=executive.data as {pending_purchases:number;top_customers:{customer_id:string;name:string;revenue_cents:number}[];top_suppliers:{supplier_id:string;name:string;amount_cents:number}[]}|null;
  const register=cash.data as {register_name:string;opening_cents:number}|null;
  const result=overview.data as Overview|null;
  const previous=previousSales.data as Commercial|null;
  const stockAlerts=(replenishment.data??[]) as Replenishment[];
  const todayCommercial=todaySales.data as Commercial|null,weekCommercial=weekSales.data as Commercial|null,monthCommercial=monthSales.data as Commercial|null;
  const sellerRows=(sellers.data??[]) as Seller[];
  const operational=operations.data as {stagnant_products:number;pending_transfers:number;pending_inventories:number}|null;
  const orderRows=(pendingOrders.data??[]) as {id:string;document_number:number;delivery_due:string|null;status:string}[];
  const revenueChange=commercial&&previous?commercial.revenue_cents-previous.revenue_cents:null;
  const revenueChangePercent=previous&&previous.revenue_cents>0&&revenueChange!==null
    ?Math.round(revenueChange*100/previous.revenue_cents):null;
  const base=`/app/${companyId}/${branchId}`;
  const dailySales=new Map(commercial?.days.map(day=>[day.day,day]));
  const timeline=commercial?.days.length?Array.from({length:spanDays},(_,n)=>{
    const day=offsetDay(chosen[0],n);
    return dailySales.get(day)??{day,sales:0,revenue_cents:0};
  }):[];
  const financeLink=`${base}/finance?overviewFrom=${chosen[0]}&overviewTo=${chosen[1]}`;
  const sellersLink=`${base}/salespeople?start=${chosen[0]}&end=${chosen[1]}`;
  const stockCount=Number(inventory.active_products);
  const outCount=Number(inventory.out_of_stock),criticalCount=Number(inventory.critical);
  const cards=[
    {label:'Vendas líquidas',value:money(commercial?.revenue_cents),note:commercial?`${commercial.sale_count} venda(s) no período`:'Permissão necessária',icon:ShoppingCart,tone:'green',href:`${base}/reports?from=${chosen[0]}&to=${chosen[1]}`},
    {label:'A receber',value:money(financial?.receivable_cents??values.receivable_cents),note:'Saldo em aberto hoje',icon:ArrowDownRight,tone:'blue',href:`${financeLink}&entryStatus=open&entryKind=income#contas`},
    {label:'A pagar',value:money(financial?.payable_cents??values.payable_cents),note:'Saldo em aberto hoje',icon:ArrowUpRight,tone:'red',href:`${financeLink}&entryStatus=open&entryKind=expense#contas`},
    {label:'Estoque atual',value:money(inventory.known_value_cents),note:`${inventory.active_products} produtos ativos${Number(inventory.unknown_cost_products)>0?' · valor parcial':''}`,icon:Boxes,tone:'purple',href:`${base}/stock`},
    {label:'Resultado estimado',value:!result?'Acesso restrito':result.managerial_result_cents==null?'Custo incompleto':money(result.managerial_result_cents),note:'Margem menos despesas, antes de taxas e perdas',icon:BarChart3,tone:'gold',href:`${financeLink}#visao-financeira`},
  ];
  const maxMovement=Math.max(1,Number(values.stock_in),Number(values.stock_out));
  const periodLabel=chosen[0]===chosen[1]?formatDay(chosen[0]):`${formatDay(chosen[0])} a ${formatDay(chosen[1])}`;
  return <main className="premium-dashboard">
    <header className="premium-dashboard-controls">
      <div className="dashboard-heading"><h1>Visão geral · {branch.name}</h1><p>{periodLabel}</p><Link className="tr-v3-shortcut" href={base+'/overview'}>{canManage?'Meu painel · alertas e reposição':'Meu painel'} <ArrowRight size={15}/></Link></div>
      <form action={base} method="get" className="premium-period">
        <label>Período<select key={activePeriod} name="period" defaultValue={activePeriod}>
          {activePeriod==='custom'&&<option value="custom">Personalizado</option>}
          <option value="today">Hoje</option><option value="yesterday">Ontem</option>
          <option value="seven">7 dias</option><option value="thirty">30 dias</option>
          <option value="month">Este mês</option><option value="previous">Mês anterior</option>
        </select></label>
        {activePeriod==='custom'&&<><input type="hidden" name="from" value={chosen[0]}/><input type="hidden" name="to" value={chosen[1]}/></>}
        <button>Aplicar</button>
      </form>
      <details key={periodLabel} className="premium-custom-range">
        <summary>Escolher datas</summary>
        <form action={base} method="get">
          <input type="hidden" name="period" value="custom"/>
          <label>De<input name="from" type="date" required max={today} defaultValue={chosen[0]}/></label>
          <label>Até<input name="to" type="date" required max={today} defaultValue={chosen[1]}/></label>
          <button>Aplicar</button>
        </form>
      </details>
    </header>
    {period==='custom'&&!customValid&&<p role="alert" className="premium-finance-note">Exibindo este mês. Escolha até 366 dias consecutivos, com término até hoje.</p>}
    <div className="premium-kpis">{cards.map(card=><Link key={card.label} href={card.href} className={`premium-kpi ${card.tone}`}><div className="premium-kpi-icon"><card.icon size={29}/></div><div><span>{card.label}</span><strong>{card.value}</strong><small>{card.note}</small></div></Link>)}</div>
    {canManage&&<section className="premium-owner-snapshot" aria-label="Resumo rápido do proprietário"><Link href={`${base}/reports?from=${today}&to=${today}`}><span>Vendas de hoje</span><strong>{money(todayCommercial?.revenue_cents)}</strong><small>{todayCommercial?.sale_count??0} venda(s)</small></Link><Link href={`${base}/reports?from=${ranges.seven[0]}&to=${today}`}><span>Faturamento de 7 dias</span><strong>{money(weekCommercial?.revenue_cents)}</strong><small>Receita líquida</small></Link><Link href={`${base}/reports?from=${ranges.month[0]}&to=${today}`}><span>Faturamento do mês</span><strong>{money(monthCommercial?.revenue_cents)}</strong><small>Receita líquida</small></Link><Link href={`${financeLink}#visao-financeira`}><span>Despesas pagas no período</span><strong>{money(financial?.expenses_cents)}</strong><small>Ver pagamentos</small></Link><Link href={`${base}/orders`}><span>Pedidos e entregas pendentes</span><strong>{pendingOrders.count??0}</strong><small>Abrir pedidos</small></Link></section>}
    {commercial&&previous&&<section className="premium-comparison" aria-label="Comparação de vendas entre períodos"><div><span>Período selecionado</span><strong>{money(commercial.revenue_cents)}</strong><small>{periodLabel}</small></div><div><span>Período anterior equivalente</span><strong>{money(previous.revenue_cents)}</strong><small>{formatDay(preceding[0])} a {formatDay(preceding[1])}</small></div><div><span>Variação da receita líquida</span><strong>{revenueChange!==null?money(revenueChange):'—'}</strong><small>{revenueChangePercent===null?'Sem base percentual anterior':`${revenueChangePercent>0?'+':''}${revenueChangePercent}%`}</small></div></section>}
    <section className="premium-stock-alerts" aria-label="Alertas de estoque"><div className="premium-stock-alerts-heading"><div><strong>Alertas de reposição</strong><small>{inventory.out_of_stock} sem saldo disponível · {inventory.critical} críticos{management&&` · ${management.pending_purchases} compras pendentes`}</small></div><Link href={`${base}/stock`}>Abrir estoque →</Link></div>{stockAlerts.length?<div className="premium-stock-alerts-list">{stockAlerts.map(item=><Link key={item.product_id} href={canManage?`${base}/stock/desk?product=${item.product_id}`:`${base}/products/${item.product_id}`}><span>{item.on_hand<=0?'Sem estoque':'Repor'} · {item.product_name}</span><b>{Number(item.on_hand).toLocaleString('pt-BR',{maximumFractionDigits:4})} {item.unit}</b></Link>)}</div>:<p className="premium-stock-alerts-empty">Nenhum produto abaixo do ponto de reposição configurado.</p>}<Link className="premium-stock-alerts-purchases" href={`${base}/purchases`}>Ver pedidos de compra pendentes →</Link></section>
    <div className="premium-operational-row"><section className="premium-panel"><div className="premium-panel-title"><Boxes size={22}/><h2>Alertas operacionais</h2></div><div className="premium-operational-links"><Link href={`${base}/stock?alert=stagnant`}>Produtos sem movimentação há 90 dias <strong>{operational?.stagnant_products??0}</strong></Link><Link href={`${base}/stock/transfers`}>Transferências pendentes <strong>{operational?.pending_transfers??0}</strong></Link><Link href={`${base}/stock/inventory`}>Inventários pendentes <strong>{operational?.pending_inventories??0}</strong></Link></div></section><section className="premium-panel"><div className="premium-panel-title"><ShoppingCart size={22}/><h2>Pedidos e entregas</h2></div>{orderRows.length?<div className="premium-operational-links">{orderRows.map(order=><Link key={order.id} href={`${base}/orders/${order.id}`}>Pedido #{order.document_number} · {order.delivery_due?new Date(order.delivery_due).toLocaleDateString('pt-BR',{timeZone:'UTC'}):'Sem data'} <strong>{orderStatus[order.status]??order.status}</strong></Link>)}</div>:<div className="premium-empty">Nenhum pedido pendente.</div>}<Link href={`${base}/orders`}>Ver todos os pedidos →</Link></section><section className="premium-panel"><div className="premium-panel-title"><TrendingUp size={22}/><h2>Desempenho dos vendedores</h2></div>{sellerRows.length?<div className="premium-operational-links">{sellerRows.slice(0,5).map(seller=><Link key={seller.seller_id} href={sellersLink}>{seller.seller_name} · {seller.sale_count} venda(s) <strong>{money(seller.net_cents)}</strong></Link>)}</div>:<div className="premium-empty">Sem vendedores cadastrados.</div>}<Link href={sellersLink}>Abrir desempenho →</Link></section></div>
    <div className="premium-row premium-row-main"><section className="premium-panel premium-flow"><div className="premium-panel-title"><TrendingUp size={22}/><h2>Evolução das vendas</h2></div>{commercial?<TrendChart days={timeline}/>:<div className="premium-empty">Acesso restrito</div>}<div className="premium-panel-foot"><span>{commercial?`${commercial.sale_count} venda(s) · ${money(commercial.revenue_cents)}`:'Acesso restrito'}</span>{commercial&&<div><ExportCsvButton filename={`vendas-${chosen[0]}-${chosen[1]}.csv`} rows={[["Data","Vendas","Faturamento (centavos)"],...timeline.map(day=>[day.day,day.sales,day.revenue_cents])]}/><PrintButton label="Imprimir"/></div>}</div></section>
      <section className="premium-panel"><div className="premium-panel-title"><ReceiptText size={22}/><h2>Contas a Pagar e Receber</h2></div><div className="premium-finance-line"><span><ArrowDownRight size={24}/>Contas a Receber</span><strong>{money(financial?.receivable_cents??values.receivable_cents)}</strong></div><div className="premium-finance-line"><span><ArrowUpRight size={24}/>Contas a Pagar</span><strong>{money(financial?.payable_cents??values.payable_cents)}</strong></div>{financial&&<div className="premium-finance-note">Vencidos: {money(financial.overdue_cents)}</div>}<Link href={financeLink}>Abrir financeiro <ArrowRight size={14}/></Link></section>
      <section className="premium-panel"><div className="premium-panel-title"><CircleDollarSign size={22}/><h2>Caixa e Tesouraria</h2></div><dl className="premium-tally"><div><dt>Caixas abertos</dt><dd>{cash.count??0}</dd></div><div><dt>Última abertura {register?.register_name}</dt><dd>{register?money(register.opening_cents):'—'}</dd></div><div><dt>Recebimentos no período</dt><dd>{money(financial?.receipts_cents??values.receipts_cents)}</dd></div><div><dt>Despesas pagas</dt><dd>{money(financial?.expenses_cents??values.expenses_cents)}</dd></div><div className="total"><dt>Saldo disponível</dt><dd>{money(result?.available_cents)}</dd></div></dl><Link href={`${base}/pos`}>Abrir PDV <ArrowRight size={14}/></Link></section></div>
    <div className="premium-row premium-row-secondary"><section className="premium-panel"><div className="premium-panel-title"><Boxes size={22}/><h2>Movimentação de Estoque</h2></div><div className="premium-bars"><div><span>Entradas</span><i style={{width:`${Math.min(100,100*Number(values.stock_in)/maxMovement)}%`}}/><strong>{values.stock_in}</strong></div><div><span>Saídas</span><i className="blue" style={{width:`${Math.min(100,100*Number(values.stock_out)/maxMovement)}%`}}/><strong>{values.stock_out}</strong></div></div><small>Soma de quantidades lançadas, inclusive unidades diferentes.</small></section>
      <section className="premium-panel"><div className="premium-panel-title"><Package size={22}/><h2>Estoque – Situação</h2></div><div className="premium-stock-grid"><div className="premium-donut" style={{background:!stockCount?'#cbd5e1':`conic-gradient(#10b981 0 ${Math.max(0,100-100*(outCount+criticalCount)/Math.max(1,stockCount))}%,#fbbf24 0 ${Math.max(0,100-100*inventory.out_of_stock/Math.max(1,stockCount))}%,#ef4444 0)`}}><span><strong>{inventory.active_products}</strong>produtos</span></div><dl><div><dt>Ativos</dt><dd>{inventory.active_products}</dd></div><div><dt>Críticos</dt><dd>{inventory.critical}</dd></div><div><dt>Sem estoque</dt><dd>{inventory.out_of_stock}</dd></div></dl></div></section>
      <section className="premium-panel"><div className="premium-panel-title"><BarChart3 size={22}/><h2>Relatório de Vendas</h2></div><dl className="premium-tally"><div><dt>Vendas no período</dt><dd>{money(commercial?.revenue_cents)}</dd></div><div><dt>Ticket médio</dt><dd>{commercial?.sale_count?money(commercial.average_ticket_cents):'—'}</dd></div><div><dt>Nº de vendas</dt><dd>{commercial?.sale_count??'—'}</dd></div><div><dt>Margem estimada</dt><dd>{commercial&&commercial.margin_cents===null?'Custo incompleto':money(commercial?.margin_cents)}</dd></div></dl></section>
      <section className="premium-panel"><div className="premium-panel-title"><TrendingUp size={22}/><h2>Indicadores de Desempenho</h2></div><dl className="premium-tally"><div><dt>Produtos ativos</dt><dd>{inventory.active_products}</dd></div><div><dt>Compras pendentes</dt><dd>{management?.pending_purchases??'—'}</dd></div><div><dt>Estoque crítico</dt><dd>{inventory.critical}</dd></div><div><dt>Saldo previsto (30 dias)</dt><dd>{money(result?.cash_projection_cents)}</dd></div></dl></section></div>
    <div className="premium-row premium-row-bottom"><section className="premium-panel"><div className="premium-panel-title"><ShoppingCart size={22}/><h2>Top Produtos Vendidos</h2></div>{commercial?.top_products.length?<table><thead><tr><th>#</th><th>Produto</th><th>Qtde</th><th>Faturamento</th></tr></thead><tbody>{commercial.top_products.slice(0,5).map((product,index)=><tr key={product.name}><td>{index+1}</td><td><Link href={`${base}/products?q=${encodeURIComponent(product.name)}`}>{product.name}</Link></td><td>{product.quantity}</td><td>{money(product.revenue_cents)}</td></tr>)}</tbody></table>:<div className="premium-empty">Sem vendas de produtos no período.</div>}</section>
      <section className="premium-panel"><div className="premium-panel-title"><ReceiptText size={22}/><h2>Relacionamento Comercial</h2></div><h3>Clientes no período</h3>{management?.top_customers.length?management.top_customers.slice(0,4).map(customer=><div className="premium-list-line" key={customer.customer_id}><Link href={`${base}/customers/${customer.customer_id}`}>{customer.name}</Link><strong>{money(customer.revenue_cents)}</strong></div>):<div className="premium-empty">Sem vendas vinculadas a clientes.</div>}<h3>Fornecedores</h3>{management?.top_suppliers.length?management.top_suppliers.slice(0,3).map(supplier=><div className="premium-list-line" key={supplier.supplier_id}><span>{supplier.name}</span><strong>{money(supplier.amount_cents)}</strong></div>):<div className="premium-empty">Sem compras recebidas no período.</div>}</section>
      {result&&<section className="premium-panel">
        <div className="premium-panel-title"><TrendingUp size={22}/><h2>Resultado do período</h2></div>
        <dl className="premium-tally">
          <div><dt>Margem bruta</dt><dd>{commercial?.margin_cents==null?'Custo incompleto':money(commercial.margin_cents)}</dd></div>
          <div><dt>Despesas operacionais</dt><dd>{money(result.operating_expenses_cents)}</dd></div>
          <div className="total"><dt>Resultado estimado</dt><dd>{result.managerial_result_cents==null?'Custo incompleto':money(result.managerial_result_cents)}</dd></div>
        </dl>
        <h3>Próximos 30 dias</h3>
        <dl className="premium-tally">
          <div><dt>A receber</dt><dd>{money(result.due_receivables_30d_cents)}</dd></div>
          <div><dt>A pagar</dt><dd>{money(result.due_payables_30d_cents)}</dd></div>
        </dl>
        <Link href={financeLink}>Conferir financeiro <ArrowRight size={14}/></Link>
      </section>}</div>
    <p className="premium-note">Saldos em aberto, estoque e pendências mostram a posição atual da filial. Receita líquida considera devoluções. A comparação usa o período imediatamente anterior com a mesma duração. Sem receita anterior, a variação percentual não é calculada. Margem e valorização de estoque dependem dos custos cadastrados.</p></main>;
}
