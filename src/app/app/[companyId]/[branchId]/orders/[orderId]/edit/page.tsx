import { CommercialEditor } from '@/components/commercial-editor';
import '../../../quotes/quotes-supreme.css';

export const metadata={title:'Editar pedido'};
export default async function EditPage({params}:{params:Promise<{companyId:string;branchId:string;orderId:string}>}){
  const {companyId,branchId,orderId}=await params;
  return <CommercialEditor kind="order" companyId={companyId} branchId={branchId} documentId={orderId}/>;
}
