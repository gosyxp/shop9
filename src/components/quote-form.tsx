'use client';

import { useActionState, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createQuote, reviseQuote, type QuoteState } from '@/app/commercial-actions';
import { formatMoney, lineAmountCents, parseMoney } from '@/lib/money';

type Customer={id:string;name:string};
type Seller={id:string;code:string;name:string;active:boolean};
type Product={id:string;name:string;sku:string|null;sale_price_cents:number};
type Line={product_id:string;quantity:string;discount:string};
type ExistingQuote={id:string;updated_at:string;customer_id:string;seller_id:string|null;valid_until:string;discount_cents:number;surcharge_cents:number;shipping_cents:number;notes:string;lines:{product_id:string;quantity:number;discount_cents:number}[]};
const input='h-11 w-full rounded-xl border border-[#cdd8e7] bg-white px-3 text-sm text-[#14213d]';

export function QuoteForm({companyId,branchId,customers,sellers,products,validUntil,existing}:{companyId:string;branchId:string;customers:Customer[];sellers:Seller[];products:Product[];validUntil:string;existing?:ExistingQuote}){
  const [state,action,pending]=useActionState<QuoteState,FormData>(existing?reviseQuote:createQuote,{});
  const [key,setKey]=useState('');
  const [entries,setEntries]=useState<Line[]>(existing?.lines.map(line=>({product_id:line.product_id,quantity:String(line.quantity),discount:(line.discount_cents/100).toFixed(2).replace('.',',')}))??[{product_id:'',quantity:'1',discount:'0,00'}]);
  const [discount,setDiscount]=useState(existing?(existing.discount_cents/100).toFixed(2).replace('.',','):'0,00'),[surcharge,setSurcharge]=useState(existing?(existing.surcharge_cents/100).toFixed(2).replace('.',','):'0,00'),[shipping,setShipping]=useState(existing?(existing.shipping_cents/100).toFixed(2).replace('.',','):'0,00');
  const router=useRouter();
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  useEffect(()=>{if(state.id)router.push(`/app/${companyId}/${branchId}/quotes/${state.id}`);},[state.id,router,companyId,branchId]);
  const selected=useMemo(()=>entries.map(entry=>({product:products.find(product=>product.id===entry.product_id),quantity:Number(entry.quantity.replace(',','.')),discount:parseMoney(entry.discount)})),[entries,products]);
  const total=selected.reduce((sum,row)=>sum+(row.product&&Number.isFinite(row.quantity)&&row.discount!==null?(lineAmountCents(row.quantity,row.product.sale_price_cents)??0)-row.discount:0),0)
    -(parseMoney(discount)??0)+(parseMoney(surcharge)??0)+(parseMoney(shipping)??0);
  const valid=key&&entries.length>0&&entries.every((entry,index)=>selected[index].product&&selected[index].quantity>0&&lineAmountCents(selected[index].quantity,selected[index].product.sale_price_cents)!==null&&selected[index].discount!==null)
    &&new Set(entries.map(entry=>entry.product_id)).size===entries.length&&Number.isSafeInteger(total)&&total>0;
  const update=(index:number,patch:Partial<Line>)=>setEntries(current=>current.map((entry,position)=>position===index?{...entry,...patch}:entry));
  return <form action={action} className="space-y-5 rounded-2xl border border-[#dce5f1] bg-white p-5 shadow-sm">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="request_key" value={key}/>
    {existing&&<><input type="hidden" name="document_id" value={existing.id}/><input type="hidden" name="expected_updated_at" value={existing.updated_at}/></>}
    <input type="hidden" name="items" value={JSON.stringify(entries.map(entry=>({product_id:entry.product_id,quantity:Number(entry.quantity.replace(',','.')),discount_cents:parseMoney(entry.discount)??-1})))}/>
    <div className="grid gap-4 md:grid-cols-2"><label className="text-sm font-semibold">Cliente<select name="customer_id" required defaultValue={existing?.customer_id??''} className={`mt-2 ${input}`}><option value="">Selecione</option>{customers.map(customer=><option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label><label className="text-sm font-semibold">Validade<input type="date" name="valid_until" required defaultValue={existing?.valid_until??validUntil} className={`mt-2 ${input}`}/></label></div>
    <label className="block text-sm font-semibold">Vendedor<select name="seller_id" defaultValue={existing?.seller_id??''} className={`mt-2 ${input}`}><option value="">Sem vendedor atribuído</option>{sellers.filter(seller=>seller.active||seller.id===existing?.seller_id).map(seller=><option key={seller.id} value={seller.id}>{seller.code} · {seller.name}</option>)}</select></label>
    <div><div className="mb-3 flex items-center justify-between"><h2 className="font-bold">Produtos</h2><button type="button" onClick={()=>setEntries(current=>[...current,{product_id:'',quantity:'1',discount:'0,00'}])} className="rounded-lg bg-[#eaf2ff] px-3 py-2 text-xs font-bold text-[#0055af]">Adicionar item</button></div><div className="space-y-3">{entries.map((entry,index)=><div key={index} className="grid gap-2 rounded-xl border border-[#e1e9f3] p-3 md:grid-cols-[minmax(0,1fr)_105px_120px_100px_72px] md:items-end"><label className="text-xs font-semibold">Produto<select value={entry.product_id} onChange={event=>update(index,{product_id:event.target.value})} required className={`mt-1 ${input}`}><option value="">Selecione</option>{products.map(product=><option key={product.id} value={product.id}>{product.sku??'—'} · {product.name} · {formatMoney(product.sale_price_cents)}</option>)}</select></label><label className="text-xs font-semibold">Quantidade<input value={entry.quantity} onChange={event=>update(index,{quantity:event.target.value})} inputMode="decimal" required className={`mt-1 ${input}`}/></label><label className="text-xs font-semibold">Desc. R$<input value={entry.discount} onChange={event=>update(index,{discount:event.target.value})} inputMode="decimal" required className={`mt-1 ${input}`}/></label><span className="pb-3 text-sm font-bold">{formatMoney(selected[index].product&&selected[index].discount!==null?(lineAmountCents(selected[index].quantity,selected[index].product.sale_price_cents)??0)-selected[index].discount:0)}</span><button type="button" disabled={entries.length===1} onClick={()=>setEntries(current=>current.filter((_,position)=>position!==index))} className="h-10 rounded-lg border border-[#f5c7c7] text-xs font-bold text-[#b42318] disabled:opacity-40">Remover</button></div>)}</div></div>
    <div className="grid gap-3 md:grid-cols-3">{[['Desconto geral','discount',discount,setDiscount],['Acréscimo','surcharge',surcharge,setSurcharge],['Frete','shipping',shipping,setShipping]].map(([label,name,value,setter])=><label key={name as string} className="text-xs font-semibold">{label as string}<input name={name as string} value={value as string} onChange={event=>(setter as (value:string)=>void)(event.target.value)} inputMode="decimal" className={`mt-1 ${input}`}/></label>)}</div>
    <label className="block text-sm font-semibold">Observações<textarea name="notes" maxLength={2000} rows={3} defaultValue={existing?.notes??''} className="mt-2 w-full rounded-xl border border-[#cdd8e7] p-3 text-sm"/></label>
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e1e9f3] pt-4"><strong className="text-xl text-[#103371]">Total estimado: {formatMoney(total)}</strong><button disabled={!valid||pending} className="rounded-xl bg-[#075bc5] px-6 py-3 font-bold text-white disabled:opacity-50">{pending?'Salvando...':existing?'Salvar alterações':'Criar orçamento'}</button></div>
    {state.error&&<p role="alert" className="rounded-lg bg-[#fff0f0] p-3 text-sm text-[#b42318]">{state.error}</p>}
  </form>;
}
