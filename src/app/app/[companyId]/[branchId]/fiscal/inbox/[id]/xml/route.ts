import {getScope} from '@/lib/scope';

export async function GET(_request:Request,{params}:{params:Promise<{companyId:string;branchId:string;id:string}>}){
 const {companyId,branchId,id}=await params;
 if(!/^[0-9a-f-]{36}$/i.test(id))return new Response('Documento inválido.',{status:400});
 const {supabase,membership}=await getScope(companyId,branchId);
 if(!['owner','admin','manager'].includes(membership.role))return new Response('Acesso negado.',{status:403});
 const {data,error}=await supabase.from('fiscal_dfe_inbox').select('nsu,xml_content,source')
  .eq('id',id).eq('company_id',companyId).eq('branch_id',branchId).eq('environment','synthetic').maybeSingle();
 if(error||!data||data.source!=='controlled_fixture')return new Response('XML indisponível.',{status:404});
 return new Response(data.xml_content,{headers:{'Content-Type':'application/xml; charset=utf-8',
  'Content-Disposition':`attachment; filename="synthetic-dfe-${data.nsu}.xml"`,
  'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
