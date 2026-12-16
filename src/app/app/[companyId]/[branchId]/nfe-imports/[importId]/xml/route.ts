import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';

export const runtime='nodejs';
type Params={params:Promise<{companyId:string;branchId:string;importId:string}>};
export async function GET(_request:Request,{params}:Params){
  const {companyId,branchId,importId}=await params;
  if(!z.uuid().safeParse(importId).success)notFound();
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const {data,error}=await supabase.from('nfe_imports').select('access_key,original_xml').eq('company_id',companyId)
    .eq('branch_id',branchId).eq('id',importId).maybeSingle();
  if(error)return new Response('XML indisponível.',{status:503});
  if(!data)notFound();
  return new Response(data.original_xml,{headers:{'Content-Type':'application/xml; charset=utf-8',
    'Content-Disposition':`attachment; filename="nfe-${data.access_key}.xml"`,
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
