import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { CashPanel, type CashBreakdown, type CashSession } from '@/components/cash-panel';
import { SaleTerminal, type CartItem } from '@/components/sale-terminal';

export const metadata={title:'Frente de caixa'};
export default async function PosPage({params,searchParams}:{
  params:Promise<{companyId:string;branchId:string}>;
  searchParams:Promise<{resume?:string;product?:string;commercial?:string;customer?:string;customerName?:string}>;
}){
  const {companyId,branchId}=await params;
  const {resume,product,commercial,customer,customerName}=await searchParams;
  const {supabase,user,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  let salesQuery=supabase.from('sales').select('id,status,total_cents,discount_cents,surcharge_cents,customer_id,customer_name,seller_id,operator_id,created_at')
    .eq('company_id',companyId).eq('branch_id',branchId).order('created_at',{ascending:false}).limit(30);
  if(membership.role==='operator')salesQuery=salesQuery.eq('operator_id',user.id);
  const [cashResult,salesResult,customersResult,sellersResult,assignedResult]=await Promise.all([
    supabase.from('cash_sessions').select('id,register_name,operator_id,status,opening_cents,expected_cents,counted_cents,variance_cents,opened_at,closed_at')
      .eq('company_id',companyId).eq('branch_id',branchId).order('opened_at',{ascending:false}).limit(30),
    salesQuery,
    supabase.rpc('search_customers',{p_company_id:companyId,p_branch_id:branchId,p_query:'',p_limit:100}),
    supabase.rpc('salesperson_options',{p_company_id:companyId,p_branch_id:branchId}),
    supabase.rpc('current_salesperson',{p_company_id:companyId,p_branch_id:branchId}),
  ]);
  if(cashResult.error||salesResult.error||customersResult.error||sellersResult.error||assignedResult.error)throw new Error('Não foi possível carregar o PDV.');
  const customers=(customersResult.data??[]) as {id:string;name:string}[];
  let selectedCustomer=customers.find(item=>item.id===customer);
  if(!selectedCustomer&&z.uuid().safeParse(customer).success&&customerName?.trim()){
    const match=await supabase.rpc('search_customers',{p_company_id:companyId,p_branch_id:branchId,p_query:customerName.trim().slice(0,160),p_limit:100});
    if(match.error)throw new Error('Não foi possível confirmar o cliente selecionado.');
    selectedCustomer=((match.data??[]) as {id:string;name:string}[]).find(item=>item.id===customer);
    if(selectedCustomer)customers.push(selectedCustomer);
  }
  const manager=['owner','admin','manager'].includes(membership.role);
  const sessions=(cashResult.data??[]) as CashSession[];
  const available=manager?sessions:sessions.filter(s=>s.operator_id===user.id);
  const breakdowns=await Promise.all(available.filter(session=>session.status==='open').map(async session=>{
    const {data,error}=await supabase.rpc('cash_session_breakdown',{p_session_id:session.id});
    if(error||!data||data.session_id!==session.id)throw new Error('Não foi possível conferir os valores do caixa.');
    return data as CashBreakdown;
  }));
  const sales=(salesResult.data??[]) as {id:string;status:string;total_cents:number;discount_cents:number;surcharge_cents:number;customer_id:string|null;customer_name:string|null;seller_id:string|null;operator_id:string;created_at:string}[];
  const suspended=sales.filter(s=>s.status==='suspended'&&(manager||s.operator_id===user.id));
  const requestHeaders=await headers();
  const stationId=process.env.TR_CONTROL_LOCAL_HTTPS==='1'&&requestHeaders.get('x-forwarded-proto')==='https'
    ?requestHeaders.get('x-tr-control-terminal-id'):null;
  const terminalLabel=stationId&&/^[a-zA-Z0-9_-]{4,100}$/.test(stationId)?stationId:'Este computador';
  const resumeSale=z.uuid().safeParse(resume).success?suspended.find(s=>s.id===resume):undefined;
  let initialCart:CartItem[]=[];
  if(resumeSale){
    const {data,error}=await supabase.from('sale_lines')
      .select('product_id,product_name,unit,quantity,unit_price_cents,discount_cents')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('sale_id',resumeSale.id);
    if(error)throw new Error('Não foi possível carregar a venda suspensa.');
    initialCart=(data??[]).map(line=>({
      id:line.product_id,name:line.product_name,sku:null,barcode:null,unit:line.unit,
      sale_price_cents:Number(line.unit_price_cents),quantity:Number(line.quantity),
      discount:(Number(line.discount_cents)/100).toFixed(2).replace('.',','),
    }));
  }
  if(!resumeSale&&z.uuid().safeParse(product).success){
    const {data,error}=await supabase.from('products').select('id,name,sku,barcode,unit,sale_price_cents')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('id',product!).eq('active',true).maybeSingle();
    if(error)throw new Error('Não foi possível carregar o produto.');
    if(data)initialCart=[{...data,quantity:1,discount:'0,00'}];
  }
  return <main className="pos-page">
    <SaleTerminal companyId={companyId} branchId={branchId} companyName={membership.company!.trade_name} branchName={(await getScope(companyId,branchId)).branch.name} segment={membership.company!.segment} commercial={commercial==='1'} operator={user.email??'Operador'} terminalLabel={terminalLabel} manager={manager} sessions={available} suspendedSales={suspended.map(s=>({id:s.id,total_cents:s.total_cents,created_at:s.created_at}))} recentSaleId={sales.find(s=>s.status==='completed')?.id} customers={customers} sellers={(sellersResult.data??[]) as {id:string;code:string;name:string;active:boolean}[]} initialCart={initialCart} resumeId={resumeSale?.id} initialDiscount={resumeSale?.discount_cents} initialSurcharge={resumeSale?.surcharge_cents} initialCustomer={resumeSale?resumeSale.customer_name??'':selectedCustomer?.name??''} initialCustomerId={resumeSale?resumeSale.customer_id??'':selectedCustomer?.id??''} initialSellerId={resumeSale?.seller_id??assignedResult.data??''} assignedSellerId={membership.role==='operator'?assignedResult.data:null} local={process.env.TR_CONTROL_MODE==='local'} demo={process.env.NODE_ENV==='development'&&process.env.TR_CONTROL_DEMO==='1'}/>
    <section className="pos-secondary" aria-label="Caixa e histórico"><div className="pos-secondary-inner"><CashPanel companyId={companyId} branchId={branchId} sessions={available} manager={manager} breakdowns={breakdowns}/>
    <section id="historico" className="tr-card mt-6 rounded-2xl border border-[#e3e9f1] bg-white p-5"><div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">Vendas recentes</h2><Link href={`/app/${companyId}/${branchId}`} className="text-sm font-semibold text-[#2563eb]">Voltar ao dashboard</Link></div>
      {sales.length?<div className="mt-3 divide-y divide-[#e3e9f1]">{sales.map(sale=><div key={sale.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><div><strong>{sale.status==='suspended'?'Suspensa':sale.status==='completed'?'Concluída':'Cancelada'}</strong><small className="ml-2 text-[#71809a]">{new Date(sale.created_at).toLocaleString('pt-BR')}</small><span className="ml-2">{sale.customer_name??''}</span></div><div className="flex items-center gap-3"><strong>{formatMoney(sale.total_cents)}</strong>{sale.status==='suspended'?(manager||sale.operator_id===user.id)&&<><Link href={`?resume=${sale.id}`} className="text-xs font-semibold text-[#005DB8]">Retomar</Link><Link href={`/app/${companyId}/${branchId}/pos/sales/${sale.id}`} className="text-xs font-semibold text-[#005DB8]">Detalhes</Link></>:<Link href={`/app/${companyId}/${branchId}/pos/sales/${sale.id}`} className="text-xs font-semibold text-[#005DB8]">Detalhes</Link>}</div></div>)}</div>:<p className="mt-4 text-sm text-[#71809a]">Nenhuma venda registrada nesta filial.</p>}
    </section></div></section>
  </main>;
}
