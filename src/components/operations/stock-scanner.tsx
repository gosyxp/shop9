'use client';

import Link from 'next/link';
import {useState} from 'react';
import type {ScanMatch} from '@/lib/stock-desk';
import {countLabel,adjustedPrice,amount,basePath,decimalBR,grossMargin,parseQuantity} from '@/lib/desk';
import {formatMoney as money,lineAmountCents,parseMoney} from '@/lib/money';
import type {StockTools} from './stock-desk';
import {askForm,value,operationId} from './shared';
import {Lookup} from './lookup';

type Row={match:ScanMatch|null;key:string;qty:string;cost:string;lot:string;expires:string;name:string;
  sku:string;barcode:string;unit:string;price:string};
type Mode='receive'|'intake'|'count';
const modes:Record<Mode,string>={receive:'Receber compra',intake:'Ajuste de entrada',count:'Contar inventário'};
const blank=(match:ScanMatch|null=null,code=''):Row=>({match,key:operationId(),qty:'1',
  cost:decimalBR(match?.cost??null),lot:'',expires:'',name:match?.name||'',sku:match?.sku||code.slice(0,80),
  barcode:match?.barcode||(/^\d{8,14}$/.test(code)?code:''),unit:match?.unit||'UN',price:decimalBR(match?.price??null)});
export function SupplierForm({op,onAdd}:{op:StockTools['op'];onAdd?:(id:string)=>void}){
  return <details>
    <summary>Novo fornecedor</summary>
    <form className="hub-row" onSubmit={askForm((f,node)=>op.run('supplier',{name:value(f,'name')},
      'Fornecedor cadastrado.',undefined,r=>{node.reset();if(r.id)onAdd?.(r.id);node.closest('details')?.removeAttribute('open')}))}>
      <label className="ops-grow">Nome do fornecedor<input required name="name" minLength={2} maxLength={160}/></label>
      <button disabled={op.pending} className="secondary">Cadastrar fornecedor</button>
    </form>
  </details>;
}

function ScanPricing({row,apply}:{row:Row;apply:(price:string)=>void}){
  const [margin,change]=useState('30');
  const cost=parseMoney(row.cost),price=parseMoney(row.price);
  const suggested=adjustedPrice(0,cost,'margin',margin);
  return <div className="hub-row">
    {!row.match&&<>
      <label>Margem desejada (%)<input inputMode="decimal" value={margin} onChange={e=>change(e.target.value)}/></label>
      <button type="button" className="secondary" disabled={suggested==null} onClick={()=>apply(decimalBR(suggested))}>
        {suggested==null?'Calcular pelo custo':'Usar '+money(suggested)}
      </button>
    </>}
    <div>
      {row.match&&<small>Venda atual {money(row.match.price)} · Custo anterior {row.match.cost==null?'sem registro':money(row.match.cost)}</small>}
      {price!=null&&cost!=null&&<p className={price<cost?'negative':''}>
        Margem com este custo · {grossMargin(price,cost)}{price<cost?' · Venda abaixo do custo':''}
      </p>}
      {!row.match&&cost!=null&&suggested==null&&<small>Confira o custo e informe a margem entre 0 e 99,99%.</small>}
    </div>
  </div>;
}

