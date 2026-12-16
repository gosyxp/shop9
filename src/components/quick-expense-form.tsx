'use client';
import { useActionState, useEffect, useRef, useState } from 'react';
import { recordQuickExpense, type QuickExpenseState } from '@/app/quick-expense-action';

type Account={id:string;name:string;kind:string;active:boolean};
export function QuickExpenseForm({companyId,branchId,today,accounts}:{companyId:string;branchId:string;today:string;accounts:Account[]}){
  const [state,action,pending]=useActionState<QuickExpenseState,FormData>(recordQuickExpense,{});
  const [keys,setKeys]=useState({request:'',settlement:''});
  const form=useRef<HTMLFormElement>(null);
  useEffect(()=>{queueMicrotask(()=>setKeys({request:crypto.randomUUID(),settlement:crypto.randomUUID()}));},[]);
  useEffect(()=>{if(state.message){form.current?.reset();queueMicrotask(()=>setKeys({request:crypto.randomUUID(),settlement:crypto.randomUUID()}));window.dispatchEvent(new Event('tr-control-expense-saved'));}},[state]);
  const field='mt-1 block w-full rounded-lg border border-[#cbd9ea] bg-white px-3 py-2.5 text-sm text-[#17243b]';
  return <form ref={form} action={action} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
    <input type="hidden" name="request_key" value={keys.request}/><input type="hidden" name="settlement_key" value={keys.settlement}/>
    <label className="text-xs font-semibold">Descrição<input name="description" required minLength={3} maxLength={200} placeholder="Ex.: Gasolina" className={field}/></label>
    <label className="text-xs font-semibold">Categoria<input name="category" required minLength={2} maxLength={80} placeholder="Ex.: Combustível" className={field}/></label>
    <label className="text-xs font-semibold">Valor (R$)<input name="amount" required inputMode="decimal" placeholder="150,00" className={field}/></label>
    <label className="text-xs font-semibold">Data da despesa<input name="day" type="date" required defaultValue={today} className={field}/></label>
    <label className="text-xs font-semibold">Pagamento<select name="payment" defaultValue="cash" className={field}><option value="cash">Dinheiro, pago agora</option><option value="open">Pagar depois</option>{accounts.filter(account=>account.active).map(account=><option key={account.id} value={account.id}>{account.name} · {account.kind==='bank'?'Banco':account.kind==='cash'?'Dinheiro':'Outra conta'}</option>)}</select></label>
    <label className="text-xs font-semibold">Responsável<input name="responsible" maxLength={120} placeholder="Opcional" className={field}/></label>
    <label className="text-xs font-semibold sm:col-span-2 xl:col-span-3">Observação<input name="note" maxLength={500} placeholder="Opcional" className={field}/></label>
    <div className="flex flex-wrap items-center gap-3 sm:col-span-2 xl:col-span-3"><button disabled={pending||!keys.request} className="rounded-xl bg-[#0065D1] px-6 py-3 text-sm font-bold text-white disabled:opacity-50">{pending?'Registrando...':'Registrar despesa'}</button><span className="text-xs text-[#60718b]">O pagamento imediato movimenta a conta escolhida na mesma operação.</span></div>
    {state.error&&<p role="alert" className="text-sm text-[#b42318] sm:col-span-2 xl:col-span-3">{state.error}</p>}
    {state.message&&<p role="status" className="text-sm font-semibold text-[#047857] sm:col-span-2 xl:col-span-3">{state.message}</p>}
  </form>;
}
