
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {CoverageList} from '@/components/coverage-list';
import {formatMoney} from '@/lib/money';
import '../../finance/control/control.css';

export const metadata={title:'Planejar reposição'};
type Input={params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<Record<string,string|undefined>>};

export default async function CoveragePage({params,searchParams}:Input){
  const {companyId:co,branchId:br}=await params;
  const {supabase,membership}=await getScope(co,br);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const input=await searchParams;
  const integer=(min:number,max:number,standard:number)=>z.coerce.number().int().min(min).max(max).catch(standard);
  const {q,history,lead,safety,cycle,page}=z.object({
    q:z.string().trim().max(120).catch(''),history:integer(1,365,30),lead:integer(0,180,5),
    safety:integer(0,90,2),cycle:integer(1,180,14),page:integer(1,50000,1),
  }).parse(input);
  const {data,error}=await supabase.rpc('stock_coverage',{p_company_id:co,p_branch_id:br,p_history:history,
    p_lead:lead,p_safety:safety,p_cycle:cycle,p_search:q,p_page:page,p_product_id:null});
  if(error||!data)throw Error('Não foi possível calcular a reposição.');
  const base=`/app/${co}/${br}/purchases`;
  const href=(n:number)=>base+'/coverage?'+new URLSearchParams({q,history:String(history),lead:String(lead),
    cycle:String(cycle),safety:String(safety),page:String(n)});
  return <main className="tr-control-ledger">
    <header><div><Link href={base} className="hub-link">Compras e abastecimento</Link>
      <h1>Planejar reposição</h1><p>Confira os saldos e as solicitações em aberto antes de comprar.</p></div>
      <Link className="hub-link" href={base+'?pending=1'}>Compras pendentes</Link></header>
    <form action={base+'/coverage'} method="get" className="hub-panel" key={href(page)}>
      <div className="hub-grid">
        <label>Nome ou código<input type="search" name="q" maxLength={120} defaultValue={q}/></label>
        <label>Histórico em dias<input type="number" name="history" required min={1} max={365} defaultValue={history}/></label>
        <label>Prazo do fornecedor em dias<input type="number" name="lead" required min={0} max={180} defaultValue={lead}/></label>
        <label>Segurança em dias<input type="number" name="safety" required min={0} max={90} defaultValue={safety}/></label>
        <label>Intervalo entre compras em dias<input type="number" name="cycle" required min={1} max={180} defaultValue={cycle}/></label>
      </div>
      <div className="hub-row"><button>Recalcular sugestões</button><Link href={base+'/coverage'}>Limpar filtros</Link></div>
      <details><summary className="cursor-pointer font-semibold">Como a sugestão é calculada</summary>
        <p className="mt-3">Dividimos as vendas concluídas, descontadas as devoluções, pelos dias do histórico, incluindo hoje.
          A cobertura considera apenas o saldo da filial. Para decidir uma nova compra, somamos ao saldo as quantidades pendentes, da solicitação ao recebimento parcial.</p>
        <p className="mt-2">O ponto é o maior valor entre o mínimo, o ponto cadastrado e a demanda durante o prazo com segurança.
          Ao atingir esse ponto, a sugestão completa o máximo cadastrado. Sem máximo, usamos a demanda até a compra seguinte, respeitando o ponto de reposição.</p>
        <p className="mt-2">Produtos vendidos por unidade usam quantidades inteiras. Os custos usam o preço de aquisição cadastrado.
          Estes parâmetros valem para a consulta atual. Solicitar uma cotação cria uma pendência interna, sem envio ao fornecedor.</p>
      </details>
    </form>
    <section className="hub-grid" aria-label="Resultado dos filtros">
      <div className="hub-metric"><span>Produtos analisados</span><strong>{data.count}</strong></div>
      <div className="hub-metric"><span>Para repor</span><strong>{data.short}</strong></div>
      <div className="hub-metric"><span>Custo estimado</span><strong>{formatMoney(data.estimated)}</strong>
        {data.unpriced>0&&<small>{data.unpriced} produto(s) sem custo fora do total</small>}</div>
    </section>
    <CoverageList key={href(page)} page={page} items={data.items} options={{history,lead,safety,cycle,co,br}}/>
    <nav className="hub-row">{page>1&&<Link href={href(page-1)}>Anterior</Link>}
      {page*30<data.count&&<Link href={href(page+1)}>Próxima página</Link>}</nav>
  </main>;
}
