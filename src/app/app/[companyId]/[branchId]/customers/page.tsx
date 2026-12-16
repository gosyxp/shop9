import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { CustomerForm } from '@/components/customer-form';
import { CustomerDirectory } from '@/components/customer-directory';
import './customers-r21.css';

export const metadata={title:'Clientes e caderneta'};
export default async function CustomersPage({params}:{params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const {data,error}=await supabase.from('customers').select('id,name,classification,credit_limit_cents,active')
    .eq('company_id',companyId).order('name').limit(100);
  if(error)throw new Error('Não foi possível carregar clientes.');
  return <main className="customer-workspace"><header><p className="text-xs font-bold uppercase tracking-[.16em] text-[#0065D1]">Relacionamento</p><h1 className="mt-2 text-3xl font-semibold tracking-[-.05em]">Clientes e caderneta</h1><p className="mt-2 text-sm text-[#71809a]">Cadastro compartilhado pela empresa. O crédito é validado no banco antes de cada venda a prazo.</p></header>
    <div className="customer-workspace-grid"><section className="tr-card customer-create"><span className="customer-create-kicker">NOVO CADASTRO</span><h2>Adicionar cliente</h2><p>Informe o nome e o limite inicial. Complete os demais dados na ficha após cadastrar.</p><CustomerForm companyId={companyId} branchId={branchId}/></section>
    <CustomerDirectory customers={data??[]} base={`/app/${companyId}/${branchId}/customers`}/></div>
  </main>;
}
