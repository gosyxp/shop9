import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ClipboardList, FileText, PackageSearch, Search, ShoppingCart } from 'lucide-react';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { quoteDateInput } from '@/lib/quote-date';
import './commercial.css';

export const metadata={title:'Central de atendimento'};
type Props={params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{q?:string}>};
type Doc={id:string;kind:string;document_number:number;status:string;total_cents:number;valid_until:string|null;created_at:string};
type SellerSnapshot={seller_name:string;goal_cents:number;sales_count:number;net_cents:number;
  refund_cents:number;commission_estimated_cents:number;quotes_count:number;orders_count:number};
export default async function CommercialPage({params,searchParams}:Props){
  const {companyId,branchId}=await params;
  const {supabase,membership,user,branch}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  const q=(await searchParams).q?.trim().slice(0,120)??'';
  const base=`/app/${companyId}/${branchId}`;
  const demoOwner=process.env.TR_CONTROL_DEMO_PORTABLE==='1'&&process.env.HOSTNAME==='127.0.0.1'&&membership.role==='owner';
  const own=membership.role==='operator'||demoOwner;
  let documentsQuery=supabase.from('commercial_documents').select('id,kind,document_number,status,total_cents,valid_until,created_at')
    .eq('company_id',companyId).eq('branch_id',branchId).order('created_at',{ascending:false}).limit(30);
  let salesQuery=supabase.from('sales').select('id,total_cents,created_at,status').eq('company_id',companyId).eq('branch_id',branchId)
    .eq('status','completed').order('created_at',{ascending:false}).limit(10);
  if(own){documentsQuery=documentsQuery.eq('created_by',user.id);salesQuery=salesQuery.eq('operator_id',user.id);}
  const [docsResult,salesResult,productsResult,customersResult,zoneResult,sellerResult]=await Promise.all([
    documentsQuery,salesQuery,
    supabase.rpc('search_products',{p_company_id:companyId,p_branch_id:branchId,p_query:q,p_limit:18,p_offset:0}),
    supabase.rpc('search_customers',{p_company_id:companyId,p_branch_id:branchId,p_query:q,p_limit:18}),
    supabase.rpc('company_timezone',{p_company_id:companyId}),
    own&&!demoOwner?supabase.rpc('my_salesperson_snapshot',{p_company_id:companyId,p_branch_id:branchId}):Promise.resolve({data:null,error:null}),
  ]);
  if(docsResult.error||salesResult.error||productsResult.error||customersResult.error||zoneResult.error||sellerResult.error)
    throw new Error('Não foi possível abrir a central comercial.');
  const products=(productsResult.data??[]) as {id:string;name:string;sku:string|null;barcode:string|null;unit:string;sale_price_cents:number}[];
  const customers=(customersResult.data??[]) as {id:string;name:string}[];
  const stockResult=products.length
    ?await supabase.from('stock_balances').select('product_id,quantity').eq('company_id',companyId).eq('branch_id',branchId).in('product_id',products.map(product=>product.id))
    :{data:[],error:null};
  if(stockResult.error)throw new Error('Não foi possível consultar o estoque desta filial.');
  let docs=(docsResult.data??[]) as Doc[];
  if(own){
    const quoteIds=docs.filter(doc=>doc.kind==='quote').map(doc=>doc.id);
    if(quoteIds.length){
      const converted=await supabase.from('commercial_documents').select('id,kind,document_number,status,total_cents,valid_until,created_at')
        .eq('company_id',companyId).eq('branch_id',branchId).eq('kind','order').in('source_quote_id',quoteIds)
        .order('created_at',{ascending:false}).limit(30);
      if(converted.error)throw new Error('Não foi possível carregar seus pedidos.');
      docs=[...new Map([...docs,...((converted.data??[]) as Doc[])].map(doc=>[doc.id,doc])).values()]
        .sort((a,b)=>new Date(b.created_at).getTime()-new Date(a.created_at).getTime()).slice(0,30);
    }
  }
  const zone=typeof zoneResult.data==='string'?zoneResult.data:'America/Sao_Paulo';
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  let seller=(sellerResult.data??null) as SellerSnapshot|null;
  if(demoOwner){
    const performance=await supabase.rpc('salesperson_performance',{
      p_company_id:companyId,p_branch_id:branchId,p_start:`${today.slice(0,7)}-01`,p_end:today,
    });
    if(performance.error)throw new Error('Não foi possível carregar o vendedor da demonstração.');
    const row=((performance.data??[]) as {seller_id:string;seller_name:string;goal_cents:number;sale_count:number;
      net_cents:number;refund_cents:number;commission_estimated_cents:number}[])
      .find(person=>person.seller_name.startsWith('Vendedor Demonstração'));
    if(row){
      const [year,month]=today.slice(0,7).split('-').map(Number);
      const start=`${today.slice(0,7)}-01T00:00:00-03:00`;
      const end=`${new Date(Date.UTC(year,month,1)).toISOString().slice(0,10)}T00:00:00-03:00`;
      const count=async(kind:'quote'|'order')=>supabase.from('commercial_documents').select('id',{count:'exact',head:true})
        .eq('company_id',companyId).eq('branch_id',branchId).eq('seller_id',row.seller_id)
        .eq('kind',kind).gte('created_at',start).lt('created_at',end);
      const [quotesCount,ordersCount]=await Promise.all([count('quote'),count('order')]);
      if(quotesCount.error||ordersCount.error)throw new Error('Não foi possível contar os documentos do vendedor.');
      seller={seller_name:row.seller_name,goal_cents:row.goal_cents,sales_count:row.sale_count,
        net_cents:row.net_cents,refund_cents:row.refund_cents,commission_estimated_cents:row.commission_estimated_cents,
        quotes_count:quotesCount.count??0,orders_count:ordersCount.count??0};
    }
  }
  const quotes=docs.filter(doc=>doc.kind==='quote'),orders=docs.filter(doc=>doc.kind==='order');
  const waiting=quotes.filter(doc=>['draft','sent','approved'].includes(doc.status)&&doc.valid_until&&quoteDateInput(doc.valid_until)>=today);
  const expired=quotes.filter(doc=>['draft','sent','approved'].includes(doc.status)&&doc.valid_until&&quoteDateInput(doc.valid_until)<today);
  const balances=new Map<string,number>();
  for(const balance of stockResult.data??[])balances.set(balance.product_id,(balances.get(balance.product_id)??0)+Number(balance.quantity));
  const actions=[
    {label:'Nova venda',hint:'Produtos → receber → finalizar',href:`${base}/pos?commercial=1`,icon:ShoppingCart},
    {label:'Novo orçamento',hint:'Produtos → conferir → salvar',href:`${base}/quotes`,icon:FileText},
    {label:'Novo pedido',hint:'Produtos → condições → registrar',href:`${base}/orders/new`,icon:ClipboardList},
    {label:'Consultar clientes',hint:'Encontre o cadastro pelo nome',href:'#clientes',icon:Search},
  ];
  return <main className="commercial-hub"><header className="commercial-hero"><div><small>TR CONTROL · ATENDIMENTO COMERCIAL</small><h1>Bom atendimento começa aqui.</h1><p>{branch.name} · {own?'Seus atendimentos e vendas':'Atendimentos da filial'}</p></div><span>{membership.role==='operator'?'ÁREA DO OPERADOR':'ÁREA COMERCIAL'}</span></header>
    {own&&<section className="commercial-recent" aria-label="Meu desempenho"><div className="commercial-section-title"><h2>{seller?`Meu mês · ${seller.seller_name}`:'Meu desempenho'}</h2></div>{seller?<><div className="commercial-indicators"><span><b>{seller.sales_count}</b> vendas concluídas</span><span><b>{formatMoney(seller.net_cents)}</b> vendas líquidas</span><span><b>{formatMoney(seller.goal_cents)}</b> meta mensal</span><span><b>{formatMoney(seller.commission_estimated_cents)}</b> comissão estimada</span><span><b>{seller.quotes_count}</b> orçamentos criados</span><span><b>{seller.orders_count}</b> pedidos criados</span></div><p className="commercial-indicator-note">Mês atual da empresa. Vendas líquidas e comissão descontam devoluções ({formatMoney(seller.refund_cents)}). Comissão estimada não é pagamento aprovado.</p></>:<p className="commercial-indicator-note">Seu usuário ainda não foi vinculado a um cadastro de vendedor nesta filial. Um gerente pode fazer o vínculo em Vendedores.</p>}</section>}
    <div className="commercial-actions">{actions.map(item=><Link key={item.label} href={item.href}><item.icon size={28}/><strong>{item.label}</strong><small>{item.hint}</small></Link>)}</div>
    <section className="commercial-search"><div className="commercial-section-title"><PackageSearch size={23}/><h2>Encontre produto ou cliente</h2></div><form action={`${base}/commercial`} method="get"><Search size={20}/><input name="q" type="search" defaultValue={q} placeholder="Nome do cliente, produto, SKU ou código de barras" aria-label="Pesquisar produto ou cliente" autoFocus/><button>Pesquisar</button></form>
      <div className="commercial-product-list">{products.map(product=><article key={product.id}><div><strong>{product.name}</strong><small>{product.sku??product.barcode??'Sem código'} · Estoque: {(balances.get(product.id)??0).toLocaleString('pt-BR',{maximumFractionDigits:4})} {product.unit}</small></div><b>{formatMoney(product.sale_price_cents)}</b><div className="commercial-product-actions"><Link href={`${base}/pos?commercial=1&product=${product.id}`}>Vender</Link><Link href={`${base}/quotes?product=${product.id}`}>Orçar</Link></div></article>)}{!products.length&&<p className="commercial-empty">Nenhum produto encontrado nesta filial.</p>}</div>
    </section>
    <section id="clientes" className="commercial-recent"><div className="commercial-section-title"><Search size={23}/><h2>Consultar clientes</h2></div><p className="commercial-indicator-note">Pesquise pelo nome no campo acima. A consulta mostra somente nomes e permite selecionar o cliente no atendimento.</p><div className="commercial-docs">{customers.map(customer=><Link key={customer.id} href={`${base}/pos?customer=${customer.id}&customerName=${encodeURIComponent(customer.name)}`}><span><strong>{customer.name}</strong><small>Selecionar no PDV</small></span><ShoppingCart size={17}/></Link>)}</div>{!customers.length&&<p className="commercial-empty">Nenhum cliente encontrado.</p>}</section>
    <section id="atendimentos" className="commercial-recent"><div className="commercial-section-title"><ClipboardList size={23}/><h2>Atendimentos recentes</h2></div><div className="commercial-indicators"><span><b>{waiting.length}</b> propostas aguardando</span><span><b>{expired.length}</b> vencidas</span><span><b>{orders.length}</b> pedidos recentes</span><span><b>{salesResult.data?.length??0}</b> vendas recentes</span></div><p className="commercial-indicator-note">Resumo dos últimos 30 atendimentos e 10 vendas da filial.</p>
      {docs.length?<div className="commercial-docs">{docs.slice(0,12).map(doc=><Link key={doc.id} href={`${base}/${doc.kind==='quote'?'quotes':'orders'}/${doc.id}`}><span><strong>{doc.kind==='quote'?'Orçamento':'Pedido'} #{doc.document_number}</strong><small>{new Date(doc.created_at).toLocaleDateString('pt-BR')} · {doc.status}</small></span><b>{formatMoney(doc.total_cents)}</b></Link>)}</div>:<p className="commercial-empty">Nenhum atendimento registrado ainda.</p>}
      {(salesResult.data??[]).length>0&&<><h3>{own?'Minhas vendas recentes':'Vendas recentes da filial'}</h3><div className="commercial-docs">{(salesResult.data??[]).map(sale=><Link key={sale.id} href={`${base}/pos/sales/${sale.id}`}><span><strong>Venda de {new Date(sale.created_at).toLocaleDateString('pt-BR')}</strong><small>Abrir comprovante e detalhes</small></span><b>{formatMoney(sale.total_cents)}</b></Link>)}</div></>}
    </section>
  </main>;
}
