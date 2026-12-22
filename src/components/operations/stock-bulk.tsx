'use client';

import Link from 'next/link';
import {useState} from 'react';
import {FileSpreadsheet} from 'lucide-react';
import {exportStockPage} from '@/app/stock-desk-actions';
import {type StockItem,type StockFilter,shelf} from '@/lib/stock-desk';
import {countLabel,adjustedPrice,amount,basePath,decimalBR,grossMargin,momentBR} from '@/lib/desk';
import {lineAmountCents,formatMoney as money,parseMoney} from '@/lib/money';
import type {StockTools} from './stock-desk';
import {askForm,value} from './shared';

type Props=StockTools&{filter:StockFilter};
type Edited={row:StockItem;price:string;cost?:number};
export function StockExport({scope,data,filter,op}:Props){
  const [busy,set]=useState(false),[block,select]=useState(0);
  const pieces=Math.ceil(data.count/5000);
  async function save(){
    set(true);
    try{
      const {downloadSheet}=await import('@/lib/workbook');
      const list:StockItem[]=[];
      const max=Math.min(5000,data.count-block*5000);
      for(let i=0;i<Math.ceil(max/500);i++){
        const batch=await exportStockPage({...scope,...filter,page:block*10+i+1});
        if(!batch||batch.count!==data.count)throw Error();
        list.push(...batch.items);
      }
      if(list.length!==max||new Set(list.map(p=>p.id)).size!==max)throw Error();
      downloadSheet('Estoque '+data.today+(pieces>1?' parte '+(block+1):''),[
        ['Nome','SKU','Código de barras','Unidade','Preço de venda','Custo de aquisição','Físico','Disponível','Expirado',
          'Endereço','Classe','Venda líquida 30 dias','Receita','Custo dos vendidos','Cobertura em dias','Comprar','Fornecedor','Menor preço'],
        ...list.map(p=>[p.name,p.sku,p.barcode,p.unit,p.price/100,p.purchase==null?null:p.purchase/100,p.on_hand,p.available,p.expired,
          shelf(p),p.abc,p.sold,p.revenue/100,p.cost==null?null:p.cost/100,p.days_left,p.suggested,p.offers[0]?.name,
          p.offers[0]?p.offers[0].price/100:null])]);
    }catch{op.fail('Falha ao exportar. Confira se a lista mudou, atualize e repita.')}
    finally{set(false)}
  }
  return <div className="hub-row">
    {pieces>1&&<label>Parte<select value={block} onChange={e=>select(Number(e.target.value))}>
      {Array.from({length:pieces},(_,i)=><option key={i} value={i}>{i*5000+1} a {Math.min(data.count,(i+1)*5000)}</option>)}</select></label>}
    <button type="button" className="secondary ops-inline" disabled={busy||!data.count} onClick={save}>
      <FileSpreadsheet size={18}/>{busy?'Preparando…':'Exportar Excel'}</button>
  </div>;
}

