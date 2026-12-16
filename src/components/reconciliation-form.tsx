'use client';
import { useActionState, useEffect, useState } from 'react';
import { reconciliationAction, type ReconciliationState } from '@/app/reconciliation-actions';

export function ReconciliationForm({companyId,branchId,transactionId,amountCents}:{
  companyId:string;branchId:string;transactionId:string;amountCents:number;
}){
  const [state,action,pending]=useActionState<ReconciliationState,FormData>(reconciliationAction,{});
  const [key,setKey]=useState('');
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  useEffect(()=>{if(state.message)queueMicrotask(()=>setKey(crypto.randomUUID()));},[state.message]);
  return <form action={action} className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
    <input type="hidden" name="transaction_id" value={transactionId}/>
    <input type="hidden" name="amount_cents" value={amountCents}/><input type="hidden" name="request_key" value={key}/>
    <label>Referência no extrato<input name="bank_reference" required minLength={4} maxLength={120} className="mt-1 block w-full rounded-lg border border-[#dce5ef] px-3 py-2 text-sm"/></label>
    <label>Data do extrato<input name="statement_date" type="date" required className="mt-1 block w-full rounded-lg border border-[#dce5ef] px-3 py-2 text-sm"/></label>
    <div className="sm:col-span-2"><button disabled={pending||!key} className="rounded-lg bg-[#0065D1] px-4 py-2.5 font-semibold text-white disabled:opacity-50">{pending?'Conciliando...':'Confirmar conciliação'}</button></div>
    {state.error&&<p role="alert" className="text-[#b42318] sm:col-span-2">{state.error}</p>}
    {state.message&&<p role="status" className="text-[#047857] sm:col-span-2">{state.message}</p>}
  </form>;
}
