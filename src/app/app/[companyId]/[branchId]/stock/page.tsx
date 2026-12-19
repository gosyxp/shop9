import Link from 'next/link';
import { AlertTriangle, ArrowRightLeft, Boxes, ClipboardCheck, Package, PackageX, Search, Wallet } from 'lucide-react';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { StockReplenishment, type ReplenishmentRow } from '@/components/stock-replenishment';
import './stock-r21.css';

export const metadata = { title: 'Estoque' };

export default async function StockPage({ params, searchParams }: { params: Promise<{ companyId: string; branchId: string }>; searchParams: Promise<{ q?: string; alert?: string }> }) {
  const { companyId, branchId } = await params;
  const filters=await searchParams;
  const query = filters.q?.trim().slice(0,120) ?? '';
  const stagnant=filters.alert==='stagnant';
  const { supabase, membership } = await getScope(companyId, branchId);
  const args={p_company_id:companyId,p_branch_id:branchId};
  const loadBalances=async()=>{
    if(!query)return supabase.rpc('stock_listing',{...args,p_filter:{recent:true,limit:100}});
    const found=await supabase.rpc('search_products',{...args,p_query:query,p_limit:50,p_offset:0});
    if(found.error)throw new Error('Não foi possível pesquisar o estoque.');
    return supabase.rpc('stock_listing',{...args,p_filter:{ids:(found.data??[]).map((p:{id:string})=>p.id)}});
  };
  const [summary,balances,replenishment,stagnantResult]=await Promise.all([
    supabase.rpc('stock_dashboard',args).single(),loadBalances(),
    supabase.rpc('stock_replenishment',{...args,p_limit:50}),
    stagnant?supabase.rpc('stock_stagnant_products',{...args,p_limit:50}):Promise.resolve({data:[],error:null}),
  ]);
  if(summary.error||balances.error||replenishment.error||stagnantResult.error)throw new Error('Não foi possível carregar o estoque.');
  type StockRow={id:string;product_name:string;unit:string;on_hand:number;available:number;status:string};
  const visibleRows=(balances.data??[]) as StockRow[];
  const data = summary.data as { active_products: number; out_of_stock: number; critical: number; over_max: number; known_value_cents: number | null; unknown_cost_products: number | null };
  const suggestions = replenishment.data as ReplenishmentRow[];
  const base = `/app/${companyId}/${branchId}`;
  const canPurchase = ['owner', 'admin', 'manager'].includes(membership.role);
  const metrics = [
    { label: 'Produtos ativos', value: data.active_products, icon: Package, tone: 'blue' },
    { label: 'Sem estoque', value: data.out_of_stock, icon: PackageX, tone: 'red' },
    { label: 'Estoque crítico', value: data.critical, icon: AlertTriangle, tone: 'amber' },
    { label: 'Acima do máximo', value: data.over_max, icon: Boxes, tone: 'cyan' },
  ];

  return <main className="stock-r21">
    <header className="stock-r21-header"><div><p>PRODUTOS / ESTOQUE</p><h1>Estoque da filial</h1><span>A disponibilidade exclui lotes vencidos. O valor físico e o limite máximo incluem as unidades até a baixa.</span></div><div className="flex flex-wrap gap-2">{canPurchase&&<Link href={`${base}/stock/pdf`}>PDF de estoque</Link>}<Link href={`${base}/products`}>Ver produtos</Link></div></header>
    <nav className="stock-r21-actions" aria-label="Operações de estoque">
      {['owner','admin','manager'].includes(membership.role)&&<Link href={base+'/stock/desk'}><Boxes size={18}/> Central de estoque</Link>}
      <Link href={`${base}/stock/movements`}><ArrowRightLeft size={18}/> Movimentações</Link>
      <Link href={`${base}/stock/inventory`}><ClipboardCheck size={18}/> Inventário</Link>
      <Link href={`${base}/stock/transfers`}><Boxes size={18}/> Transferências</Link>
    </nav>
    <form method="get" className="stock-r21-search"><Search size={20}/><input name="q" type="search" defaultValue={query} maxLength={120} placeholder="Buscar por nome, SKU ou código de barras" aria-label="Buscar no estoque"/><button>Buscar</button>{query&&<Link href={`${base}/stock`}>Limpar</Link>}</form>
    <section className="stock-r21-metrics" aria-label="Resumo do estoque">{metrics.map(metric => <article key={metric.label} className={`stock-r21-metric ${metric.tone}`}><div><metric.icon size={22}/></div><strong>{metric.value}</strong><span>{metric.label}</span></article>)}</section>
    {stagnant&&<section className="stock-r21-balances"><div className="stock-r21-section-head"><div><h2>Produtos sem movimentação há 90 dias</h2><p>Produtos ativos cadastrados há pelo menos 90 dias, sem movimentação nesse período. Até 50 exibidos.</p></div><Link href={`${base}/stock`}>Limpar alerta</Link></div><div className="stock-r21-list">{((stagnantResult.data??[]) as {product_id:string;product_name:string;last_movement_at:string|null}[]).map(item=><div key={item.product_id} className="stock-r21-row"><span className="stock-r21-state critical" aria-hidden="true"/><Link href={`${base}/products/${item.product_id}`}>{item.product_name}</Link><small>{item.last_movement_at?`Última movimentação: ${new Date(item.last_movement_at).toLocaleDateString('pt-BR')}`:'Sem movimentação registrada'}</small></div>)}</div>{!stagnantResult.data?.length&&<p className="stock-r21-empty">Nenhum produto corresponde ao alerta.</p>}</section>}
    <div className="stock-r21-main">
      <section className="stock-r21-balances"><div className="stock-r21-section-head"><div><h2>{query?'Resultado da pesquisa':'Disponível por produto'}</h2><p>{query?'Até 50 produtos encontrados, inclusive saldo zero':'Até 100 produtos com saldo atualizado recentemente'}</p></div><Link href={`${base}/stock/movements`}>Ver histórico</Link></div>
        {visibleRows.length ? <div className="stock-r21-list">{visibleRows.map(row=>{
          const status=row.status==='Sem estoque'?'empty':row.status==='Crítico'?'critical':'ok';
          const format=(v:number)=>Number(v).toLocaleString('pt-BR',{maximumFractionDigits:4});
          return <div key={row.id} className="stock-r21-row">
            <span className={`stock-r21-state ${status}`} aria-label={row.status}/>
            <Link href={canPurchase?`${base}/stock/desk?product=${row.id}`:`${base}/products/${row.id}`}>
              {row.product_name}{row.on_hand>row.available&&<span className="block text-xs">Físico {format(row.on_hand)} · Vencido {format(row.on_hand-row.available)}</span>}
            </Link>
            <span className="stock-r21-quantity">{format(row.available)} {row.unit}</span>
            <small>{row.status}</small>
          </div>;
        })}</div> : <div className="stock-r21-empty"><Boxes size={30}/><strong>{query?'Nenhum produto encontrado':'Nenhum saldo registrado'}</strong><p>{query?'Tente outro nome ou código de produto.':'Os produtos e as movimentações aparecerão aqui quando houver estoque nesta filial.'}</p><Link href={`${base}/products`}>Abrir produtos</Link></div>}
      </section>
      <aside className="stock-r21-value"><div className="stock-r21-value-icon"><Wallet size={23}/></div><span>Valorização conhecida</span><strong>{data.known_value_cents == null ? 'Acesso restrito' : formatMoney(data.known_value_cents)}</strong><p>{data.unknown_cost_products == null ? 'Custos restritos ao perfil autorizado.' : data.unknown_cost_products === 0 ? 'Todos os saldos exibidos têm custo cadastrado.' : `${data.unknown_cost_products} produto(s) com saldo e custo ausente. Valor gerencial parcial.`}</p>{canPurchase&&<Link href={`${base}/purchases`}>Compras e abastecimento <span aria-hidden="true">→</span></Link>}</aside>
    </div>
    <StockReplenishment rows={suggestions} companyId={companyId} branchId={branchId} canPurchase={canPurchase}/>
  </main>;
}
