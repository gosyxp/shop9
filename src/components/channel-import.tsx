'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {parseChannelOrder,type ChannelOrder,type CatalogSku} from '@/lib/channel-order';
import {lineAmountCents,formatMoney} from '@/lib/money';
import {importChannelOrder} from '@/app/delivery-actions';

export function ChannelImport({company,branch,customers,sku,due}:{company:string;branch:string;customers:{id:string;name:string}[];sku?:CatalogSku;due:string}){
  const [raw,set]=useState(''),[order,show]=useState<ChannelOrder>(),[error,fail]=useState(''),[busy,pending]=useState(false);
  const router=useRouter();
  function edit(text:string){
    set(text);show(undefined);fail('');
    if(text)try{show(parseChannelOrder(text))}catch(e){fail((e as Error).message)}
  }
  const sample=()=>{if(sku)edit(JSON.stringify({channel:'loja-demo',reference:'WEB-'+crypto.randomUUID().slice(0,8).toUpperCase(),
    due,shipping:890,delivery:'Entrega de teste na Rua das Flores, 10',items:[{sku:sku.sku,price:sku.price,quantity:1}]},null,2))};
  const total=order?.items.reduce((sum,i)=>sum+(lineAmountCents(i.quantity,i.price)??0),order.shipping)??0;
  return <section className="hub-panel">
    <h2>Importar pedido da loja virtual</h2>
    <p>Treinamento com arquivo JSON. O pedido entra como pendente. Confirme os preços e o cliente na filial antes de converter em venda.</p>
    <div className="hub-row">
      <button type="button" disabled={!sku||busy} className="secondary" onClick={sample}>Usar pedido de exemplo</button>
      <label>Arquivo de pedido<input type="file" accept=".json,application/json" disabled={busy} onChange={async e=>{
        const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(!f)return;
        edit('');if(f.size>120000){fail('O arquivo excede o limite de 120 KB.');return}
        try{edit(await f.text())}catch{fail('Não foi possível ler o arquivo.')}
      }}/></label>
    </div>
    {!sku&&<p>Cadastre um produto com SKU e preço para liberar o exemplo.</p>}
    <details open={!order&&!!raw}><summary className="cursor-pointer font-semibold">Colar ou editar o JSON</summary>
      <p>Valores em centavos. Use uma referência única por canal, data no formato AAAA-MM-DD e até 100 SKUs diferentes.</p>
      <textarea className="mt-2 w-full rounded-xl border p-3 font-mono text-sm" rows={9} maxLength={120000} aria-label="Pedido JSON" spellCheck={false}
        disabled={busy} value={raw} onChange={e=>edit(e.target.value)}/></details>
    {order&&<form className="space-y-4" onSubmit={async e=>{
      e.preventDefault();const customer=String(new FormData(e.currentTarget).get('customer'));
      pending(true);fail('');
      try{
        const result=await importChannelOrder(company,branch,customer,order);
        if(result.id)router.push(`/app/${company}/${branch}/orders/${result.id}`);
        else fail(result.error??'Não foi possível abrir o pedido.');
      }catch{fail('Atualize o histórico antes de reenviar o mesmo pedido.')}finally{pending(false)}
    }}>
      <div className="hub-note"><b>{order.channel} · {order.reference}</b>
        <p>Entrega em {order.due.split('-').reverse().join('/')} · {order.delivery}</p>
        {order.items.map(i=><p key={i.sku}>{i.sku} · {i.quantity} × {formatMoney(i.price)}</p>)}
        <b>Frete {formatMoney(order.shipping)} · Total {formatMoney(total)}</b></div>
      <div className="hub-row"><label>Cliente vinculado<select name="customer" defaultValue="" required>
        <option value="">Selecione o cliente</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <button disabled={busy||!customers.length}>Importar e abrir pedido</button>
        <button type="button" className="secondary" onClick={()=>{
          const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([raw],{type:'application/json'}));
          a.download='pedido-'+order.reference+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        }}>Baixar JSON</button>
      </div>
    </form>}
    {error&&<strong className="negative" role="alert">{error}</strong>}
  </section>;
}
