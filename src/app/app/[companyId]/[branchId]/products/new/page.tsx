import Link from 'next/link';
import { getScope } from '@/lib/scope';
import { ProductForm } from '@/components/product-form';
import '../product-form-supreme.css';

export const metadata={title:'Novo produto'};
export default async function NewProduct({params}:{params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  if (!['owner','admin','manager'].includes(membership.role)) return <p className="rounded-2xl bg-white p-8">Seu perfil não pode cadastrar produtos.</p>;
  const [categories,brands]=await Promise.all([
    supabase.from('product_categories').select('id,name').eq('company_id',companyId).order('name'),
    supabase.from('product_brands').select('id,name').eq('company_id',companyId).order('name'),
  ]);
  if(categories.error||brands.error) throw new Error('Não foi possível carregar o cadastro.');
  return <main className="product-new-page"><Link href={`/app/${companyId}/${branchId}/products`} className="text-xs font-semibold">← Produtos</Link><h1 className="my-6">Novo produto</h1><ProductForm companyId={companyId} branchId={branchId} categories={categories.data??[]} brands={brands.data??[]}/></main>;
}
