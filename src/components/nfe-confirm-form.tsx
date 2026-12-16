'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { confirmNfeImport, type NfeState } from '@/app/nfe-actions';
import { formatMoney } from '@/lib/money';

type Line={id:string;number:number;name:string;supplier_code:string;barcode:string|null;ncm:string|null;quantity:number;unit:string;unit_cost_cents:number;total_cents:number;icms_cents:number;ipi_cents:number;pis_cents:number;cofins_cents:number;suggested_product_id:string|null};
type Product={id:string;name:string;sku:string|null};
export function NfeConfirmForm({companyId,branchId,importId,lines,products,receiptBlockedReason}:{companyId:string;branchId:string;importId:string;lines:Line[];products:Product[];receiptBlockedReason?:string}){
  const [state,action,pending]=useActionState(confirmNfeImport,{} as NfeState);
  const router=useRouter();
  useEffect(()=>{if(state.success)router.refresh();},[state.success,router]);
  return <form action={action} className="space-y-4">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="import_id" value={importId}/>
    <div className="overflow-x-auto rounded-2xl border border-[#dce5f1] bg-white shadow-sm"><table className="w-full min-w-[1050px] text-left text-sm"><thead className="bg-[#eaf2ff]"><tr>{['#','Produto no XML','Quantidade','Custo unitário','Total','Tributos informados','Vincular cadastro','Preço venda novo'].map(label=><th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{lines.map(line=><tr key={line.id} className="border-t"><td className="p-3">{line.number}</td><td className="p-3"><strong>{line.name}</strong><small className="block text-[#61728a]">Código: {line.supplier_code} · GTIN: {line.barcode||'não informado'} · NCM: {line.ncm||'não informado'}</small></td><td className="p-3">{line.quantity} {line.unit}</td><td className="p-3">{formatMoney(line.unit_cost_cents)}</td><td className="p-3 font-bold">{formatMoney(line.total_cents)}</td><td className="p-3 text-xs">ICMS {formatMoney(line.icms_cents)}<br/>IPI {formatMoney(line.ipi_cents)}<br/>PIS {formatMoney(line.pis_cents)}<br/>COFINS {formatMoney(line.cofins_cents)}</td><td className="p-3"><select name={`product:${line.id}`} defaultValue={line.suggested_product_id??'new'} className="w-full rounded-lg border border-[#cbd6e5] p-2"><option value="new">Criar produto novo</option>{products.map(product=><option key={product.id} value={product.id}>{product.sku} · {product.name}</option>)}</select>{line.suggested_product_id&&<small className="block text-[#047a45]">Correspondência sugerida. Confira antes de confirmar.</small>}</td><td className="p-3"><input name={`price:${line.id}`} aria-label={`Preço de venda de ${line.name}`} defaultValue={(Math.ceil(line.unit_cost_cents*1.3)/100).toFixed(2).replace('.',',')} className="w-28 rounded-lg border border-[#cbd6e5] p-2"/></td></tr>)}</tbody></table></div>
    <label className="flex items-start gap-3 rounded-xl border border-[#f4c974] bg-[#fff8e8] p-4 text-sm"><input required type="checkbox" name="authorize_payable" value="yes" className="mt-1"/><span>Autorizo receber os itens no estoque e gerar a conta a pagar correspondente. Conferi fornecedor, produtos, quantidades e valores. Esta importação não confirma a validade fiscal da NF-e.</span></label>
    {state.error&&<p role="alert" className="text-sm font-semibold text-[#b42318]">{state.error}</p>}
    <button disabled={pending||!!receiptBlockedReason} className="rounded-xl bg-[#008f4a] px-6 py-3 text-sm font-bold text-white disabled:opacity-50">{pending?'Processando…':'Confirmar recebimento e conta a pagar'}</button>
  </form>;
}
