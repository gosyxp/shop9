import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { CompanyIdentityForm } from '@/components/company-identity-form';
import './identity.css';

export const metadata={title:'Identidade comercial'};
export default async function IdentityPage({params}:{params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin'].includes(membership.role))notFound();
  const [companyResult,profileResult,logoResult]=await Promise.all([
    supabase.from('companies').select('trade_name,legal_name,tax_id,address').eq('id',companyId).single(),
    supabase.from('company_commercial_profiles').select('phone,whatsapp,email,thank_you,default_quote_notes,quote_validity_days,quote_pdf_photos').eq('company_id',companyId).maybeSingle(),
    supabase.rpc('company_logo_data',{p_company_id:companyId}),
  ]);
  if(companyResult.error||profileResult.error||logoResult.error)throw new Error('Não foi possível abrir a identidade comercial.');
  const logo=(logoResult.data as {data_base64:string;sha256:string}[]|null)?.[0];
  const logoUrl=logo?`data:image/png;base64,${logo.data_base64}`:null;
  return <main className="identity-page"><Link href={`/app/${companyId}/${branchId}`}>← Gestão</Link>
    <header><span>TR CONTROL · PERSONALIZAÇÃO</span><h1>Identidade comercial</h1><p>Defina como sua empresa aparece nos orçamentos e comprovantes comerciais.</p></header>
    <CompanyIdentityForm companyId={companyId} branchId={branchId} company={companyResult.data} profile={profileResult.data} logoUrl={logoUrl}/>
  </main>;
}
