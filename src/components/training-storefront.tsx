'use client';
import {useEffect,useState} from 'react';
import Image from 'next/image';
import {Check,Package,ShoppingBasket,Trash2} from 'lucide-react';
import {catalogLine,orderAmount,type CatalogSku,type ChannelOrder} from '@/lib/channel-order';
import {formatMoney,lineAmountCents} from '@/lib/money';
import {demoProductPhoto} from '@/lib/demo-product-photo';

type Props={url:string;due:string;onPrepare:(order:ChannelOrder)=>void;onExit:()=>void};
const normalize=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
const quantity=(n:number)=>n.toLocaleString('pt-BR',{maximumFractionDigits:4});
const caption=(p:CatalogSku)=>[p.sku,p.color,p.size].filter(Boolean).join(' · ');

export function TrainingStorefront({url,due,onPrepare,onExit}:Props){
  const [products,load]=useState<CatalogSku[]>();
  const [terms,search]=useState(''),[limit,expand]=useState(6),[error,fail]=useState('');
  const [cart,edit]=useState<{product:CatalogSku;value:string}[]>([]);
  const [delivery,deliver]=useState(false);
  const [date,choose]=useState(due);
  useEffect(()=>{
    const ctrl=new AbortController();
    void (async()=>{
      try{
        const r=await fetch(url,{signal:ctrl.signal,cache:'no-store'});
        if(!r.ok)throw Error();
        const data=await r.json() as {items:CatalogSku[]};
        const list=data.items.filter(p=>p.active&&p.price>0&&p.stock>0);
        if(!ctrl.signal.aborted)load(list.sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')));
      }catch{if(!ctrl.signal.aborted)fail('Não foi possível abrir o catálogo. Confira a conexão e reabra a vitrine.')}
    })();
    return ()=>ctrl.abort();
  },[url]);

  const matches=products?.filter(p=>normalize([p.name,p.barcode,caption(p)].join(' ')).includes(normalize(terms.trim())))??[];
  const items=cart.flatMap(({product,value})=>catalogLine(product,value)??[]);
  const shipping=delivery?890:0;
  const total=items.length===cart.length?orderAmount(items,shipping):null;
  return <section className="hub-panel tr-store">
    <div className="hub-head"><h2>Vitrine de teste</h2><button className="secondary" type="button" onClick={onExit}>Voltar à importação</button></div>
    <p>Simule a compra de um cliente com os preços de varejo e o estoque desta filial. O pedido ficará pendente. A baixa do estoque ocorre na venda.</p>
    {error&&<p role="alert" className="negative">{error}</p>}
    {!products&&!error&&<p role="status">Consultando produtos e saldos…</p>}
    {products&&<>
      <div className="hub-row">
        <label className="grow">Buscar na vitrine
          <input type="search" value={terms} onChange={e=>{search(e.target.value);expand(6)}} placeholder="Nome, código, cor ou tamanho"/>
        </label>
        <a className="hub-link py-2" href="#carrinho">Carrinho ({cart.length})</a>
      </div>
      {!matches.length&&<p role="status">Nenhum produto com preço e saldo para essa busca.</p>}
      <div className="hub-grid">
        {matches.slice(0,limit).map(p=>{
          const photo=demoProductPhoto(p.name);
          const added=cart.some(e=>e.product.id===p.id);
          return <article className="tr-store-item" key={p.id}>
            {photo?<Image unoptimized src={photo} alt="" width={256} height={140}/>:<div className="tr-store-icon"><Package size={44}/></div>}
            <div><strong>{p.name}</strong><small>{caption(p)}</small></div>
            <div className="mt-auto"><b>{formatMoney(p.price)} / {p.unit}</b><small>Disponível {quantity(p.stock)} {p.unit}</small></div>
            <button type="button" className={added?'secondary':''} disabled={cart.length>=100||added}
              aria-label={(added?'No carrinho ':'Adicionar ')+p.name+' '+p.sku}
              onClick={()=>edit([...cart,{product:p,value:String(Math.min(1,p.stock)).replace('.',',')}])}>
              {added?<><Check size={17}/>Adicionado</>:<><ShoppingBasket size={17}/>Adicionar</>}
            </button>
          </article>;
        })}
      </div>
      {matches.length>limit&&<button type="button" className="secondary" onClick={()=>expand(limit+6)}>Mostrar mais produtos</button>}
      <div id="carrinho" className="scroll-mt-28">
        <h3 className="text-lg font-bold">Carrinho da vitrine</h3>
        {!cart.length&&<p>Escolha um produto para começar.</p>}
        {cart.map(({product:p,value},i)=>{
          const line=catalogLine(p,value);
          return <div key={p.id} className="hub-entry">
            <div><strong>{p.name}</strong><small>{caption(p)} · Até {quantity(p.stock)} {p.unit}</small></div>
            <label>Quantidade em {p.unit}
              <input inputMode="decimal" value={value} maxLength={11} aria-label={'Quantidade de '+p.sku} aria-invalid={!line}
                onChange={e=>edit(cart.map((v,j)=>i===j?{...v,value:e.target.value}:v))}/>
            </label>
            <strong>{line?formatMoney(lineAmountCents(line.quantity,line.price)):'Confira a quantidade'}</strong>
            <button type="button" className="secondary" aria-label={'Remover '+p.sku} onClick={()=>edit(cart.filter((_,j)=>i!==j))}><Trash2 size={18}/>Remover</button>
          </div>;
        })}
      </div>
      {cart.length>0&&<>
        <div className="hub-row">
          <label>Forma de entrega<select value={delivery?'delivery':'pickup'} onChange={e=>deliver(e.target.value==='delivery')}>
            <option value="pickup">Retirar na loja · grátis</option>
            <option value="delivery">Entrega de teste · R$ 8,90</option>
          </select></label>
          <label>Data prevista<input type="date" value={date} onChange={e=>choose(e.target.value)}/></label>
        </div>
        {delivery&&<p>Destino fictício na Rua das Flores, 10.</p>}
        <div className="hub-head"><strong aria-live="polite">{total===null?'Respeite o saldo disponível e use quantidades inteiras para UN.':'Total com frete '+formatMoney(total)}</strong>
          <button type="button" disabled={!total||!date} onClick={()=>onPrepare({channel:'vitrine-demo',
            reference:'WEB-'+crypto.randomUUID().slice(0,12).toUpperCase(),items,due:date,shipping,
            delivery:delivery?'Entrega de teste na Rua das Flores, 10':'Retirada na loja'})}>Conferir pedido</button>
        </div>
      </>}
    </>}
  </section>;
}
