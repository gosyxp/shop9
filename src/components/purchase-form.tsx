'use client';

import { useActionState, useEffect, useState } from 'react';
import { purchaseAction, type PurchaseState } from '@/app/purchase-actions';

type Product={id:string;name:string;unit:string};
type Supplier={id:string;name:string};
type Intent='supplier'|'request'|'quote'|'approve'|'order'|'cancel'|'receive';
const input='mt-1 block w-full rounded-xl border border-[#dce5ef] bg-white px-3 py-2 text-sm text-[#111827]';
export function PurchaseForm({companyId,branchId,intent,products=[],suppliers=[],requestId,quotes=[],defaultProduct,defaultQuantity,origin='manual',remaining}:{
  companyId:string;branchId:string;intent:Intent;products?:Product[];suppliers?:Supplier[];
  requestId?:string;quotes?:{id:string;supplierName:string;cost:string}[];
  defaultProduct?:string;defaultQuantity?:number;origin?:'manual'|'replenishment';remaining?:number;
}){
  const [state,action,pending]=useActionState<PurchaseState,FormData>(purchaseAction,{});
  const [key,setKey]=useState('');
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  useEffect(()=>{if(state.message)queueMicrotask(()=>setKey(crypto.randomUUID()));},[state]);
  return <form action={action} className="grid gap-3 text-xs sm:grid-cols-2">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
    <input type="hidden" name="intent" value={intent}/><input type="hidden" name="request_id" value={requestId??''}/>
    <input type="hidden" name="request_key" value={key}/><input type="hidden" name="origin" value={origin}/>
    {intent==='supplier'&&<label className="sm:col-span-2">Nome do fornecedor<input name="name" required minLength={2} maxLength={160} className={input}/></label>}
    {intent==='request'&&<><label>Produto<select name="product_id" required defaultValue={defaultProduct??''} className={input}><option value="">Selecione</option>{products.map(p=><option key={p.id} value={p.id}>{p.name} · {p.unit}</option>)}</select></label><label>Quantidade solicitada<input name="quantity" required type="number" min="0.0001" step="0.0001" defaultValue={defaultQuantity} className={input}/></label></>}
    {intent==='quote'&&<><label>Fornecedor<select name="supplier_id" required className={input}><option value="">Selecione</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Custo unitário cotado (R$)<input name="cost" required inputMode="decimal" placeholder="0,00" className={input}/></label></>}
    {intent==='approve'&&<label className="sm:col-span-2">Cotação escolhida<select name="quote_id" required className={input}><option value="">Selecione</option>{quotes.map(q=><option key={q.id} value={q.id}>{q.supplierName} · {q.cost}</option>)}</select></label>}
    {intent==='receive'&&<label className="sm:col-span-2">Quantidade recebida (restante: {remaining})<input name="quantity" required type="number" min="0.0001" max={remaining} step="0.0001" className={input}/></label>}
    <div className="sm:col-span-2"><button disabled={pending||!key||(intent==='request'&&!products.length)||(intent==='quote'&&!suppliers.length)||(intent==='approve'&&!quotes.length)} className="rounded-xl bg-[#0065D1] px-4 py-2.5 font-semibold text-white disabled:opacity-50">{pending?'Registrando...':{supplier:'Cadastrar fornecedor',request:'Solicitar compra',quote:'Registrar cotação',approve:'Aprovar cotação',order:'Emitir pedido',cancel:'Cancelar',receive:'Confirmar recebimento'}[intent]}</button></div>
    {state.error&&<p role="alert" className="text-[#b42318] sm:col-span-2">{state.error}</p>}
    {state.message&&<p role="status" className="text-[#047857] sm:col-span-2">{state.message}</p>}
  </form>;
}
