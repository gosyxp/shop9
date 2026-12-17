import Link from 'next/link';
import {notFound} from 'next/navigation';
import {demoEnabled} from '@/lib/demo-enabled';
import {getScope} from '@/lib/scope';
import {formatMoney} from '@/lib/money';
import {formatQuoteDate} from '@/lib/quote-date';
import {orderStatus} from '@/components/commercial-confirmation';
import {CarrierForm,type Dispatch} from '@/components/dispatch-panel';
import {ChannelImport} from '@/components/channel-import';
import type {CatalogSku} from '@/lib/channel-order';
import '../../finance/control/control.css';

export const metadata={title:'Loja virtual e entregas'};
export default async function Channels({params}:{params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const demo=demoEnabled(),base=`/app/${companyId}/${branchId}/orders`;
  const [carriers,imports,catalog,customers,orders]=await Promise.all([
    supabase.from('carriers').select('id,name,contact').eq('company_id',companyId).eq('branch_id',branchId).order('name'),
    supabase.from('channel_orders').select('external_id,channel,order_id').eq('company_id',companyId).eq('branch_id',branchId).order('created_at',{ascending:false}).limit(100),
    demo?supabase.rpc('channel_catalog',{p_company_id:companyId,p_branch_id:branchId,p_cursor:null}):null,
    demo?supabase.from('customers').select('id,name').eq('company_id',companyId).eq('active',true).order('name').limit(1000):null,
    supabase.from('commercial_documents').select('id,document_number,status,delivery_due,total_cents,shipping_cents')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('kind','order').order('created_at',{ascending:false}).limit(100),
  ]);
  if([carriers,imports,catalog,customers,orders].some(r=>r?.error))throw Error('Não foi possível abrir a gestão de pedidos.');
  const ids=(orders.data??[]).map(o=>o.id);
  const log=ids.length?await supabase.from('dispatch_events').select('order_id,carrier_id,tracking,packages,eta,state,step')
    .eq('company_id',companyId).eq('branch_id',branchId).in('order_id',ids).order('created_at',{ascending:false}).limit(1000):null;
  if(log?.error)throw Error('Não foi possível carregar as entregas.');
  const events=new Map<string,Pick<Dispatch,'state'|'carrier_id'|'packages'|'eta'|'tracking'>>();
  for(const event of log?.data??[])if(!events.has(event.order_id))events.set(event.order_id,event);
  const items=(catalog?.data??[]) as CatalogSku[],sample=items.find(i=>i.active&&i.stock>0&&i.price>0)??items.find(i=>i.active&&i.price>0);
  const due=new Date(new Date().valueOf()+3*86400000).toISOString().slice(0,10);
  return <main className="tr-control-ledger">
    <header><div><Link href={base} className="hub-link">Pedidos</Link><h1>Loja virtual e entregas</h1>
      <p>Catálogo, pedidos e acompanhamento das saídas da filial.</p></div>
      <Link className="hub-link" href={base+'/new'}>Novo pedido →</Link></header>
    <section className="hub-panel">
      <div className="hub-head"><h2>Exportar catálogo e saldos</h2><div className="hub-row">
        <a href={base+'/channels/catalog?format=json'} className="hub-link">Baixar JSON</a>
        <a href={base+'/channels/catalog?format=csv'} className="hub-link">Baixar CSV</a></div></div>
      <p>Inclui itens com SKU, variações, preço de varejo em centavos e saldo físico. Os inativos saem com saldo zero.
        Gere um novo arquivo depois de movimentar o estoque. A conexão automática com uma plataforma externa permanece desativada.</p>
    </section>
    {demo&&<ChannelImport company={companyId} branch={branchId} customers={customers?.data??[]} sku={sample} due={due}/>}
    <section className="hub-panel"><h2>Transportadoras e entrega própria</h2>
      <CarrierForm company={companyId} branch={branchId}/>
      <div className="hub-row">{carriers.data?.map(c=><span key={c.id} className="hub-chip">{c.name} {c.contact}</span>)}</div>
    </section>
    <section className="hub-panel">
      <h2>Expedição · últimos 100 pedidos</h2>
      <p>Abra um pedido para informar transportadora, volumes, peso, rastreio e destino da entrega.</p>
      <div className="hub-scroll"><table className="min-w-[720px]"><thead><tr>
        {['Pedido','Origem','Situação','Expedição','Previsão','Frete','Total'].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{orders.data?.map(o=>{
          const src=imports.data?.find(i=>i.order_id===o.id),event=events.get(o.id);
          const carrier=carriers.data?.find(c=>c.id===event?.carrier_id);
          return <tr key={o.id}><td><Link className="hub-link" href={base+'/'+o.id}>#{o.document_number}</Link></td>
            <td>{src?src.channel+' · '+src.external_id:'Interno'}</td><td>{orderStatus(o.status)}</td>
            <td>{event&&o.status!=='cancelled'?<>{({planned:'Planejada',shipped:'Em transporte',returned:'Devolvida',delivered:'Entregue'})[event.state]}
              <small className="block">{carrier?.name} · {event.packages} volume(s) {event.tracking}</small></>:'—'}</td>
            <td>{formatQuoteDate(event?.eta??o.delivery_due)}</td><td>{formatMoney(o.shipping_cents)}</td><td>{formatMoney(o.total_cents)}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {!orders.data?.length&&<p>Nenhum pedido cadastrado nesta filial.</p>}
    </section>
  </main>;
}
