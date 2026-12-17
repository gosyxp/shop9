import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {catalogCsv,type CatalogSku} from '@/lib/channel-order';

export async function GET(request:Request,{params}:{params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))return new Response('Acesso restrito.',{status:403});
  const args=z.object({format:z.enum(['json','csv'])}).safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if(!args.success)return new Response('Formato inválido.',{status:400});
  const items:CatalogSku[]=[];
  let cursor:string|null=null;
  for(;;){
    const response=await supabase.rpc('channel_catalog',{p_company_id:companyId,p_branch_id:branchId,p_cursor:cursor});
    if(response.error||!response.data)return new Response('Catálogo indisponível.',{status:502});
    const rows=response.data as CatalogSku[];
    items.push(...rows);
    if(rows.length<500)break;
    if(items.length>100000||rows.at(-1)!.id===cursor)return new Response('Catálogo acima do limite de exportação.',{status:413});
    cursor=rows.at(-1)!.id;
  }
  const {format}=args.data;
  const content=format==='csv'?catalogCsv(items):JSON.stringify({version:1,generated:new Date().toISOString(),items});
  return new Response(content,{headers:{'Content-Type':format==='csv'?'text/csv; charset=utf-8':'application/json',
    'Content-Disposition':`attachment; filename="catalogo-estoque-${branchId.slice(0,8)}.${format}"`,
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
