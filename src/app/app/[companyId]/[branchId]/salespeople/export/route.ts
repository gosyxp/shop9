import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getScope } from '@/lib/scope';

const cell=(value:string|number)=>{
  let text=String(value);
  if(/^[\s]*[=+@-]/.test(text)&&typeof value==='string')text=`'${text}`;
  return `"${text.replaceAll('"','""')}"`;
};

export async function GET(request:NextRequest,{params}:{params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;
  const start=request.nextUrl.searchParams.get('start'),end=request.nextUrl.searchParams.get('end');
  if(!z.iso.date().safeParse(start).success||!z.iso.date().safeParse(end).success||start!>end!)
    return NextResponse.json({error:'Período inválido.'},{status:400});
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))
    return NextResponse.json({error:'Sem permissão.'},{status:403});
  const {data,error}=await supabase.rpc('salesperson_performance',{
    p_company_id:companyId,p_branch_id:branchId,p_start:start,p_end:end,
  });
  if(error)return NextResponse.json({error:'Relatório indisponível.'},{status:400});
  const headings=['Vendedor','Vendas','Bruto (centavos)','Devoluções (centavos)','Líquido (centavos)',
    'Ticket médio (centavos)','Meta mensal (centavos)','Comissão estimada (centavos)'];
  const rows=(data??[]) as {seller_name:string;sale_count:number;gross_cents:number;refund_cents:number;
    net_cents:number;ticket_cents:number;goal_cents:number;commission_estimated_cents:number}[];
  const lines=[headings.map(cell).join(';'),...rows.map(row=>[
    row.seller_name,row.sale_count,row.gross_cents,row.refund_cents,row.net_cents,row.ticket_cents,
    row.goal_cents,row.commission_estimated_cents,
  ].map(cell).join(';'))];
  return new NextResponse(`\uFEFF${lines.join('\r\n')}\r\n`,{headers:{
    'Content-Type':'text/csv; charset=utf-8',
    'Content-Disposition':`attachment; filename="tr-control-vendedores-${start}-${end}.csv"`,
    'Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff',
  }});
}
