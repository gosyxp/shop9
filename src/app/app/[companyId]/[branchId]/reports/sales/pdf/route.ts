import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { generateReportPdf } from '@/lib/report-pdf';

export const runtime='nodejs';
type Params={params:Promise<{companyId:string;branchId:string}>};
type Sales={sale_count:number;revenue_cents:number;average_ticket_cents:number;margin_cents:number|null;days:{day:string;sales:number;revenue_cents:number}[]};

export async function GET(request:Request,{params}:Params){
  const {companyId,branchId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const query=new URL(request.url).searchParams;
  const from=query.get('from'),to=query.get('to');
  if(!z.iso.date().safeParse(from).success||!z.iso.date().safeParse(to).success||!from||!to||
    from>to||Date.parse(to)-Date.parse(from)>366*86400000)
    return new Response('Período inválido ou acima de 366 dias.',{status:400});
  const [result,companyResult,branchResult,logoResult]=await Promise.all([
    supabase.rpc('sales_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:from,p_to:to}),
    supabase.from('companies').select('trade_name,legal_name,tax_id').eq('id',companyId).single(),
    supabase.from('branches').select('name,tax_id').eq('company_id',companyId).eq('id',branchId).single(),
    supabase.rpc('company_logo_data',{p_company_id:companyId}),
  ]);
  if(result.error||companyResult.error||branchResult.error||logoResult.error)
    return new Response('Não foi possível gerar o relatório.',{status:503});
  const company=companyResult.data,branch=branchResult.data;
  if(!company||!branch)notFound();
  const data=result.data as Sales;
  const logo=(logoResult.data as {data_base64:string}[]|null)?.[0];
  const pdf=await generateReportPdf({title:'Relatório de vendas',subtitle:`Período: ${from} a ${to}`,
    companyName:company.trade_name,companyDetails:[company.legal_name,
      `Filial: ${branch.name} · CNPJ: ${branch.tax_id||company.tax_id||'não informado'}`],
    columns:[{label:'Data',width:205},{label:'Vendas',width:110,align:'right'},
      {label:'Receita líquida',width:200.28,align:'right'}],
    rows:data.days.map(day=>[day.day,String(day.sales),formatMoney(day.revenue_cents)]),
    metrics:[{label:'Vendas',value:String(data.sale_count)},
      {label:'Receita líquida',value:formatMoney(data.revenue_cents)},
      {label:'Ticket médio',value:formatMoney(data.average_ticket_cents)}],
    note:`Receita após devoluções. Margem estimada: ${data.margin_cents==null?'custo incompleto':formatMoney(data.margin_cents)}. Dados gerenciais; não substitui documento fiscal.`,
    logoPng:logo?new Uint8Array(Buffer.from(logo.data_base64,'base64')):undefined});
  return new Response(Buffer.from(pdf),{headers:{'Content-Type':'application/pdf',
    'Content-Disposition':`attachment; filename="relatorio-vendas-${from}-${to}.pdf"`,
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
