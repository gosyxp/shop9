import Link from 'next/link';
import { getScope } from '@/lib/scope';
import { ProductSearch } from '@/components/product-search';
import { Box, Plus, Printer, Upload } from 'lucide-react';
import './products-premium.css';
import './products-r21.css';

export const metadata={title:'Produtos'};
export default async function Products({params,searchParams}:{params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{q?:string}>}){
  const {companyId,branchId}=await params;
  const {q}=await searchParams;
  const {membership}=await getScope(companyId,branchId);
  const canWrite=['owner','admin','manager'].includes(membership.role);
  return <main className="premium-products"><header className="premium-products-head"><div className="premium-products-heading"><span><Box size={30}/></span><div><h1>Produtos</h1><p>Cadastro, pesquisa e gestão de produtos da filial</p></div></div>{canWrite&&<div className="premium-products-actions"><Link href={`/app/${companyId}/${branchId}/products/catalog`}>Grade e preços</Link><Link href={`/app/${companyId}/${branchId}/products/labels`}><Printer size={17}/> Etiquetas</Link><Link href={`/app/${companyId}/${branchId}/products/import`}><Upload size={17}/> Importar CSV</Link><Link className="primary" href={`/app/${companyId}/${branchId}/products/new`}><Plus size={17}/> Novo produto</Link></div>}</header><ProductSearch companyId={companyId} branchId={branchId} initialQuery={q??''} canWrite={canWrite}/></main>;
}
