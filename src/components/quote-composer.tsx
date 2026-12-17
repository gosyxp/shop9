'use client';
import Image from 'next/image';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, FileText, Package, Plus, Search, Trash2, UserRound } from 'lucide-react';
import { createDirectOrder, createQuote, reviseOrder, reviseQuote, type QuoteState } from '@/app/commercial-actions';
import { formatMoney, lineAmountCents, parseMoney } from '@/lib/money';

type Customer={id:string;name:string};
type Seller={id:string;code:string;name:string;active:boolean};
type Product={id:string;name:string;sku:string|null;unit:string;sale_price_cents:number};
type Line={product_id:string;quantity:string;discount:string};
export type ExistingQuote={id:string;updated_at:string;customer_id:string;seller_id:string|null;valid_until:string;discount_cents:number;surcharge_cents:number;shipping_cents:number;notes:string;payment_terms:string;delivery_terms:string;lines:{product_id:string;quantity:number;discount_cents:number}[]};
type Props={companyId:string;branchId:string;customers:Customer[];sellers:Seller[];products:Product[];validUntil:string;defaultNotes?:string;initialProductId?:string;existing?:ExistingQuote;kind?:'quote'|'order';assignedSellerId?:string|null};

const moneyInput=(cents:number)=>(cents/100).toFixed(2).replace('.',',');
const normalize=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const amount=(value:string)=>Number(value.replace(',','.'));

