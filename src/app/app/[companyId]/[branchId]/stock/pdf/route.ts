import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { generateReportPdf } from '@/lib/report-pdf';

export const runtime='nodejs';
type Params={params:Promise<{companyId:string;branchId:string}>};
type Stock={id:string;available:number;product_name:string;sku:string|null;unit:string;on_hand:number;minimum_quantity:number;status:string};
const quantity=(value:number)=>Number(value).toLocaleString('pt-BR',{maximumFractionDigits:4});

export async function GET(_request:Request,{params}:Params){
  const {companyId,branchId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const [summaryResult,companyResult,branchResult,logoResult]=await Promise.all([
    supabase.rpc('stock_dashboard',{p_company_id:companyId,p_branch_id:branchId}).single(),
    supabase.from('companies').select('trade_name,legal_name,tax_id').eq('id',companyId).single(),
    supabase.from('branches').select('name,tax_id').eq('company_id',companyId).eq('id',branchId).single(),
    supabase.rpc('company_logo_data',{p_company_id:companyId}),
  ]);
  if([summaryResult,companyResult,branchResult,logoResult].some(result=>result.error))
    return new Response('Não foi possível gerar o relatório.',{status:503});
  const company=companyResult.data,branch=branchResult.data;
  if(!company||!branch)notFound();
  const summary=summaryResult.data as {active_products:number;out_of_stock:number;critical:number};
  if(Number(summary.active_products)>5000)
    return new Response('Relatório acima de 5.000 produtos ou incompleto. Reduza o cadastro antes de exportar.',{status:413});
  const rows:Stock[]=[];
  for(let offset=0;offset<Number(summary.active_products);offset+=500){
    const page=await supabase.rpc('stock_listing',{p_company_id:companyId,p_branch_id:branchId,p_filter:{limit:500,offset}});
    if(page.error)return new Response('Não foi possível completar o relatório.',{status:503});
    rows.push(...((page.data??[]) as Stock[]));
  }
  if(rows.length!==Number(summary.active_products)||new Set(rows.map(r=>r.id)).size!==rows.length)
    return new Response('O estoque mudou durante a exportação. Tente novamente.',{status:409});
  const logo=(logoResult.data as {data_base64:string}[]|null)?.[0];
  const pdf=await generateReportPdf({title:'Relatório de estoque',subtitle:`Posição atual · ${new Date().toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})}`,
    companyName:company.trade_name,companyDetails:[company.legal_name,
      `Filial: ${branch.name} · CNPJ: ${branch.tax_id||company.tax_id||'não informado'}`],
    columns:[{label:'Produto',width:154},{label:'SKU',width:65},{label:'Físico',width:80,align:'right'},
      {label:'Disponível',width:85,align:'right'},
      {label:'Mínimo',width:58,align:'right'},{label:'Estado',width:73.28}],
    rows:rows.map(row=>[row.product_name,row.sku??'',`${quantity(row.on_hand)} ${row.unit}`,`${quantity(row.available)} ${row.unit}`,
      quantity(row.minimum_quantity),row.status]),
    metrics:[{label:'Produtos ativos',value:String(summary.active_products)},
      {label:'Sem estoque',value:String(summary.out_of_stock)},
      {label:'Estoque crítico',value:String(summary.critical)}],
    note:'O físico inclui lotes vencidos até a baixa. A disponibilidade e o estado excluem essas unidades. Apenas produtos ativos da filial. Relatório gerencial não fiscal.',
    logoPng:logo?new Uint8Array(Buffer.from(logo.data_base64,'base64')):undefined});
  return new Response(Buffer.from(pdf),{headers:{'Content-Type':'application/pdf',
    'Content-Disposition':'attachment; filename="relatorio-estoque.pdf"',
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
