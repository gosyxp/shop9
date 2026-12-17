'use client';
import { useActionState, useEffect, useState } from 'react';
import { cancelSuspendedSale, returnSale, type PosState } from '@/app/pos-actions';
import { formatMoney } from '@/lib/money';

type Line={id:string;product_name:string;unit:string;quantity:number;returned:number;total_cents:number};
type Session={id:string;register_name:string};
export function ReturnPanel({companyId,branchId,saleId,status,lines,sessions,refunded,total}:{
  companyId:string;branchId:string;saleId:string;status:string;lines:Line[];sessions:Session[];refunded:number;total:number;local?:boolean;
}){
  const [state,action,pending]=useActionState<PosState,FormData>(returnSale,{});
  const [cancelState,cancelAction,cancelPending]=useActionState<PosState,FormData>(cancelSuspendedSale,{});
  const [key,setKey]=useState('');
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  useEffect(()=>{if(state.message)queueMicrotask(()=>setKey(crypto.randomUUID()));},[state]);
  if(status==='cancelled')return null;
  const input='mt-1 block w-full rounded-lg border border-[#dce5ef] bg-transparent px-3 py-2 text-sm';
  if(status==='suspended')return <section className="tr-card mt-6 rounded-2xl border border-[#e3e9f1] bg-white p-5 print:hidden"><h2 className="font-semibold">Cancelar venda suspensa</h2><form action={cancelAction} className="mt-3 flex flex-wrap items-end gap-3"><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="sale_id" value={saleId}/><label className="min-w-[250px] flex-1 text-xs">Justificativa<input name="reason" required minLength={5} maxLength={200} className={input}/></label><button disabled={cancelPending} className="rounded-lg bg-[#b42318] px-4 py-2.5 text-xs font-semibold text-white">Cancelar</button></form>{cancelState.error&&<p role="alert" className="mt-2 text-xs text-[#b42318]">{cancelState.error}</p>}{cancelState.message&&<p role="status" className="mt-2 text-xs text-[#047857]">{cancelState.message}</p>}</section>;
  return <section className="tr-card mt-6 rounded-2xl border border-[#e3e9f1] bg-white p-5 print:hidden"><h2 className="font-semibold">Registrar devolução</h2><p className="mt-1 text-xs text-[#71809a]">Restante máximo da venda: {formatMoney(total-refunded)}. Apenas reembolso em dinheiro está disponível. Pix e cartão aguardam confirmação integrada.</p><form action={action} className="mt-4 grid gap-3 sm:grid-cols-2"><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="sale_id" value={saleId}/><input type="hidden" name="request_key" value={key}/>{lines.filter(line=>line.returned<line.quantity).map(line=><label key={line.id} className="text-xs">{line.product_name} · até {Number(line.quantity)-Number(line.returned)} {line.unit}<input name={`quantity:${line.id}`} inputMode="decimal" placeholder="0" className={input}/></label>)}<input type="hidden" name="refund_method" value="cash"/><label className="text-xs">Caixa aberto<select name="session_id" required className={input}><option value="">Selecione</option>{sessions.map(s=><option key={s.id} value={s.id}>{s.register_name}</option>)}</select></label><label className="text-xs">Valor a devolver (R$)<input name="refund" required inputMode="decimal" placeholder="0,00" className={input}/></label><label className="text-xs sm:col-span-2">Justificativa<input name="reason" required minLength={5} maxLength={200} className={input}/></label><div className="sm:col-span-2"><button disabled={pending||!key} className="rounded-lg bg-[#0065D1] px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-50">{pending?'Registrando...':'Confirmar devolução'}</button></div>{state.error&&<p role="alert" className="text-xs text-[#b42318] sm:col-span-2">{state.error}</p>}{state.message&&<p role="status" className="text-xs text-[#047857] sm:col-span-2">{state.message}</p>}</form></section>;
}