export function QuoteComposer({companyId,branchId,customers,sellers,products,validUntil,defaultNotes='',initialProductId,existing,kind='quote',assignedSellerId}:Props){
  const order=kind==='order';
  const save=order?(existing?reviseOrder:createDirectOrder):(existing?reviseQuote:createQuote);
  const [state,action,pending]=useActionState<QuoteState,FormData>(save,{});
  const [key,setKey]=useState('');
  const [customerId,setCustomerId]=useState(existing?.customer_id??'');
  const [customerOptions,setCustomerOptions]=useState(customers);
  const [customerQuery,setCustomerQuery]=useState('');
  const [remoteCustomers,setRemoteCustomers]=useState<Customer[]|null>(null);
  const [customerSearchError,setCustomerSearchError]=useState(false);
  const [expiry,setExpiry]=useState(existing?.valid_until??validUntil);
  const [query,setQuery]=useState('');
  const [catalog,setCatalog]=useState(products);
  const [remoteResults,setRemoteResults]=useState<Product[]|null>(null);
  const [searchError,setSearchError]=useState(false);
  const [lines,setLines]=useState<Line[]>(existing?.lines.map(line=>({product_id:line.product_id,quantity:String(Number(line.quantity)),discount:moneyInput(line.discount_cents)}))??(initialProductId&&products.some(item=>item.id===initialProductId)?[{product_id:initialProductId,quantity:'1',discount:'0,00'}]:[]));
  const [discount,setDiscount]=useState(moneyInput(existing?.discount_cents??0));
  const [surcharge,setSurcharge]=useState(moneyInput(existing?.surcharge_cents??0));
  const [shipping,setShipping]=useState(moneyInput(existing?.shipping_cents??0));
  const searchRef=useRef<HTMLInputElement>(null);
  const router=useRouter();
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  useEffect(()=>{if(state.id)router.push(`/app/${companyId}/${branchId}/${order?'orders':'quotes'}/${state.id}`);},[state.id,router,companyId,branchId,order]);
  useEffect(()=>{
    const term=customerQuery.trim();
    if(!term)return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const params=new URLSearchParams({company:companyId,branch:branchId,q:term});
        const response=await fetch(`/api/quotes/customers/search?${params}`,{signal:controller.signal,cache:'no-store'});
        if(!response.ok)throw new Error('Busca indisponível');
        const result=await response.json() as {items:Customer[]};
        setRemoteCustomers(result.items);
        setCustomerOptions(current=>{
          const byId=new Map(current.map(customer=>[customer.id,customer]));
          for(const customer of result.items)byId.set(customer.id,customer);
          return [...byId.values()];
        });
      }catch{if(!controller.signal.aborted)setCustomerSearchError(true);}
    },180);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[customerQuery,companyId,branchId]);
  useEffect(()=>{
    const term=query.trim();
    if(!term)return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const params=new URLSearchParams({company:companyId,branch:branchId,q:term});
        const response=await fetch(`/api/quotes/products/search?${params}`,{signal:controller.signal,cache:'no-store'});
        if(!response.ok)throw new Error('Busca indisponível');
        const result=await response.json() as {items:Product[]};
        setRemoteResults(result.items);
        setCatalog(current=>{
          const byId=new Map(current.map(product=>[product.id,product]));
          for(const product of result.items)byId.set(product.id,product);
          return [...byId.values()];
        });
      }catch(error){if(!controller.signal.aborted){setSearchError(true);console.error('Busca de produtos do orçamento:',error);}}
    },180);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[query,companyId,branchId]);

  const matches=useMemo(()=>{
    const term=normalize(query.trim());
    return (term&&remoteResults!==null?remoteResults:catalog.filter(product=>!term||normalize(`${product.name} ${product.sku??''}`).includes(term))).slice(0,6);
  },[catalog,query,remoteResults]);
  const selected=useMemo(()=>lines.map(line=>{
    const product=catalog.find(item=>item.id===line.product_id);
    const quantity=amount(line.quantity);
    const rebate=parseMoney(line.discount);
    const subtotal=product?lineAmountCents(quantity,product.sale_price_cents):null;
    return {product,quantity,rebate,subtotal,total:(subtotal??0)-(rebate??0)};
  }),[lines,catalog]);
  const customerMatches=customerQuery.trim()&&remoteCustomers!==null?remoteCustomers:customerOptions.filter(customer=>
    !customerQuery.trim()||normalize(customer.name).includes(normalize(customerQuery.trim())));
  const selectedCustomer=customerOptions.find(customer=>customer.id===customerId);
  const visibleCustomers=selectedCustomer&&!customerMatches.some(customer=>customer.id===customerId)?[selectedCustomer,...customerMatches]:customerMatches;
  const subtotal=selected.reduce((sum,line)=>sum+line.total,0);
  const generalDiscount=parseMoney(discount),extra=parseMoney(surcharge),freight=parseMoney(shipping);
  const total=subtotal-(generalDiscount??0)+(extra??0)+(freight??0);
  const activeSellers=sellers.filter(seller=>seller.active);
  const defaultSellerId=existing?(existing.seller_id??''):assignedSellerId??(activeSellers.length===1?activeSellers[0].id:'');
  const sellerLocked=Boolean(assignedSellerId&&!existing);
  const valid=Boolean(key&&customerId&&expiry&&lines.length&&selected.every(line=>line.product&&line.quantity>0&&line.quantity<=999999&&line.subtotal!==null&&line.rebate!==null&&line.total>=0)&&new Set(lines.map(line=>line.product_id)).size===lines.length&&generalDiscount!==null&&generalDiscount<=subtotal&&extra!==null&&freight!==null&&Number.isSafeInteger(total)&&total>0);
  const update=(index:number,patch:Partial<Line>)=>setLines(current=>current.map((line,position)=>position===index?{...line,...patch}:line));
  const add=(product:Product)=>{
    setLines(current=>{
      const index=current.findIndex(line=>line.product_id===product.id);
      if(index<0)return [...current,{product_id:product.id,quantity:'1',discount:'0,00'}];
      return current.map((line,position)=>position===index?{...line,quantity:String(Number(((Number.isFinite(amount(line.quantity))?amount(line.quantity):0)+1).toFixed(4)))}:line);
    });
    setQuery('');setRemoteResults(null);setSearchError(false);
    searchRef.current?.focus();
  };

  return <form action={action} className="quote-editor">
    <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="request_key" value={key}/>
    {existing&&<><input type="hidden" name="document_id" value={existing.id}/><input type="hidden" name="expected_updated_at" value={existing.updated_at}/></>}
    <input type="hidden" name="items" value={JSON.stringify(lines.map(line=>({product_id:line.product_id,quantity:amount(line.quantity),discount_cents:parseMoney(line.discount)??-1})))}/>
    <section className="quote-editor-main" aria-label="Montar orçamento">
      <div className="quote-section-heading"><span>01</span><div><h2>{order?'Dados do pedido':'Dados da proposta'}</h2><p>Adicione produtos agora. Identifique o cliente antes de salvar.</p></div></div>
      <div className="quote-fields">
        <label><span><UserRound size={17}/>Cliente</span><input type="search" value={customerQuery} onChange={event=>{setCustomerQuery(event.target.value);setRemoteCustomers(null);setCustomerSearchError(false);}} placeholder="Buscar cliente pelo nome" aria-label="Buscar cliente para orçamento"/><select name="customer_id" value={customerId} onChange={event=>setCustomerId(event.target.value)} required><option value="">Selecione um cliente</option>{visibleCustomers.map(customer=><option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>
        <label><span><CalendarDays size={17}/>{order?'Prazo de entrega':'Validade'}</span><input type="date" name={order?'delivery_due':'valid_until'} value={expiry} onChange={event=>setExpiry(event.target.value)} required/></label>
        <label><span><UserRound size={17}/>Vendedor</span>{sellerLocked&&<input type="hidden" name="seller_id" value={defaultSellerId}/>}<select name={sellerLocked?undefined:'seller_id'} disabled={sellerLocked} defaultValue={defaultSellerId}><option value="">Sem vendedor atribuído</option>{sellers.filter(seller=>seller.active||seller.id===existing?.seller_id||seller.id===assignedSellerId).map(seller=><option key={seller.id} value={seller.id}>{seller.code} · {seller.name}{seller.active?'':' (inativo — contate a gestão)'}</option>)}</select></label>
      </div>
      {customerSearchError&&<p className="quote-help" role="status">Não foi possível completar a busca de clientes. Tente novamente.</p>}
      {!customers.length&&<p className="quote-help">Cadastre um cliente para identificar a proposta. <Link href={`/app/${companyId}/${branchId}/customers`}>Abrir clientes →</Link></p>}
      <div className="quote-section-heading quote-products-heading"><span>02</span><div><h2>Produtos e serviços</h2><p>Pesquise pelo nome ou código e toque para incluir.</p></div><strong>{lines.length} {lines.length===1?'item':'itens'}</strong></div>
      <label className="quote-product-search"><Search size={20}/><input ref={searchRef} type="search" value={query} onChange={event=>{setQuery(event.target.value);setRemoteResults(null);setSearchError(false);}} placeholder="Buscar produto ou código..." aria-label="Buscar produto para orçamento"/></label>
      {searchError&&<p className="quote-help" role="status">Busca completa indisponível. Confira a conexão local e tente novamente.</p>}
      <div className="quote-product-picks" aria-label="Produtos encontrados">{matches.map(product=><button type="button" key={product.id} onClick={()=>add(product)}><ProductThumb companyId={companyId} branchId={branchId} productId={product.id} name={product.name}/><strong>{product.name}<small>{product.sku??'Sem código'} · {product.unit}</small></strong><b>{formatMoney(product.sale_price_cents)}</b><Plus size={19}/></button>)}{!matches.length&&<p>Nenhum produto encontrado nesta filial.</p>}</div>
      <div className="quote-lines" aria-label="Itens do orçamento">
        {lines.length?<><div className="quote-lines-head"><span>Produto</span><span>Quantidade</span><span>Desconto</span><span>Total</span></div>{lines.map((line,index)=><div className="quote-line" key={line.product_id}><strong>{selected[index].product?.name??'Produto indisponível'}<small>{selected[index].product?.sku??'—'} · {formatMoney(selected[index].product?.sale_price_cents??0)} por {selected[index].product?.unit??'unidade'}</small></strong><label><span>Quantidade</span><input aria-label={`Quantidade de ${selected[index].product?.name??'produto'}`} value={line.quantity} onChange={event=>update(index,{quantity:event.target.value})} inputMode="decimal" required/></label><label><span>Desconto</span><input aria-label={`Desconto de ${selected[index].product?.name??'produto'}`} value={line.discount} onChange={event=>update(index,{discount:event.target.value})} inputMode="decimal" required/></label><b>{formatMoney(selected[index].total)}</b><button type="button" onClick={()=>setLines(current=>current.filter((_,position)=>position!==index))} aria-label={`Remover ${selected[index].product?.name??'produto'}`}><Trash2 size={18}/></button></div>)}</>:<div className="quote-empty"><FileText size={30}/><strong>Sua proposta começa aqui</strong><p>Selecione um produto acima para montar o orçamento.</p></div>}
      </div>
    </section>
    <aside className="quote-summary" aria-label="Resumo do orçamento">
      <div className="quote-summary-head"><FileText size={24}/><div><small>TR CONTROL · COMERCIAL</small><h2>{order?'Resumo do pedido':'Resumo da proposta'}</h2></div></div>
      <div className="quote-summary-total"><span>Total estimado</span><strong>{formatMoney(total)}</strong></div>
      <div className="quote-summary-math"><span>Itens após descontos <b>{formatMoney(subtotal)}</b></span><label>Desconto geral (R$)<input name="discount" value={discount} onChange={event=>setDiscount(event.target.value)} inputMode="decimal"/></label><label>Acréscimo (R$)<input name="surcharge" value={surcharge} onChange={event=>setSurcharge(event.target.value)} inputMode="decimal"/></label><label>Frete (R$)<input name="shipping" value={shipping} onChange={event=>setShipping(event.target.value)} inputMode="decimal"/></label></div>
      <label className="quote-notes">Condições de pagamento<textarea name="payment_terms" maxLength={500} rows={2} defaultValue={existing?.payment_terms??''} placeholder="Ex.: à vista na entrega; financiamento sujeito à aprovação"/></label>
      <label className="quote-notes">Entrega ou retirada<textarea name="delivery_terms" maxLength={500} rows={2} defaultValue={existing?.delivery_terms??''} placeholder="Ex.: retirada na loja; entrega em até 5 dias úteis"/></label>
      <label className="quote-notes">Observações comerciais<textarea name="notes" maxLength={2000} rows={3} defaultValue={existing?.notes??defaultNotes} placeholder="Prazo, instalação ou outros detalhes para o cliente"/></label>
      {selected.some(line=>line.product&&line.subtotal===null)&&<p role="alert" className="quote-error">Confira o valor e use quantidades com até quatro casas decimais.</p>}
      <button className="quote-save" disabled={!valid||pending}>{pending?'Salvando...':existing?'Salvar alterações':order?'Criar pedido':'Criar orçamento'}<Plus size={20}/></button>
      <p className="quote-disclaimer">{order?'Pedido comercial pendente e não fiscal. O estoque e o financeiro mudam apenas na venda concluída.':'Proposta comercial não fiscal. Criar orçamento não movimenta estoque nem financeiro.'}</p>
      {state.error&&<p role="alert" className="quote-error">{state.error}</p>}
    </aside>
  </form>;
}

function ProductThumb({companyId,branchId,productId,name}:{companyId:string;branchId:string;productId:string;name:string}){
  const [missing,setMissing]=useState(false);
  return <span className="quote-product-thumb">{missing?<Package size={19}/>:<Image
    src={`/api/products/photo?company=${companyId}&branch=${branchId}&product=${productId}&size=thumb`}
    alt={`Foto de ${name}`} width={42} height={42} unoptimized onError={()=>setMissing(true)}/>}</span>;
}
