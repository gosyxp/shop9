'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { assignSalespersonOperator, type SalespersonState } from '@/app/salesperson-actions';

export function SalespersonOperatorLink({companyId,branchId,sellerId,currentUserId,accounts}:{
  companyId:string;branchId:string;sellerId:string;currentUserId:string|null;
  accounts:{user_id:string;label:string}[];
}){
  const [state,action,pending]=useActionState<SalespersonState,FormData>(assignSalespersonOperator,{});
  const router=useRouter();
  useEffect(()=>{if(state.success)router.refresh();},[state.success,router]);
  return <form action={action} className="mt-4 flex flex-wrap items-end gap-2 border-t border-[#dce5f1] pt-4 text-xs">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
    <input type="hidden" name="seller_id" value={sellerId}/>
    <label className="min-w-[220px] flex-1 font-semibold">Conta do operador
      <select name="operator_user_id" defaultValue={currentUserId??''} className="mt-1 h-10 w-full rounded-lg border border-[#cdd8e7] bg-white px-3 text-sm">
        <option value="">Sem vínculo</option>{accounts.map(account=><option key={account.user_id} value={account.user_id}>{account.label}</option>)}
      </select>
    </label>
    <button disabled={pending} className="h-10 rounded-lg bg-[#075bc5] px-4 font-bold text-white disabled:opacity-50">{pending?'Salvando...':'Salvar vínculo'}</button>
    {state.error&&<p role="alert" className="w-full text-[#b42318]">{state.error}</p>}
    {state.success&&<p role="status" className="w-full text-[#047a45]">Vínculo salvo.</p>}
  </form>;
}
