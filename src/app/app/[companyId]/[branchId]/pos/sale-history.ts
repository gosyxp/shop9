import { z } from 'zod';
import type { getScope } from '@/lib/scope';

type Client=Awaited<ReturnType<typeof getScope>>['supabase'];
type Filter={companyId:string;branchId:string;manager:boolean;operatorId:string;resume?:string};
type Sale={
  id:string;status:string;total_cents:number;discount_cents:number;surcharge_cents:number;
  customer_id:string|null;customer_name:string|null;seller_id:string|null;operator_id:string;created_at:string;
};

export async function loadSaleHistory(client:Client,{companyId,branchId,manager,operatorId,resume}:Filter){
  const salesQuery=()=>{
    const query=client.from('sales').select('id,status,total_cents,discount_cents,surcharge_cents,customer_id,customer_name,seller_id,operator_id,created_at')
      .eq('company_id',companyId).eq('branch_id',branchId);
    return manager?query:query.eq('operator_id',operatorId);
  };
  const [recent,suspended,selected]=await Promise.all([
    salesQuery().order('created_at',{ascending:false}).limit(30),
    salesQuery().eq('status','suspended').order('created_at',{ascending:false}),
    resume&&z.uuid().safeParse(resume).success
      ?salesQuery().eq('status','suspended').eq('id',resume).maybeSingle():null,
  ]);
  if(recent.error||suspended.error||selected?.error)throw new Error('Não foi possível recuperar as vendas do caixa.');
  return {
    sales:(recent.data??[]) as Sale[],
    suspended:(suspended.data??[]) as Sale[],
    resumeSale:selected?.data as Sale|null|undefined,
  };
}
