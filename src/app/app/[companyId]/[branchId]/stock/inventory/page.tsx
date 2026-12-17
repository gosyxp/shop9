import Link from 'next/link';
import { getScope } from '@/lib/scope';
import { FinishInventory, InventoryLineForm, StartInventory } from '@/components/inventory-forms';
import { inventoryStatusLabel } from '@/lib/stock-labels';

export const metadata={title:'Inventário'};
const pageSize=100;
type Product={name:string;barcode:string|null;sku:string|null;unit:string};
type Location={name:string};
type Line={id:string;first_quantity:string|null;second_quantity:string|null;expected_quantity:string;
  products:Product|Product[]|null;stock_locations:Location|Location[]|null};
const card='tr-card mt-6 rounded-2xl border border-[#e3e9f1] bg-white p-5';

export default async function Inventory({params,searchParams}:{
  params:Promise<{companyId:string;branchId:string}>;
  searchParams:Promise<{page?:string;count?:string}>;
}){
  const {companyId,branchId}=await params;
  const query=await searchParams;
  const {supabase,membership}=await getScope(companyId,branchId);
  const canWrite=['owner','admin','manager'].includes(membership.role);
  const scope={companyId,branchId};
  const base=`/app/${companyId}/${branchId}/stock`;
  const counts=()=>supabase.from('inventory_counts')
    .select('id,title,status,blind,opened_at,cancellation_reason,reopened_from')
    .eq('company_id',companyId).eq('branch_id',branchId).order('opened_at',{ascending:false});
  const [active,history]=await Promise.all([
    counts().in('status',['open','review']).limit(1).maybeSingle(),
    counts().limit(20),
  ]);
  if(active.error||history.error)throw new Error('Não foi possível carregar inventários.');
  const current=active.data;
  const progress=current?await supabase.rpc('inventory_progress',{p_count_id:current.id}):null;
  if(progress?.error)throw new Error('Não foi possível verificar o andamento da contagem.');
  const {total,counted}=(progress?.data??{total:0,counted:0}) as {total:number;counted:number};
  const pages=Math.max(1,Math.ceil(total/pageSize));
  const page=query.count===current?.id&&/^\d+$/.test(query.page??'')
    ?Math.min(pages,Math.max(1,Number(query.page))):1;
  const first=(page-1)*pageSize;
  const lines=current?await supabase.from('inventory_count_lines')
    .select('id,product_id,location_id,expected_quantity,first_quantity,second_quantity,products(name,barcode,sku,unit),stock_locations(name)')
    .eq('company_id',companyId).eq('branch_id',branchId).eq('count_id',current.id)
    .order('id').range(first,first+pageSize-1):null;
  if(lines?.error)throw new Error('Não foi possível carregar a contagem.');
  const rows=(lines?.data??[]) as unknown as Line[];
  const link=(target:number)=>`${base}/inventory?count=${current?.id}&page=${target}`;
  const pagination=pages>1&&<nav aria-label="Páginas da contagem" className="my-4 flex flex-wrap items-center gap-4 text-sm">
    {page>1&&<Link href={link(page-1)} className="font-semibold text-[#005DB8]">← Anterior</Link>}
    <span>Página {page} de {pages} · Itens {first+1} a {first+rows.length} de {total}</span>
    {page<pages&&<Link href={link(page+1)} className="font-semibold text-[#005DB8]">Próxima →</Link>}
  </nav>;

  return <main>
    <Link href={base} className="text-xs font-semibold text-[#005DB8]">← Estoque</Link>
    <h1 className="mt-4 text-3xl font-semibold tracking-[-.05em]">Inventário</h1>
    <p className="mt-2 text-sm">A contagem usa os saldos da abertura. Se o estoque mudar, cancele e reabra para atualizar a referência.</p>
    {canWrite&&!current&&<StartInventory {...scope}/>}
    {current&&<section className={card} key={current.id}>
      <h2 className="text-lg font-semibold">{current.title} · {inventoryStatusLabel(current.status)}</h2>
      <p className="mt-1 text-sm">{current.blind?'Contagem cega. Os saldos esperados estão ocultos.':'Os saldos esperados estão visíveis.'}</p>
      <p className="mt-3 font-semibold">{counted} de {total} itens com primeira contagem</p>
      {pagination}
      {rows.length?rows.map(line=>{
        const product=Array.isArray(line.products)?line.products[0]:line.products;
        const location=Array.isArray(line.stock_locations)?line.stock_locations[0]:line.stock_locations;
        return <div key={line.id} className="mt-4 grid items-center gap-3 border-t border-[#e9eef4] pt-4 text-sm lg:grid-cols-[minmax(0,1fr)_auto_minmax(280px,auto)]">
          <div><strong>{product?.name??'Produto'}</strong>
            <small className="block">{product?.barcode??product?.sku??'Sem código'} · {location?.name} · {product?.unit}</small>
            {!current.blind&&<small>Esperado {line.expected_quantity} {product?.unit}</small>}
          </div>
          <span>1ª {line.first_quantity??'—'} · 2ª {line.second_quantity??'—'}</span>
          {canWrite&&<InventoryLineForm {...scope} countId={current.id} lineId={line.id}
            name={product?.name??'produto'} counted={line.first_quantity!==null}/>}
        </div>;
      }):<p className="mt-5 text-sm">Não há saldos para contar.</p>}
      {pagination}
      {canWrite&&<FinishInventory {...scope} countId={current.id} ready={counted===total}/>}
    </section>}
    <section className={card}>
      <h2 className="font-semibold">Histórico recente</h2>
      {(history.data??[]).map(count=><div key={count.id} className="flex flex-wrap justify-between gap-2 border-b border-[#edf1f6] py-3 text-sm">
        <span>{count.title}{count.reopened_from?' · Reaberta':''}</span>
        <span>{inventoryStatusLabel(count.status)} · {new Date(count.opened_at).toLocaleString('pt-BR')}</span>
        {count.cancellation_reason&&<p className="w-full break-words text-sm">Motivo do cancelamento · {count.cancellation_reason}</p>}
      </div>)}
    </section>
  </main>;
}
