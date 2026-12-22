import Link from 'next/link';
import { getScope } from '@/lib/scope';
import { requestTransfer, advanceTransfer } from '@/app/stock-actions';
import { transferStatusLabel } from '@/lib/stock-labels';
import { ReceivingPages } from '@/components/receiving-pages';
import { loadTransferPage, pageNumber, pageSize } from '@/lib/receiving-pages';

export const metadata={title:'Transferências'};
const nextAction:Record<string,[string,string]|undefined>={
  requested:['approve','Aprovar'], approved:['pick','Separar'], picked:['ship','Expedir'],
  shipped:['receive','Receber'], received:['complete','Concluir'],
};
const field='mt-2 h-10 w-full rounded-xl border border-[#dce5ef] bg-white px-3 text-sm';
const submit='rounded-xl bg-[#0065D1] px-5 py-3 text-xs font-bold text-white disabled:opacity-50';
type Match={from_id:string;to_id:string;from_name:string;to_name:string;sku:string;unit:string};
type Filters={page?:string;pending?:string;destination?:string;search?:string;catalog?:string;notice?:string};

export default async function Transfers({params,searchParams}:{
  params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<Filters>;
}){
  const {companyId,branchId}=await params;
  const filters=await searchParams;
  const {supabase,membership}=await getScope(companyId,branchId);
  const canWrite=['owner','admin','manager'].includes(membership.role);
  const page=pageNumber(filters.page),pending=filters.pending==='1';
  const catalog=pageNumber(filters.catalog);
  const search=typeof filters.search==='string'?filters.search.trim().slice(0,100):'';
  const [branches,transfers]=await Promise.all([
    supabase.from('branches').select('id,name,active').eq('company_id',companyId).neq('id',branchId).order('name'),
    loadTransferPage(supabase,{companyId,branchId,page,pending}),
  ]);
  if(branches.error||transfers.error)throw new Error('Não foi possível carregar transferências.');
  const names=new Map(branches.data.map(row=>[row.id,row.name]));
  const destinations=branches.data.filter(row=>row.active);
  const destination=destinations.find(row=>row.id===filters.destination);
  const rows=transfers.data;
  const ids=[...new Set(rows.map(t=>t.from_branch_id===branchId?t.from_product_id:t.to_product_id))];
  const [products,matches]=await Promise.all([
    ids.length?supabase.from('products').select('id,name,sku,unit').eq('company_id',companyId)
      .eq('branch_id',branchId).in('id',ids):null,
    canWrite&&destination?supabase.rpc('stock_transfer_options',{
      p_company_id:companyId,p_from_branch:branchId,p_to_branch:destination.id,p_search:search,
      p_offset:(catalog-1)*pageSize,
    }):null,
  ]);
  if(products?.error||matches?.error)throw new Error('Não foi possível conferir os produtos.');
  const options=(matches?.data??[]) as Match[];
  const keep={destination:destination?.id??'',search,catalog:String(catalog)};
  const pairLink=(number:number)=>'?'+new URLSearchParams({...keep,catalog:String(number)})+'#produtos';
  return <main className="space-y-6">
    <header>
      <Link href={`/app/${companyId}/${branchId}/stock`} className="text-xs font-semibold text-[#005DB8]">← Estoque</Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-[-.05em]">Transferências entre filiais</h1>
      <p className="mt-2 text-sm text-[#71809a]">O saldo sai da origem na expedição e entra no destino no recebimento.</p>
    </header>
    {filters.notice&&<p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
      {filters.notice==='lot'?'Expedição cancelada. Há um lote com outra validade na filial de destino. Confira as fichas antes de expedir.':
        filters.notice==='request'?'Solicitação recusada. Confira as filiais, o código, a unidade e a quantidade.':
        'Transferência recusada. Confira a etapa, o saldo e se os dois cadastros continuam ativos e equivalentes.'}
    </p>}
    {canWrite&&<section className="tr-card space-y-4 rounded-2xl border border-[#e3e9f1] bg-white p-6">
      <h2 className="font-semibold">Solicitar transferência</h2>
      <form method="get" className="grid items-end gap-4 sm:grid-cols-[1fr_1fr_auto]">
        <label className="text-xs font-semibold">Filial de destino
          <select name="destination" required defaultValue={destination?.id??''} className={field}>
            <option value="">Selecione</option>
            {destinations.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold">Produto ou SKU
          <input type="search" name="search" maxLength={100} defaultValue={search} className={field}/>
        </label>
        <button disabled={!destinations.length} className={submit}>Buscar equivalentes</button>
      </form>
      <p className="text-xs text-[#52657a]">Os dois cadastros precisam ter o mesmo SKU e unidade. Se ambos tiverem código de barras, ele também precisa coincidir.</p>
      {destination&&<div id="produtos" key={pairLink(catalog)}>
        <h3 className="text-sm font-semibold">Destino confirmado · {destination.name}</h3>
        {options.length?<form action={requestTransfer} className="mt-3 grid items-end gap-4 sm:grid-cols-[minmax(0,1fr)_140px_auto]">
          <input type="hidden" name="company_id" value={companyId}/>
          <input type="hidden" name="branch_id" value={branchId}/>
          <input type="hidden" name="to_branch_id" value={destination.id}/>
          <label className="min-w-0 text-xs font-semibold">Produto de origem → produto no destino
            <select name="pair" required className={field}>
              <option value="">Selecione</option>
              {options.slice(0,pageSize).map(item=>
                <option key={item.from_id} value={item.from_id+'/'+item.to_id}>
                  {item.sku} · {item.from_name} → {item.to_name} · {item.unit}
                </option>)}
            </select>
          </label>
          <label className="text-xs font-semibold">Quantidade
            <input name="quantity" required type="number" min="0.0001" step="0.0001" className={field}/>
          </label>
          <button className={submit}>Solicitar para {destination.name}</button>
        </form>:<p className="mt-2 text-sm">Nenhum produto equivalente nesta página.</p>}
        <nav className="mt-2 flex gap-4 text-sm text-[#005DB8]" aria-label="Páginas de produtos">
          {catalog>1&&<Link href={pairLink(catalog-1)}>← Produtos anteriores</Link>}
          {options.length>pageSize&&<Link href={pairLink(catalog+1)}>Próximos produtos →</Link>}
        </nav>
      </div>}
    </section>}
    <section id="registros" className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-6">
      <h2 className="font-semibold">Histórico de transferências</h2>
      <ReceivingPages page={page} pending={pending} count={transfers.count??0} keep={keep}/>
      {rows.length?rows.map(t=>{
        const action=nextAction[t.status];
        const outgoing=t.from_branch_id===branchId;
        const product=products?.data?.find(p=>p.id===(outgoing?t.from_product_id:t.to_product_id));
        const branch=names.get(outgoing?t.to_branch_id:t.from_branch_id)??'outra filial';
        const allowed=canWrite&&action&&(action[0]==='receive'||action[0]==='complete'?!outgoing:outgoing);
        return <div key={t.id} className="grid gap-2 border-b border-[#edf1f6] py-4 text-sm sm:grid-cols-[1fr_1fr_auto]">
          <div><strong>{product?.name??'Produto'} · {Number(t.quantity)} {product?.unit}</strong>
            <small className="block text-[#71809a]">{new Date(t.created_at).toLocaleString('pt-BR')}</small>
          </div>
          <div><span className="rounded-full bg-[#eef4ff] px-2 py-1 text-xs font-semibold text-[#005DB8]">{transferStatusLabel(t.status)}</span>
            <small className="mt-2 block text-[#71809a]">{outgoing?'Saída para':'Entrada de'} {branch}</small>
          </div>
          {allowed&&<form action={advanceTransfer} className="flex flex-wrap gap-2">
            <input type="hidden" name="company_id" value={companyId}/>
            <input type="hidden" name="branch_id" value={branchId}/>
            <input type="hidden" name="transfer_id" value={t.id}/>
            <button name="action" value={action[0]} className="rounded-xl border border-[#bdd3f0] px-3 py-2 text-xs font-semibold text-[#005DB8]">{action[1]}</button>
            {outgoing&&<button name="action" value="cancel" className="text-xs font-semibold text-red-800">Cancelar</button>}
          </form>}
        </div>;
      }):<p className="mt-4 text-sm text-[#71809a]">Nenhuma transferência nesta página.</p>}
    </section>
  </main>;
}
