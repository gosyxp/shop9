'use client';
import { useActionState, useEffect, useState } from 'react';
import { customerAction, type CustomerState } from '@/app/customer-actions';

type Customer={id:string;name:string;email:string|null;phone:string|null;classification:string;
  credit_limit_cents:number;preferences:{notes?:string}|null;active:boolean};
const input='mt-1 block w-full rounded-lg border border-[#dce5ef] bg-white px-3 py-2 text-sm text-[#111827]';
export function CustomerForm({companyId,branchId,customer}:{companyId:string;branchId:string;customer?:Customer}){
  const [state,action,pending]=useActionState<CustomerState,FormData>(customerAction,{});
  const [key,setKey]=useState('');
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  useEffect(()=>{if(state.message)queueMicrotask(()=>setKey(crypto.randomUUID()));},[state.message]);
  return <form action={action} className="grid gap-3 text-xs sm:grid-cols-2">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
    <input type="hidden" name="intent" value={customer?'update':'create'}/><input type="hidden" name="customer_id" value={customer?.id??''}/>
    <input type="hidden" name="request_key" value={key}/>
    <label>Nome<input name="name" required minLength={2} maxLength={160} defaultValue={customer?.name} className={input}/></label>
    <label>Limite de crédito (R$)<input name="credit_limit" required inputMode="decimal" defaultValue={customer?(Number(customer.credit_limit_cents)/100).toFixed(2).replace('.',','):'0,00'} className={input}/></label>
    {customer&&<><label>E-mail<input name="email" type="email" maxLength={254} defaultValue={customer.email??''} className={input}/></label>
      <label>Telefone<input name="phone" maxLength={40} defaultValue={customer.phone??''} className={input}/></label>
      <label>Classificação<select name="classification" defaultValue={customer.classification} className={input}><option value="regular">Regular</option><option value="preferred">Preferencial</option><option value="wholesale">Atacado</option></select></label>
      <label className="sm:col-span-2">Preferências comerciais<textarea name="preference" maxLength={500} defaultValue={customer.preferences?.notes??''} className={input}/></label>
      <label className="flex items-center gap-2"><input name="active" type="checkbox" defaultChecked={customer.active}/> Cliente ativo</label></>}
    <div className="sm:col-span-2"><button disabled={pending||!key} className="rounded-lg bg-[#0065D1] px-4 py-2.5 font-semibold text-white disabled:opacity-50">{pending?'Salvando...':customer?'Salvar alterações':'Cadastrar cliente'}</button></div>
    {state.error&&<p role="alert" className="text-[#b42318] sm:col-span-2">{state.error}</p>}
    {state.message&&<p role="status" className="text-[#047857] sm:col-span-2">{state.message}</p>}
  </form>;
}
