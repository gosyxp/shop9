'use client';
import { useActionState, useEffect, useState } from 'react';
import { financeAction, type FinanceState } from '@/app/finance-actions';

type Account={id:string;name:string;kind:string};
function Fields({companyId,branchId,intent,entryId,accounts,remaining}: {
  companyId:string;branchId:string;intent:'account'|'entry'|'settle'|'reverse'|'transfer';
  entryId?:string;accounts:Account[];remaining?:number;
}){
  const [state,action,pending]=useActionState<FinanceState,FormData>(financeAction,{});
  const [key,setKey]=useState('');
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  useEffect(()=>{if(state.message)queueMicrotask(()=>setKey(crypto.randomUUID()));},[state]);
  const input='mt-1 block w-full rounded-lg border border-[#dce5ef] bg-transparent px-3 py-2 text-sm';
  return <form action={action} className="grid gap-3 text-xs sm:grid-cols-2">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
    <input type="hidden" name="intent" value={intent}/><input type="hidden" name="entry_id" value={entryId??''}/>
    <input type="hidden" name="request_key" value={key}/>
    {intent==='account'&&<><label>Nome da conta<input name="name" required minLength={2} maxLength={80} className={input}/></label><label>Tipo<select name="kind" className={input}><option value="bank">Banco</option><option value="cash">Dinheiro</option><option value="other">Outros</option></select></label></>}
    {intent==='entry'&&<><label>Tipo<select name="kind" className={input}><option value="income">A receber</option><option value="expense">A pagar</option></select></label><label>Descrição<input name="description" required minLength={3} maxLength={200} className={input}/></label><label>Valor total (R$)<input name="amount" required inputMode="decimal" placeholder="0,00" className={input}/></label><label>Vencimento inicial<input name="due_at" type="date" className={input}/></label><label>Parcelas<input name="installments" type="number" min="1" max="48" defaultValue="1" className={input}/></label><label>Cliente ou fornecedor<input name="counterparty" maxLength={160} className={input}/></label><label>Categoria<input name="category" maxLength={80} className={input}/></label><label>Responsável pelo lançamento<input name="responsible_name" maxLength={120} placeholder="Pessoa que autorizou a despesa" className={input}/></label></>}
    {(intent==='settle'||intent==='transfer')&&<><label>{intent==='transfer'?'Conta de origem':'Conta financeira'}<select name="account_id" required className={input}><option value="">Selecione</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>{intent==='transfer'&&<label>Conta de destino<select name="to_account_id" required className={input}><option value="">Selecione</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}<label>{intent==='settle'?'Valor a liquidar (R$)':'Valor a transferir (R$)'}<input name="amount" required inputMode="decimal" placeholder={remaining?`${(remaining/100).toFixed(2).replace('.',',')}`:'0,00'} className={input}/></label></>}
    {intent==='settle'&&<><label>Desconto (R$)<input name="discount" inputMode="decimal" defaultValue="0,00" className={input}/></label><label>Juros (R$)<input name="interest" inputMode="decimal" defaultValue="0,00" className={input}/></label></>}
    {(intent==='reverse'||intent==='transfer')&&<label className="sm:col-span-2">Justificativa<input name="reason" required minLength={intent==='reverse'?5:3} maxLength={200} className={input}/></label>}
    <div className="sm:col-span-2"><button disabled={pending||!key} className="rounded-lg bg-[#0065D1] px-4 py-2.5 font-semibold text-white disabled:opacity-50">{pending?'Registrando...':{account:'Criar conta',entry:'Criar lançamento',settle:'Registrar pagamento',reverse:'Estornar lançamento',transfer:'Transferir'}[intent]}</button></div>
    {state.error&&<p role="alert" className="text-[#b42318] sm:col-span-2">{state.error}</p>}{state.message&&<p role="status" className="text-[#047857] sm:col-span-2">{state.message}</p>}
  </form>;
}
export {Fields as FinanceForm};
