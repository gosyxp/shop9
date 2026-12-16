'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { saveSalesperson, type SalespersonState } from '@/app/salesperson-actions';

type Seller={id:string;code:string;name:string;contact:string;active:boolean;monthly_goal_cents:number;
  commission_percent:number;commission_fixed_cents:number};
const input='mt-1 h-10 w-full rounded-lg border border-[#cdd8e7] bg-white px-3 text-sm';
const money=(cents:number)=>(cents/100).toFixed(2).replace('.',',');

export function SalespersonForm({companyId,branchId,seller}:{companyId:string;branchId:string;seller?:Seller}){
  const [state,action,pending]=useActionState<SalespersonState,FormData>(saveSalesperson,{});
  const router=useRouter();
  useEffect(()=>{if(state.success)router.refresh();},[state.success,router]);
  return <form action={action} className="grid gap-3 rounded-xl border border-[#dce5f1] bg-white p-4 md:grid-cols-2 xl:grid-cols-4">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
    <input type="hidden" name="seller_id" value={seller?.id??''}/>
    <label className="text-xs font-semibold">Código<input className={input} name="code" required maxLength={30} defaultValue={seller?.code??''}/></label>
    <label className="text-xs font-semibold">Nome<input className={input} name="name" required maxLength={160} defaultValue={seller?.name??''}/></label>
    <label className="text-xs font-semibold">Contato<input className={input} name="contact" maxLength={160} defaultValue={seller?.contact??''}/></label>
    <label className="text-xs font-semibold">Situação<select className={input} name="active" defaultValue={seller?.active===false?'false':'true'}><option value="true">Ativo</option><option value="false">Inativo</option></select></label>
    <label className="text-xs font-semibold">Meta mensal (R$)<input className={input} name="monthly_goal" inputMode="decimal" required defaultValue={money(seller?.monthly_goal_cents??0)}/></label>
    <label className="text-xs font-semibold">Comissão (%)<input className={input} name="commission_percent" inputMode="decimal" required defaultValue={String(seller?.commission_percent??0).replace('.',',')}/></label>
    <label className="text-xs font-semibold">Fixo por venda (R$)<input className={input} name="commission_fixed" inputMode="decimal" required defaultValue={money(seller?.commission_fixed_cents??0)}/></label>
    <div className="flex items-end"><button disabled={pending} className="h-10 w-full rounded-lg bg-[#075bc5] px-4 text-sm font-bold text-white disabled:opacity-50">{pending?'Salvando...':seller?'Salvar vendedor':'Cadastrar vendedor'}</button></div>
    {state.error&&<p role="alert" className="text-sm text-[#b42318] md:col-span-2 xl:col-span-4">{state.error}</p>}
    {state.success&&<p role="status" className="text-sm text-[#047a45] md:col-span-2 xl:col-span-4">Vendedor salvo.</p>}
  </form>;
}