export function StockPricing(props:Props){
  const {data,scope,op}=props,base=basePath(scope);
  const [mode,change]=useState<'margin'|'relative'|'fixed'>('margin');
  const [checked,choose]=useState<string[]>([]);
  const [edited,set]=useState<Record<string,Edited>>({});
  const [copies,number]=useState(1);
  const {items}=data;
  const selected=items.filter(p=>checked.includes(p.id));
  const altered=Object.values(edited).filter(e=>checked.includes(e.row.id)&&parseMoney(e.price)!==e.row.price);
  const preview=askForm(f=>{
    const input=value(f,'amount'),next={...edited};
    for(const row of selected){
      const cents=adjustedPrice(row.price,row.purchase,mode,input);
      if(cents===null)return op.fail('Confira a taxa e o custo de '+row.name+'. Para precificar por margem, use custo positivo e margem de 0 a 99,99%.');
      next[row.id]={row,price:decimalBR(cents),cost:mode==='margin'?row.purchase!:undefined};
    }
    set(next);
  });
  function apply(){
    const rows=altered.map(({row,price,cost})=>({id:row.id,old:row.price,price:parseMoney(price),cost}));
    if(!rows.length||rows.some(e=>e.price===null))return op.fail('Confira os preços editados antes de aplicar.');
    const below=altered.filter(e=>parseMoney(e.price)!<(e.row.purchase||0)).length;
    op.run('prices',{rows},'Preços atualizados. O histórico permite desfazer enquanto os produtos não mudarem.',
      'Aplicar os novos preços de varejo a '+countLabel(rows.length,'produto')+'?'+(below?' Atenção, '+below+' abaixo do custo.':''),()=>{set({});choose([])});
  }
  return <>
    <section className="hub-panel">
      <div className="hub-head"><h2>Preços de varejo</h2><Link className="hub-link" href={base+'/products/import'}>Importar Excel ou CSV</Link></div>
      <p>Selecione itens desta página. Confira a prévia ou edite direto na tabela. Só os preços selecionados serão confirmados.</p>
      <form className="hub-row" onSubmit={preview}>
        <label>Critério<select value={mode} onChange={e=>change(e.target.value as typeof mode)}>
          <option value="margin">Margem bruta desejada</option><option value="relative">Reajuste percentual</option>
          <option value="fixed">Preço fixo</option></select></label>
        <label>{mode==='fixed'?'Preço fixo (R$)':mode==='margin'?'Margem (%)':'Variação (%)'}<input name="amount" required
          placeholder={mode==='relative'?'-5 ou 10':'30'} inputMode={mode==='relative'?'text':'decimal'}/></label>
        <button disabled={!checked.length||op.pending} className="secondary">Calcular prévia</button>
      </form>
      {mode==='margin'&&<small>A margem é calculada sobre o preço de venda. Com custo de R$ 70 e margem de 30%, o preço será R$ 100.</small>}
      <div className="hub-scroll"><table className="ops-table">
        <thead><tr><th><input type="checkbox" aria-label="Selecionar página" disabled={!items.length}
          checked={!!items.length&&checked.length===items.length} onChange={e=>choose(e.target.checked?items.map(r=>r.id):[])}/></th>
          <th>Produto</th><th>Custo</th><th>Atual</th><th>Novo preço (R$)</th><th>Margem</th></tr></thead>
        <tbody>{items.map(row=>{
          const current=edited[row.id]?.price??decimalBR(row.price),next=parseMoney(current);
          const stale=edited[row.id]&&edited[row.id].row.price!==row.price;
          return <tr key={row.id}>
            <td><input type="checkbox" checked={checked.includes(row.id)} aria-label={'Selecionar '+row.name}
              onChange={e=>choose(e.target.checked?[...checked,row.id]:checked.filter(id=>id!==row.id))}/></td>
            <td><strong>{row.name}</strong><small>{row.sku}</small></td>
            <td>{money(row.purchase)}</td><td>{money(row.price)}</td>
            <td><input className="ops-currency" aria-label={'Novo preço de '+row.name} value={current} inputMode="decimal"
              aria-invalid={next==null||!!stale} onChange={e=>{set({...edited,[row.id]:{row,price:e.target.value}});
                if(!checked.includes(row.id))choose([...checked,row.id])}}/>
              {stale&&<small className="negative">Preço alterado por outra pessoa</small>}</td>
            <td className={next===null||next<(row.purchase||0)?'negative':''}>{next===null?'Revise':grossMargin(next,row.purchase)}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <div className="hub-head"><StockExport {...props}/><button disabled={op.pending||!altered.length} onClick={apply}>
        Aplicar preços · {altered.length}</button></div>
      <form className="hub-row" method="post" target="_blank" action={base+'/products/labels/pdf'}>
        {selected.map(p=><span key={p.id} hidden><input name="product" type="hidden" value={p.id}/>
          <input name={'quantity:'+p.id} type="hidden" value={copies}/></span>)}
        <label>Formato<select name="size"><option value="a4">A4</option><option value="thermal40">Térmica 40 × 30</option>
          <option value="thermal50">Térmica 50 × 30</option></select></label>
        <label>Cópias por item<input type="number" min={1} max={100} required value={copies||''} onChange={e=>number(Number(e.target.value))}/></label>
        <button className="secondary" disabled={!!altered.length||!selected.length||copies*selected.length>240||op.pending}>Imprimir etiquetas · {copies*selected.length}</button>
        <small>Até 240 etiquetas em PDF. Use os preços já confirmados.</small>
      </form>
    </section>
    <section className="hub-panel"><h2>Histórico de preços</h2>
      {data.prices.map(h=><article className="hub-entry" key={h.id}>
        <div><strong>{countLabel(h.count,'produto')} · {momentBR(h.created)}</strong><small>{h.mine?'Você':'Outro responsável da filial'}</small></div>
        {h.undone?<span>Desfeito</span>:<button type="button" className="secondary" disabled={op.pending} onClick={()=>
          op.run('undoPrices',{operation:h.id},'Preços restaurados.','Restaurar os valores anteriores de todo o lote? Alterações posteriores bloqueiam o estorno.')}>Desfazer lote</button>}
      </article>)}
      {!data.prices.length&&<p>As alterações confirmadas aqui ficarão disponíveis para conferência.</p>}
    </section>
  </>;
}

export function OrderSuggestions(props:Props){
  const {data,scope,filter,op}=props,base=basePath(scope);
  const [choices,set]=useState<Record<string,{supplier:string;quote:string}>>({});
  const [checked,choose]=useState<string[]>([]);
  const rows=data.items.filter(p=>p.suggested>0).map(p=>{
    const best=p.offers.find(o=>o.supplier&&(!filter.supplier||filter.supplier===o.supplier));
    const {supplier,quote}=choices[p.id]??{supplier:best?.supplier||filter.supplier,quote:decimalBR(best?.price??p.purchase)};
    const price=parseMoney(quote),line=price&&lineAmountCents(p.suggested,price);
    return {p,supplier,quote,price,line};
  });
  const groups=new Map<string,typeof rows>();
  for(const row of rows)groups.set(row.supplier,[...(groups.get(row.supplier)||[]),row]);
  const selected=rows.filter(r=>checked.includes(r.p.id));
  const total=selected.reduce((t,r)=>t+(r.line||0),0);
  function order(){
    if(!selected.length||selected.some(r=>!r.line||!r.supplier))return op.fail('Confira o fornecedor e o custo de cada item selecionado.');
    const count=new Set(selected.map(r=>r.supplier)).size;
    op.run('order',{rows:selected.map(r=>({id:r.p.id,qty:r.p.suggested,supplier:r.supplier,price:r.price}))},
      'Pedidos registrados. Confira o recebimento em Compras.',
      'Gerar '+countLabel(selected.length,'pedido')+' para '+countLabel(count,'fornecedor','fornecedores')+' por '+money(total)+'? Nenhuma mensagem será enviada.',
      ()=>{choose([]);set({})});
  }
  return <section className="hub-panel">
    <div className="hub-head"><h2>Compras por fornecedor</h2><Link className="hub-link" href={base+'/purchases'}>Acompanhar pedidos</Link></div>
    <p>O cálculo usa os últimos 30 dias de vendas líquidas, 7 dias de entrega, 3 de segurança e 15 até a próxima compra. Considera pedidos em aberto, mínimo e máximo.</p>
    <div className="hub-head"><Link className="hub-link" href={base+'/purchases/coverage'}>Personalizar prazos</Link><StockExport {...props}/></div>
    {!rows.length&&<p className="ops-empty">Nenhuma compra necessária nesta página. Confira os filtros e os limites cadastrados.</p>}
    {[...groups].map(([id,group])=><section className="ops-order" key={id}>
      <div className="hub-head">
        <h2>{data.suppliers.find(s=>s.id===id)?.name||'Definir fornecedor'}</h2>
        <button className="secondary" type="button" disabled={!id} onClick={()=>{
          const ids=group.map(r=>r.p.id);
          choose(ids.every(v=>checked.includes(v))?checked.filter(v=>!ids.includes(v)):[...new Set([...checked,...ids])]);
        }}>{group.every(r=>checked.includes(r.p.id))?'Desmarcar grupo':'Selecionar grupo'}</button>
      </div>
      {group.map(({p,supplier,quote,line})=><div key={p.id} className="hub-entry">
        <div><label className="ops-check"><input type="checkbox" checked={checked.includes(p.id)}
          onChange={e=>choose(e.target.checked?[...checked,p.id]:checked.filter(v=>v!==p.id))}/>{p.name}</label>
          <small>{amount(p.available)} disponíveis · pedir {amount(p.suggested)} {p.unit}</small>
          <Link className="hub-link" href={base+'/stock/desk?product='+p.id+'#comprar'}>Comparar cotações</Link></div>
        <label>Fornecedor<select value={supplier} onChange={e=>{
          const supplier=e.target.value,offer=p.offers.find(o=>o.supplier===supplier);
          set({...choices,[p.id]:{supplier,quote:decimalBR(offer?.price??null)}});
        }}><option value="">Escolha</option>{data.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Custo (R$)<input className="ops-currency" inputMode="decimal" value={quote} onChange={e=>set({...choices,[p.id]:{supplier,quote:e.target.value}})}/></label>
        <strong>{money(line)}</strong>
      </div>)}
    </section>)}
    <div className="hub-head"><strong>{countLabel(selected.length,'item selecionado','itens selecionados')} · {money(total)}</strong>
      <button disabled={!selected.length||op.pending} onClick={order}>Gerar pedidos de compra</button></div>
  </section>;
}
