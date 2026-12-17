import { CommercialEditor } from '@/components/commercial-editor';
import '../../quotes-supreme.css';

export const metadata={title:'Editar orçamento'};
export default async function EditPage({params}:{params:Promise<{companyId:string;branchId:string;quoteId:string}>}){
  const {companyId,branchId,quoteId}=await params;
  return <CommercialEditor kind="quote" companyId={companyId} branchId={branchId} documentId={quoteId}/>;
}