export function StockScanner({scope,data,op}:StockTools){
  const base=basePath(scope),inventory=data.inventory;
  const [mode,select]=useState<Mode>('receive');
  const [rows,set]=useState<Row[]>([]);
  const [supplier,choose]=useState('');
  const [last,mark]=useState('');
  const [receipt,remember]=useState<{reference:string;total:number}|null>(null);
  const [countId,setCountId]=useState('');
  const counting=mode==='count',purchase=mode==='receive';
  const patch=(key:string,change:Partial<Row>)=>set(old=>old.map(i=>i.key===key?{...i,...change}:i));
  function add(p:ScanMatch|null,code=''){
    const existing=p&&rows.find(i=>i.match?.id===p.id&&(counting||!i.lot));
    if(existing){
      const current=parseQuantity(existing.qty,true);
      if(current===null)return op.fail('Ajuste a quantidade da linha antes de ler novamente.');
      const next=Number((current+1).toFixed(4));
      patch(existing.key,{qty:String(next)});mark(p.name+' · '+amount(next)+' '+p.unit);return;
    }
    if(rows.length>=150)return op.fail('Confirme o grupo de 150 itens antes de continuar.');
    if(counting&&inventory)setCountId(inventory.id);
    const item=blank(p,code);
    set(old=>[item,...old]);mark(p?p.name+' · 1 '+p.unit:'Complete o cadastro antes de confirmar.');
  }
  const total=rows.reduce((sum,r)=>sum+(lineAmountCents(r.qty,parseMoney(r.cost)??0)??0),0);
  const confirm=askForm(f=>{
    if(!rows.length)return;
    if(counting&&inventory?.id!==countId)return op.fail('A contagem mudou. Descarte a lista e confira o inventário.');
    const lines=[];
    for(const r of rows){
      const qty=parseQuantity(r.qty,counting),cost=parseMoney(r.cost),price=parseMoney(r.price);
      if(qty===null)return op.fail('Confira a quantidade de '+(r.name||'cada produto')+'.');
      if(counting){
        if(!r.match?.line)return op.fail('Confira os produtos da contagem.');
        const {id,line,first,second}=r.match;
        lines.push({id,line,first,second,qty});continue;
      }
      if(!cost||!lineAmountCents(qty,cost))return op.fail('Informe o custo unitário. O total de cada item deve valer ao menos um centavo.');
      if(!!r.lot.trim()!==!!r.expires)return op.fail('Preencha o lote e a validade juntos.');
      if(!r.match&&(!r.name.trim()||!r.sku.trim()||price===null))return op.fail('Complete nome, SKU e preço dos itens novos.');
      lines.push({id:r.match?.id??null,qty,cost,lot:r.lot.trim()||undefined,expires:r.expires||undefined,
        create_product:r.match?undefined:{name:r.name,sku:r.sku,barcode:r.barcode,unit:r.unit,price}});
    }
    const below=rows.filter(r=>Number(parseMoney(r.price))<Number(parseMoney(r.cost))).length;
    const extra=counting?{inventory:countId}:purchase?{supplier,due:value(f,'due')}:{reason:value(f,'reason')};
    const question=counting?'Registrar as quantidades e enviar para conferência?':purchase?
      'Receber os produtos e gerar '+countLabel(rows.length,'título')+' a pagar no total de '+money(total)+'?':
      'Confirmar a entrada sem gerar contas a pagar?';
    op.run(mode,{rows:lines,...extra},counting?'Contagem registrada para conferência.':purchase?
      'Compra recebida e contas registradas.':'Entrada registrada no estoque.',
      question+(!counting&&below?' Confira '+countLabel(below,'item','itens')+' com preço de venda abaixo do custo.':''),
      result=>{
        if(purchase&&result.reference)remember({reference:result.reference,total:result.total??total});
        set([]);mark('');setCountId('');
      });
  });
  return <>
    <section className="hub-panel">
      <div className="hub-head"><h2>Leitor de mercadorias</h2><Link className="hub-link" href={base+'/nfe-imports'}>Receber por XML</Link></div>
      <div className="ops-toggle">{(Object.keys(modes) as Mode[]).map(k=><button type="button" key={k}
        className={mode!==k?'secondary':''} aria-pressed={mode===k} disabled={op.pending} onClick={()=>{
          if(k===mode||(rows.length&&!confirmDiscard()))return;
          select(k);set([]);mark('');setCountId('');
        }}>{modes[k]}</button>)}</div>
      <p>{purchase?'Use para uma compra nova, sem pedido ou NF-e já lançados. Cada linha gera uma conta com o vencimento escolhido.':
        counting?'Cada leitura soma uma unidade. Ajuste quantidades fracionadas antes de enviar. A aprovação é feita no inventário.':
        'Use para corrigir o saldo físico com justificativa. Este ajuste não gera conta a pagar.'}</p>
      {purchase&&<><Link className="hub-link" href={base+'/purchases?pending=1'}>Conferir pedidos já existentes</Link>
        <SupplierForm op={op} onAdd={choose}/></>}
      {counting&&<div className="hub-head"><strong>{inventory?inventory.title+(inventory.blind?' · contagem cega':''):'Nenhum inventário aberto'}</strong>
        <Link className="hub-link" href={base+'/stock/inventory'}>Conferir inventário</Link></div>}
      {counting&&!inventory?<form className="hub-row" onSubmit={askForm(f=>op.run('openCount',{title:value(f,'title'),blind:true},
        'Inventário aberto. Leia o primeiro código.','Abrir uma contagem cega com os saldos atuais da filial?'))}>
        <label className="ops-grow">Título do inventário<input name="title" minLength={2} maxLength={120} required
          defaultValue={'Contagem '+data.today}/></label><button disabled={op.pending}>Abrir contagem cega</button>
      </form>:<>
        <Lookup key={mode} camera scope={scope} inventory={counting?inventory!.id:null} disabled={op.pending}
          label="Ler ou digitar código" onPick={add} onNew={counting?undefined:term=>add(null,term)}/>
        <div className="hub-head"><strong role="status">{last}</strong>
          {!counting&&<button className="secondary" type="button" disabled={op.pending} onClick={()=>add(null)}>Adicionar produto novo</button>}</div>
      </>}
    </section>
    {receipt&&purchase&&<div className="hub-panel hub-head">
      <strong>{receipt.reference} · {money(receipt.total)}</strong>
      <Link className="hub-link" href={base+'/finance/desk?tab=entries&kind=expense&q='+encodeURIComponent(receipt.reference)}>
        Conferir contas desta compra
      </Link>
    </div>}
    {rows.length>0&&<form className="hub-panel" onSubmit={confirm}>
      <div className="hub-head"><h2>Conferência · {rows.length} de 150</h2>
        <button type="button" className="secondary" disabled={op.pending} onClick={()=>{if(confirmDiscard()){set([]);mark('')}}}>Limpar lista</button></div>
      {purchase&&<div className="hub-grid"><label>Fornecedor da compra<select required value={supplier} onChange={e=>choose(e.target.value)}>
        <option value="">Selecione</option>{data.suppliers.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
        <label>Vencimento da compra<input type="date" required name="due" defaultValue={data.today}/></label></div>}
      {mode==='intake'&&<label>Justificativa da entrada<input name="reason" minLength={3} maxLength={200} required/></label>}
      {rows.map(r=><fieldset key={r.key} disabled={op.pending} className="ops-line">
        <div className="hub-head"><strong>{r.match?r.name+' · '+(r.sku||r.barcode||r.unit):'Novo produto'}</strong>
          <button className="secondary" type="button" onClick={()=>{set(rows.filter(i=>i.key!==r.key));mark('')}}>Remover</button></div>
        {!r.match&&<div className="hub-grid"><label>Nome<input required minLength={2} maxLength={200} value={r.name} onChange={e=>patch(r.key,{name:e.target.value})}/></label>
          <label>SKU<input required maxLength={80} value={r.sku} onChange={e=>patch(r.key,{sku:e.target.value})}/></label>
          <label>Barras<input maxLength={80} value={r.barcode} onChange={e=>patch(r.key,{barcode:e.target.value})}/></label>
          <label>Unidade<input required maxLength={12} value={r.unit} onChange={e=>patch(r.key,{unit:e.target.value})}/></label>
          <label>Preço de venda (R$)<input required inputMode="decimal" value={r.price} onChange={e=>patch(r.key,{price:e.target.value})}/></label></div>}
        <div className="hub-grid">
          <label>{counting&&r.match?.first!=null?'Recontagem':'Quantidade'} ({r.unit})<input required inputMode="decimal" value={r.qty}
            onChange={e=>patch(r.key,{qty:e.target.value})}/></label>
          {!counting&&<><label>Custo unitário (R$)<input required inputMode="decimal" value={r.cost} onChange={e=>patch(r.key,{cost:e.target.value})}/></label>
            <label>Lote<input maxLength={64} required={!!r.expires} value={r.lot} onChange={e=>patch(r.key,{lot:e.target.value})}/></label>
            <label>Validade<input type="date" required={!!r.lot.trim()} value={r.expires} onChange={e=>patch(r.key,{expires:e.target.value})}/></label></>}
        </div>
        {!counting&&<ScanPricing row={r} apply={price=>patch(r.key,{price})}/>}
        {r.expires&&r.expires<data.today&&<strong className="negative">Lote vencido. As unidades ficam indisponíveis para venda.</strong>}
      </fieldset>)}
      <div className="hub-head">{!counting&&<strong>Total dos itens · {money(total)}</strong>}
        <button disabled={op.pending}>{counting?'Registrar contagem':purchase?'Receber e gerar contas':'Confirmar ajuste'}</button></div>
    </form>}
  </>;
}
function confirmDiscard(){return window.confirm('Descartar a lista ainda não registrada?')}
