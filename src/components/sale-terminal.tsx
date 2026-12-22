'use client';

import { useActionState, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowLeft, Barcode, BarChart3, CalendarDays, Check, Coffee, CreditCard, Droplets, HandCoins, LayoutGrid, List, LogOut, Maximize2, Milk, Minimize2, Minus, Package, Pause, Plus, ReceiptText, RotateCcw, ScanQrCode, Search, ShieldCheck, ShoppingBag, Star, Store, Trash2, UserRound, UsersRound, Wallet, Warehouse, Wifi, WifiOff } from 'lucide-react';
import { OfflineCashSale } from '@/components/offline-cash-sale';
import {DemoTender,paymentNames} from './demo-tender';
import { saveSale, type PosState,type TenderState } from '@/app/pos-actions';
import { signOut } from '@/app/actions';
import { formatMoney, lineAmountCents } from '@/lib/money';
import {QuickButton} from '@/components/operations/quick-add';
import { BrandMark } from '@/components/brand-mark';
import { ThemeSelect } from '@/components/theme-select';
import { readThemePreference, saveThemePreference, themePreferenceEvent, type ThemePreference } from '@/lib/theme-preference';
import type { CashSession } from '@/components/cash-panel';
import {CodePhoto} from '@/components/code-photo';
import { exactProductCode } from '@/lib/pos-search';
import { productPhotoUrl } from '@/lib/product-photo-url';
import { demoProductPhoto } from '@/lib/demo-product-photo';

type Product={scale_barcode?:string;scale_quantity?:number;similar_group?:string|null;variant_parent?:string|null;wholesale_from?:number|null;wholesale_price_cents?:number|null;id:string;name:string;sku:string|null;barcode:string|null;internal_code?:string|null;category?:string|null;brand?:string|null;stock?:number;unit:string;sale_price_cents:number;has_photo?:boolean};
export type CartItem=Product&{quantity:number;discount:string;previousPrice?:number;unavailable?:boolean};
type Payment={method:keyof typeof paymentNames;amount:string};
type CustomerSnapshot={credit_available_cents:number;overdue_cents:number;debt_cents:number;last_purchase:string|null;sales_in_branch:number;price_table:string|null};
type ShortcutAction='search'|'customer'|'quantity'|'new'|'discount'|'suspend'|'recover'|'price'|'complete';
const defaultShortcuts:Record<ShortcutAction,string>={search:'F2',customer:'F3',quantity:'F4',new:'F5',discount:'F6',suspend:'F7',recover:'F8',price:'F9',complete:'F10'};
const shortcutNames:Record<ShortcutAction,string>={search:'Pesquisar produto',customer:'Selecionar cliente',quantity:'Alterar quantidade',new:'Nova venda',discount:'Desconto',suspend:'Suspender',recover:'Recuperar',price:'Consultar preço',complete:'Finalizar venda'};
const shortcutActions=Object.keys(defaultShortcuts) as ShortcutAction[];
const allowedShortcuts=['F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12'];
const initial:PosState={};
const toCents=(value:string):number|null=>{
  const normalized=value.trim().replace(',','.');
  if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(normalized))return null;
  const [whole,fraction='']=normalized.split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
};
const moneyInput=(cents:number)=>(Math.max(0,cents)/100).toFixed(2).replace('.',',');

export function SaleTerminal({companyId,branchId,operatorId,enabled,training='',resumeMissing,companyName,branchName,segment,commercial=false,operator,terminalLabel,manager,sessions,suspendedSales=[],recentSaleId,customers=[],sellers=[],initialCart=[],resumeId,initialDiscount=0,initialSurcharge=0,initialCustomer='',initialCustomerId='',initialSellerId='',assignedSellerId=null,local=false,demo=false}:{
  companyId:string;branchId:string;operatorId:string;enabled:boolean;training?:string;resumeMissing:boolean;companyName:string;branchName:string;segment:string;commercial?:boolean;operator:string;terminalLabel:string;manager:boolean;
  sessions:CashSession[];suspendedSales?:{id:string;total_cents:number;created_at:string}[];recentSaleId?:string;
  customers?:{id:string;name:string}[];sellers?:{id:string;code:string;name:string;active:boolean}[];initialCart?:CartItem[];resumeId?:string;initialDiscount?:number;initialSurcharge?:number;initialCustomer?:string;initialCustomerId?:string;initialSellerId?:string;assignedSellerId?:string|null;local?:boolean;demo?:boolean;
}){
  const router=useRouter();
  const [state,action,pending]=useActionState(saveSale,initial);
  const [key,setKey]=useState('');
  useEffect(()=>{queueMicrotask(()=>setKey(crypto.randomUUID()));},[]);
  const [sessionId,setSessionId]=useState(sessions.find(s=>s.status==='open')?.id??'');
  const [basket,setCart]=useState<CartItem[]>(initialCart);
  const cart=useMemo(()=>basket.map(item=>{
    const bulk=Number(item.wholesale_price_cents),min=Number(item.wholesale_from);
    const wholesale=min>0&&item.quantity>=min&&bulk>0&&bulk<=Number(item.sale_price_cents);
    return {...item,sale_price_cents:wholesale?bulk:Number(item.sale_price_cents),wholesale};
  }),[basket]);
  const [voucher,setVoucher]=useState('');
  const [query,setQuery]=useState('');
  const [collection,setCollection]=useState<{filter:'popular'|'bulk'|'similar';source?:string;name?:string}>();
  const [results,setResults]=useState<Product[]>([]);
  const [resultQuery,setResultQuery]=useState('');
  const [pendingCode,setPendingCode]=useState('');
  const [searchError,setSearchError]=useState('');
  const [discount,setDiscount]=useState(moneyInput(initialDiscount));
  const [surcharge,setSurcharge]=useState(moneyInput(initialSurcharge));
  const [holdCash,setHoldCash]=useState(false);
  const [customer,setCustomer]=useState(initialCustomer);
  const [customerQuery,setCustomerQuery]=useState('');
  const [matches,setMatches]=useState<{id:string;name:string}[]|null>(null);
  const [customerSearchError,setCustomerSearchError]=useState(false);
  const [customerId,setCustomerId]=useState(initialCustomerId);
  const [sellerId,setSellerId]=useState(initialSellerId);
  const [dueAt,setDueAt]=useState('');
  const [payments,setPayments]=useState<Payment[]>([{method:'cash',amount:''}]);
  const [authorization,authorize]=useState<{order:string;tender:TenderState}|null>(null);
  const [parts,setParts]=useState(1);
  const [tendered,setTendered]=useState('');
  const initialDisplay=!commercial&&(segment==='bakery'||segment==='grocery'||segment==='supermarket')?'express':'classic';
  const [display,setDisplay]=useState<'express'|'classic'|'touch'>(initialDisplay);
  const [customerExpanded,setCustomerExpanded]=useState(!!initialCustomerId);
  const [recentReceiptId,setRecentReceiptId]=useState<string|null>(null);
  const [appearance,setAppearance]=useState<ThemePreference>('light');
  const [clock,setClock]=useState<Date|null>(null);
  const [networkOnline,setNetworkOnline]=useState<boolean|null>(null);
  const [serverAvailable,setServerAvailable]=useState<boolean|null>(null);
  const [customerSnapshot,setCustomerSnapshot]=useState<CustomerSnapshot|null>(null);
  const [customerError,setCustomerError]=useState('');
  const [favorites,setFavorites]=useState<string[]>([]);
  const [favoriteOnly,setFavoriteOnly]=useState(false);
  const [priceCheck,setPriceCheck]=useState(false);
  const [activeResult,setActiveResult]=useState(0);
  const [shortcuts,setShortcuts]=useState(defaultShortcuts);
  const [shortcutError,setShortcutError]=useState('');
  const [fullscreen,setFullscreen]=useState(false);
  const [fullscreenError,setFullscreenError]=useState('');
  const posRef=useRef<HTMLElement>(null);
  const searchRef=useRef<HTMLInputElement>(null);
  const customerRef=useRef<HTMLInputElement>(null);
  const registeredCustomerRef=useRef<HTMLSelectElement>(null);
  const paymentRef=useRef<HTMLInputElement>(null);
  const tenderedRef=useRef<HTMLInputElement>(null);
  const quantityRef=useRef<HTMLInputElement>(null);
  const discountRef=useRef<HTMLInputElement>(null);
  const formRef=useRef<HTMLFormElement>(null);
  const suspendRef=useRef<HTMLButtonElement>(null);
  const completeRef=useRef<HTMLButtonElement>(null);
  const resumeRef=useRef<HTMLDetailsElement>(null);
  const base=`/app/${companyId}/${branchId}`;
  useEffect(()=>{
    queueMicrotask(()=>{setClock(new Date());setNetworkOnline(navigator.onLine);
      const savedDisplay=localStorage.getItem(`tr-pos-display:${companyId}`);
      setDisplay(commercial?'classic':savedDisplay==='touch'||savedDisplay==='classic'||savedDisplay==='express'?savedDisplay:initialDisplay);
      setAppearance(readThemePreference(operator,demo?'dark':'light'));
      try{const saved=JSON.parse(localStorage.getItem('tr-pos-shortcuts')??'null') as Record<string,unknown>|null;
        if(saved){const next={...defaultShortcuts};for(const action of shortcutActions){if(typeof saved[action]==='string'&&allowedShortcuts.includes(saved[action]))next[action]=saved[action];}
          if(new Set(Object.values(next)).size===shortcutActions.length)setShortcuts(next);}
      }catch{}
      try{const saved=JSON.parse(localStorage.getItem(`tr-pos-favorites:${companyId}:${branchId}`)??'[]');if(Array.isArray(saved))setFavorites(saved.filter((value):value is string=>typeof value==='string'));}catch{}
    });
    const timer=setInterval(()=>setClock(new Date()),1000);
    const onNetwork=()=>setNetworkOnline(navigator.onLine);
    window.addEventListener('online',onNetwork);window.addEventListener('offline',onNetwork);
    return()=>{clearInterval(timer);window.removeEventListener('online',onNetwork);window.removeEventListener('offline',onNetwork);};
  },[companyId,branchId,operator,demo,initialDisplay,commercial]);
  useEffect(()=>{const onTheme=()=>setAppearance(readThemePreference(operator,demo?'dark':'light'));window.addEventListener(themePreferenceEvent,onTheme);window.addEventListener('storage',onTheme);return()=>{window.removeEventListener(themePreferenceEvent,onTheme);window.removeEventListener('storage',onTheme);};},[operator,demo]);
  useEffect(()=>{const onFullscreen=()=>setFullscreen(document.fullscreenElement===posRef.current);document.addEventListener('fullscreenchange',onFullscreen);return()=>document.removeEventListener('fullscreenchange',onFullscreen);},[]);
  useEffect(()=>{if(!local)return;let active=true;
    const check=async()=>{try{const response=await fetch('/api/local/status',{cache:'no-store'});if(active)setServerAvailable(response.ok);}catch{if(active)setServerAvailable(false);}};
    void check();const timer=setInterval(check,15000);return()=>{active=false;clearInterval(timer);};
  },[local]);
  useEffect(()=>{if(!customerId){queueMicrotask(()=>{setCustomerSnapshot(null);setCustomerError('');});return;}
    if(!manager){queueMicrotask(()=>{setCustomerSnapshot(null);setCustomerError('Indicadores financeiros restritos à gestão.');});return;}
    const controller=new AbortController();const params=new URLSearchParams({company:companyId,branch:branchId,customer:customerId});
    void fetch(`/api/pos/customer?${params}`,{cache:'no-store',signal:controller.signal})
      .then(async response=>{if(!response.ok)throw new Error();return response.json() as Promise<{customer:CustomerSnapshot}>;})
      .then(result=>{setCustomerSnapshot(result.customer);setCustomerError('');})
      .catch(()=>{if(!controller.signal.aborted){setCustomerSnapshot(null);setCustomerError('Resumo financeiro indisponível.');}});
    return()=>controller.abort();
  },[companyId,branchId,customerId,manager]);
  useEffect(()=>{
    const term=customerQuery.trim();
    if(!term)return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const params=new URLSearchParams({company:companyId,branch:branchId,q:term});
        const response=await fetch(`/api/quotes/customers/search?${params}`,{cache:'no-store',signal:controller.signal});
        if(!response.ok)throw new Error();
        const result=await response.json() as {items:{id:string;name:string}[]};
        if(!controller.signal.aborted)setMatches(result.items);
      }catch{if(!controller.signal.aborted)setCustomerSearchError(true);}
    },180);
    return()=>{controller.abort();clearTimeout(timer);};
  },[companyId,branchId,customerQuery]);
  const filteredCustomers=customerQuery.trim()?matches??[]:customers;
  const customerOptions=customerId&&!filteredCustomers.some(option=>option.id===customerId)
    ?[{id:customerId,name:customer},...filteredCustomers]:filteredCustomers;
  useEffect(()=>{searchRef.current?.focus();},[]);
  const resetCart=useCallback(()=>{
    authorize(null);setParts(1);
    setVoucher('');setCart([]);setDiscount('0,00');setSurcharge('0,00');setCustomer('');setCustomerId('');
    setSellerId(assignedSellerId??'');setDueAt('');setPayments([{method:'cash',amount:''}]);
    setTendered('');setCollection(undefined);setPendingCode('');setQuery('');setCustomerExpanded(false);setPriceCheck(false);
    setCustomerQuery('');setMatches(null);setCustomerSearchError(false);
    setKey(crypto.randomUUID());searchRef.current?.focus();
  },[assignedSellerId]);
  const newSale=useCallback(()=>{
    if(pending||cart.length&&!window.confirm('Descartar o carrinho e iniciar nova venda?'))return;
    if(resumeId||resumeMissing)router.replace(`${base}/pos${commercial?'?commercial=1':''}`);
    else resetCart();
  },[pending,cart.length,resumeId,resumeMissing,router,base,commercial,resetCart]);
  useEffect(()=>{
    const onShortcut=(event:KeyboardEvent)=>{
      if(event.ctrlKey||event.metaKey||event.shiftKey||document.querySelector('dialog[open]'))return;
      if(event.altKey&&event.key.toLowerCase()==='n'){event.preventDefault();newSale();return;}
      if(event.altKey)return;
      const action:Record<ShortcutAction,()=>void>={
        search:()=>searchRef.current?.focus(),customer:()=>{setCustomerExpanded(true);requestAnimationFrame(()=>registeredCustomerRef.current?.focus());},
        quantity:()=>quantityRef.current?.focus(),new:newSale,
        discount:()=>discountRef.current?.focus(),
        suspend:()=>{if(!suspendRef.current?.disabled)formRef.current?.requestSubmit(suspendRef.current);},
        recover:()=>resumeRef.current?.setAttribute('open',''),
        price:()=>{setPendingCode('');setPriceCheck(true);searchRef.current?.focus();},
        complete:()=>{if(!completeRef.current?.disabled)formRef.current?.requestSubmit(completeRef.current);},
      };
      const chosen=shortcutActions.find(name=>shortcuts[name]===event.key);
      if(chosen){event.preventDefault();action[chosen]();}
    };
    window.addEventListener('keydown',onShortcut);
    return()=>window.removeEventListener('keydown',onShortcut);
  },[newSale,shortcuts]);
  useEffect(()=>{
    if(!state.saleId)return;
    if(resumeMissing&&state.message==='Venda registrada.'){
      router.replace(`${base}/pos/sales/${state.saleId}`);
      return;
    }
    queueMicrotask(()=>{
      setRecentReceiptId(state.message==='Venda suspensa.'?null:state.saleId!);
      resetCart();
    });
  },[state.saleId,state.message,resetCart,resumeMissing,router,base]);
  const filterProducts=(filter:'popular'|'bulk'|'similar',product?:Product)=>{
    setQuery('');setPendingCode('');setResults([]);setSearchError('');setFavoriteOnly(false);
    setCollection({filter,source:product?.id,name:product?.name});
  };
  const add=(product:Product)=>{
    const amount=product.scale_quantity??1;
    setCart(current=>{
      const exists=current.find(item=>item.id===product.id);
      return exists?current.map(item=>item.id===product.id?{...item,quantity:Number((item.quantity+amount).toFixed(4))}:item)
        :[...current,{...product,quantity:amount,discount:'0,00'}];
    });
    setCollection(undefined);setPendingCode('');setQuery('');setPriceCheck(false);searchRef.current?.focus();
  };
  // Scanners often send Enter before the debounced response arrives. Never
  // select a partial name from the previous results while waiting for a code.
  const receiveSearch=useEffectEvent((term:string,items:Product[]|null)=>{
    if(term!==query.trim())return;
    setPendingCode('');
    if(!items){setSearchError('Pesquisa indisponível.');return;}
    setResults(items);setResultQuery(term);setActiveResult(0);setSearchError('');
    if(term&&pendingCode===term&&!priceCheck){
      const exact=exactProductCode(items,term);
      if(exact)add(exact);
      else if(items.length)setSearchError('Confira os resultados e selecione o produto.');
    }
  });
  useEffect(()=>{
    const controller=new AbortController();
    const term=query.trim();
    const timer=setTimeout(async()=>{
      try{
        const params=new URLSearchParams({company:companyId,branch:branchId,q:term,page:'0'});
        if(!term&&collection){
          params.set('filter',collection.filter);
          if(collection.source)params.set('source',collection.source);
        }
        const response=await fetch(`/api/products/search?${params}`,{signal:controller.signal,cache:'no-store'});
        if(!response.ok)throw new Error();
        const body=await response.json() as {items:Product[]};
        if(!controller.signal.aborted)receiveSearch(term,body.items);
      }catch{if(!controller.signal.aborted)receiveSearch(term,null);}
    },term?180:0);
    return()=>{clearTimeout(timer);controller.abort();};
  },[companyId,branchId,query,collection]);
  const lineBases=useMemo(()=>cart.map(item=>lineAmountCents(item.quantity,item.sale_price_cents)??0),[cart]);
  const lineTotals=useMemo(()=>cart.map((item,index)=>
    Math.max(0,lineBases[index]-(toCents(item.discount)??0))),[cart,lineBases]);
  const rawSubtotal=lineBases.reduce((sum,value)=>sum+value,0);
  const lineDiscounts=rawSubtotal-lineTotals.reduce((sum,value)=>sum+value,0);
  const subtotal=lineTotals.reduce((sum,value)=>sum+value,0);
  const total=Math.max(0,subtotal-(toCents(discount)??0)+(toCents(surcharge)??0));
  const quantityTotal=cart.reduce((sum,item)=>sum+item.quantity,0);
  const paymentsPayload=payments.map(payment=>({
    method:payment.method,...(payment.method==='voucher'?{voucher_code:voucher.trim()}:{}),
    amount_cents:toCents(payment.amount|| (payments.length===1?moneyInput(total):''))??-1,
  }));
  const paymentTotal=paymentsPayload.reduce((sum,p)=>sum+Math.max(0,p.amount_cents),0);
  const cashPart=paymentsPayload.filter(payment=>payment.method==='cash').reduce((sum,p)=>sum+Math.max(0,p.amount_cents),0);
  const received=tendered.trim()===''?cashPart:(toCents(tendered)??-1);
  const validCart=cart.length>0&&cart.length<=100&&cart.every((item,index)=>{
    const rebate=toCents(item.discount);
    return item.quantity>0&&item.quantity<=999999&&lineAmountCents(item.quantity,item.sale_price_cents)!==null
      &&rebate!==null&&rebate<=lineBases[index];
  })&&toCents(discount)!==null&&toCents(surcharge)!==null&&Number(toCents(discount))<=subtotal
    &&Number.isSafeInteger(rawSubtotal)&&Number.isSafeInteger(total)&&total>0;
  const change=Math.max(0,received-cashPart);
  const openSessions=sessions.filter(session=>session.status==='open');
  const activeSessionId=openSessions.some(session=>session.id===sessionId)?sessionId:(openSessions[0]?.id??'');
  const selectedSession=openSessions.find(session=>session.id===activeSessionId);
  const fold=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
  const bakeryOrder=['pao frances','pao doce','bolo de milho','cafe','leite integral','refrigerante'];
  const visibleResults=results.filter(product=>!favoriteOnly||favorites.includes(product.id)).filter(product=>{
    if(!query.trim()||resultQuery===query.trim())return true;
    const needle=fold(query.trim());return [product.name,product.sku,product.internal_code,product.barcode,product.brand,product.category].some(value=>value&&fold(value).includes(needle));
  }).sort((a,b)=>{
    if(collection||segment!=='bakery'||display!=='express'||query.trim())return 0;
    const rank=(name:string)=>{const index=bakeryOrder.indexOf(fold(name));return index<0?bakeryOrder.length:index;};
    return rank(a.name)-rank(b.name);
  });
  const submitProductSearch=()=>{
    const term=query.trim();
    if(!term||priceCheck)return;
    const ready=resultQuery===term;
    const exact=exactProductCode(visibleResults,term);
    if(!ready&&!searchError){
      setPendingCode(term);
      return;
    }
    const chosen=exact??(ready&&!/^\d{8,}$/.test(term)?visibleResults[activeResult]:undefined);
    if(!chosen&&ready)setSearchError('Confira o código ou selecione o produto.');
    if(chosen)add(chosen);
  };
  const categories=['Todos',...new Set(results.map(product=>product.category).filter((value):value is string=>!!value))];
  const lockedCustomer=!!resumeId&&!!initialCustomerId;
  const lockedSeller=!!resumeId&&!!initialSellerId;
  const [priceConfirmed,setPriceConfirmed]=useState(false);
  const adjustments=cart.filter(item=>item.previousPrice!==undefined);
  const unavailable=cart.filter(item=>item.unavailable);
  const electronic=paymentsPayload.find(p=>['pix','debit_card','credit_card'].includes(p.method));
  const signature=JSON.stringify([key,activeSessionId,cart.map(p=>[p.id,p.quantity,p.discount,p.sale_price_cents,p.unit]),paymentsPayload,customerId,customer,sellerId,discount,surcharge,resumeId,parts]);
  const tender=authorization?.order===signature?authorization.tender:undefined;
  const usesVoucher=payments.some(p=>p.method==='voucher');
  const canRequest=(!usesVoucher||!!voucher.trim())&&!pendingCode&&unavailable.length===0&&(!adjustments.length||priceConfirmed)&&(!resumeMissing||!!state.saleId)&&!!activeSessionId&&validCart&&!pending&&!!key&&paymentsPayload.every(payment=>payment.amount_cents>0)&&paymentTotal===total&&received>=cashPart&&(!payments.some(payment=>payment.method==='on_account')||!!customerId&&!!dueAt);
  const completeAllowed=!holdCash&&canRequest&&(!electronic||(demo&&tender?.status==='approved'));
  const selectPayment=(method:Payment['method'])=>{
    setPayments([{method,amount:''}]);authorize(null);setParts(1);setTendered('');
  };
  const toggleFavorite=(id:string)=>setFavorites(current=>{const next=current.includes(id)?current.filter(value=>value!==id):[...current,id];localStorage.setItem(`tr-pos-favorites:${companyId}:${branchId}`,JSON.stringify(next));return next;});
  const photoFor=(product:Product)=>product.has_photo?productPhotoUrl(companyId,branchId,product.id):demo?demoProductPhoto(product.name):null;
  const setMode=(mode:'express'|'classic'|'touch')=>{setDisplay(mode);localStorage.setItem(`tr-pos-display:${companyId}`,mode);searchRef.current?.focus();};
  const setTheme=(next:ThemePreference)=>{setAppearance(next);saveThemePreference(next,operator);};
  const toggleFullscreen=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await posRef.current?.requestFullscreen();
      setFullscreenError('');
    }catch{setFullscreenError('Tela cheia indisponível neste navegador.');}
  };
  const updateShortcut=(action:ShortcutAction,key:string)=>{
    if(shortcutActions.some(name=>name!==action&&shortcuts[name]===key)){setShortcutError(`${key} já está atribuído a outra ação.`);return;}
    const next={...shortcuts,[action]:key};setShortcuts(next);localStorage.setItem('tr-pos-shortcuts',JSON.stringify(next));setShortcutError('');
  };
  const contingencyEligible=canRequest&&!cart.some(i=>i.wholesale)&&!resumeId&&!resumeMissing&&!dueAt&&payments.length===1
    &&payments[0].method==='cash'&&lineDiscounts===0&&toCents(discount)===0;
  const referenceMode=appearance==='dark'&&display==='classic';
  const closeMenu=<button type="button" className="tr-pos-menu-close" onClick={event=>{
    const target=event.currentTarget.closest('details');
    if(target){target.open=false;target.querySelector('summary')?.focus()}
  }}>Fechar</button>;
  const footerActions=<footer className="pos-footer" onKeyDown={event=>{if(event.key===`Escape`){const panel=event.currentTarget.querySelector<HTMLDetailsElement>("details[open]");if(panel){panel.open=false;panel.querySelector("summary")?.focus()}}}}><button type="button" className="pos-footer-complete" onClick={()=>{if(!completeRef.current?.disabled)formRef.current?.requestSubmit(completeRef.current);}} disabled={!completeAllowed}><Check size={24}/>Finalizar venda <kbd>{shortcuts.complete}</kbd></button><button type="button" onClick={newSale}><Plus size={21}/>Nova venda <kbd>{shortcuts.new}</kbd></button><button type="button" onClick={()=>{if(!suspendRef.current?.disabled)formRef.current?.requestSubmit(suspendRef.current);}} disabled={holdCash||!!electronic||usesVoucher||!!pendingCode||!activeSessionId||!validCart||pending||!key||!!resumeId||resumeMissing&&!state.saleId}><Pause size={21}/>Suspender <kbd>{shortcuts.suspend}</kbd></button><details ref={resumeRef}><summary><RotateCcw size={21}/>Recuperar <kbd>{shortcuts.recover}</kbd></summary><div>{suspendedSales.length?suspendedSales.map(sale=><Link href={`${base}/pos?resume=${sale.id}${display==='classic'?'&commercial=1':''}`} key={sale.id}
          onClick={event=>{if(cart.length&&!window.confirm('Descartar o carrinho atual e recuperar a venda?'))event.preventDefault();}}>{new Date(sale.created_at).toLocaleString('pt-BR')} · {formatMoney(sale.total_cents)}</Link>):<p>Nenhuma venda suspensa disponível.</p>}{closeMenu}</div></details><button type="button" onClick={()=>{setPendingCode('');setPriceCheck(true);searchRef.current?.focus();}}><Search size={21}/>Consultar preço <kbd>{shortcuts.price}</kbd></button>{recentSaleId?<Link className="pos-footer-receipt" href={`${base}/pos/sales/${recentSaleId}`}><ReceiptText size={21}/>Imprimir comprovante</Link>:<button type="button" disabled title="Disponível após concluir a venda"><ReceiptText size={21}/>Imprimir comprovante</button>}<details className="pos-shortcuts"><summary>Atalhos</summary><div>{closeMenu}{manager&&<QuickButton caption="Cadastro rápido"/>}{shortcutActions.map(name=><label key={name}>{shortcutNames[name]}<select value={shortcuts[name]} onChange={event=>updateShortcut(name,event.target.value)}>{allowedShortcuts.map(key=><option key={key} value={key}>{key}</option>)}</select></label>)}<button type="button" onClick={()=>{setShortcuts(defaultShortcuts);localStorage.setItem('tr-pos-shortcuts',JSON.stringify(defaultShortcuts));setShortcutError('');}}>Restaurar padrão</button>{shortcutError&&<p role="alert">{shortcutError}</p>}</div></details></footer>;
  return <section ref={posRef} className={`pos-experience ${appearance==='dark'?'pos-dark':''} ${appearance==='legacy'?'pos-legacy':''} ${display==='touch'?'pos-touch':display==='express'?'pos-express':'pos-classic-quick'} ${customerExpanded?'pos-customer-open':''} ${referenceMode?'pos-ref':''}`}>
    {display==='express'&&<header className="pos-express-topbar">
      <Link href={base} className="pos-express-brand" aria-label="TR Control · abrir painel"><Image src={appearance==='dark'?'/brand/tr-control-dark.svg':'/brand/tr-control-light.svg'} alt="TR Control" width={330} height={92} loading="eager"/></Link>
      <div className="pos-express-top-company"><Store size={31}/><span><strong>{companyName}</strong><small>{branchName}</small></span></div>
      <div className={`pos-express-top-cash ${selectedSession?'open':'closed'}`}><Wallet size={29}/><span><strong>{selectedSession?.register_name??'Caixa fechado'}</strong><small>{selectedSession?'ABERTO':'ABRIR CAIXA'}</small></span></div>
      <div className="pos-express-top-operator"><UserRound size={29}/><span><small>Operador</small><strong title={operator}>{operator}</strong></span></div>
      <time className="pos-express-top-time"><CalendarDays size={29}/><span><small>{clock?clock.toLocaleDateString('pt-BR',{weekday:'short',day:'2-digit',month:'short'}):'—'}</small><strong>{clock?clock.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):'—'}</strong></span></time>
      <div className={`pos-express-top-network ${networkOnline===false?'offline':''}`}>{networkOnline===false?<WifiOff size={29}/>:<Wifi size={29}/>}<strong>{networkOnline===false?'Sem rede':'Online'}</strong></div>
      <button type="button" className="pos-express-fullscreen" onClick={()=>void toggleFullscreen()} aria-label={fullscreen?'Sair da tela cheia':'Abrir PDV em tela cheia'}>{fullscreen?<Minimize2 size={20}/>:<Maximize2 size={20}/>}</button>
      <ThemeSelect theme={appearance} onChange={setTheme}/>
    </header>}
    <header className="pos-header"><div className="pos-header-top"><Link href={commercial?`${base}/commercial`:base} className="pos-brand" aria-label={commercial?'Voltar à central comercial':'Voltar ao dashboard'}><BrandMark size={40}/><span><strong>TR Control</strong><small>PDV SUPREME · TR DESIGN</small></span></Link>{referenceMode&&<Link href="/app/companies" className="pos-header-company"><span className="pos-header-company-icon">TR</span><span><strong>{companyName}</strong><small>{branchName}</small></span></Link>}<div className="pos-heading"><small>{commercial?'PDV COMERCIAL':'FRENTE DE CAIXA'}</small><strong>{resumeId?'Venda recuperada':'Venda em andamento'}</strong></div><div className="pos-states"><span className={serverAvailable===false?'danger':''}><i/>Servidor {local?serverAvailable===null?'verificando':serverAvailable?'local ativo':'indisponível':'da sessão'}</span><span><i/>Internet {networkOnline===false?'sem rede detectada':'não verificada'}</span></div>{referenceMode&&<div className="pos-header-operator"><strong title={`Operador: ${operator}`}>{operator}</strong><small title={`Vendedor: ${sellers.find(seller=>seller.id===sellerId)?.name??'Não atribuído'}`}>Vendedor: {sellers.find(seller=>seller.id===sellerId)?.name??'Não atribuído'}</small></div>}<time>{clock?clock.toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'—'}</time><button type="button" className="pos-fullscreen-toggle" onClick={()=>void toggleFullscreen()} aria-label={fullscreen?'Sair da tela cheia':'Abrir PDV em tela cheia'} aria-pressed={fullscreen} title={fullscreen?'Sair da tela cheia (Esc)':'Abrir PDV em tela cheia'}>{fullscreen?<Minimize2 size={18}/>:<Maximize2 size={18}/>}</button><ThemeSelect theme={appearance} onChange={setTheme}/></div><div className="pos-header-context"><span><small>EMPRESA / FILIAL</small><strong>{companyName} · {branchName}</strong></span><span><small>OPERADOR</small><strong>{operator}</strong></span><span><small>VENDEDOR</small><strong>{sellers.find(seller=>seller.id===sellerId)?.name??'Não atribuído'}</strong></span><span><small>CAIXA</small><strong>{selectedSession?.register_name??'Nenhum aberto'}</strong></span><span><small>TERMINAL</small><strong>{terminalLabel}</strong></span></div></header>
    {display==='express'&&<div className="pos-express-context"><div><strong>{companyName}</strong><small>{branchName}</small></div><div className={selectedSession?'open':'closed'}><Wallet size={24}/><span><strong>{selectedSession?.register_name??'Caixa fechado'}</strong><small>{selectedSession?'ABERTO':'Abra um caixa para vender'}</small></span></div><div><UserRound size={24}/><span><small>Operador</small><strong>{operator}</strong></span></div><div className={networkOnline===false?'offline':''}>{networkOnline===false?<WifiOff size={24}/>:<Wifi size={24}/>}<strong>{networkOnline===false?'Sem internet':'Rede disponível'}</strong></div></div>}
    {fullscreenError&&<p className="pos-fullscreen-error" role="alert">{fullscreenError}</p>}
    {display==='express'&&<aside className="pos-express-nav" aria-label="Navegação do PDV Express"><nav>
      <Link className="active" href={`${base}/pos`}><ShoppingBag size={26}/>PDV</Link>
      <Link href={`${base}/products`}><Package size={26}/>Produtos</Link>
      <a href="#historico"><ReceiptText size={26}/>Vendas</a>
      <Link href={`${base}/stock`}><Warehouse size={26}/>Estoque</Link>
      <Link href={`${base}/reports`}><BarChart3 size={26}/>Relatórios</Link>
      <details><summary>Mais opções</summary>{manager&&<QuickButton caption="Cadastro rápido"/>}<button type="button" onClick={()=>setCustomerExpanded(value=>!value)}>Cliente e vendedor</button><button type="button" onClick={()=>setMode('classic')}>PDV Comercial</button><button type="button" onClick={()=>setMode('touch')}>PDV Touch</button><Link href={`${base}/quotes`}>Orçamentos</Link><Link href={`${base}/orders`}>Pedidos</Link><Link href={`${base}/customers`}>Clientes</Link><Link href={`${base}/finance`}>Financeiro</Link></details>
    </nav><div className="pos-express-nav-bottom"><form action={signOut}><button type="submit"><LogOut size={24}/>Sair</button></form><strong>TR DESIGN</strong></div></aside>}
    <aside className="pos-side" aria-label="Navegação do PDV"><nav><Link className="active" href={`${base}/pos`}><ShoppingBag size={21}/>PDV</Link><a href="#historico"><ReceiptText size={21}/>Vendas</a><Link href={`${base}/quotes`}><ReceiptText size={21}/>Orçamentos</Link><Link href={`${base}/orders`}><Package size={21}/>Pedidos</Link><Link href={`${base}/customers`}><UsersRound size={21}/>Clientes</Link><Link href={`${base}/products`}><Package size={21}/>Produtos</Link><Link href={`${base}/stock`}><Warehouse size={21}/>Estoque</Link><Link href={`${base}/finance`}><HandCoins size={21}/>Financeiro</Link><Link href={`${base}/reports`}><BarChart3 size={21}/>Relatórios</Link></nav><div className="pos-side-signature"><BrandMark size={31}/><strong>TR DESIGN</strong><small>Soluções em Tecnologia</small></div></aside>
    {referenceMode&&<><div className="pos-reference-hero"><div className="pos-reference-title"><span><ShoppingBag size={27}/></span><div><strong>Vendedor Interno – Venda</strong><small>Venda, orçamento e entrega em um só lugar</small></div></div><div className="pos-reference-shortcuts"><button type="button" onClick={()=>searchRef.current?.focus()}><b>{shortcuts.search}</b> Produto</button><button type="button" onClick={()=>registeredCustomerRef.current?.focus()}><b>{shortcuts.customer}</b> Cliente</button><button type="button" onClick={()=>discountRef.current?.focus()}><b>{shortcuts.discount}</b> Desconto</button><button type="button" onClick={newSale}><b>{shortcuts.new}</b> Nova venda</button><Link href={`${base}/quotes`}><b>↗</b> Orçamento</Link><button type="button" disabled={!completeAllowed} onClick={()=>{if(!completeRef.current?.disabled)formRef.current?.requestSubmit(completeRef.current);}}><b>{shortcuts.complete}</b> Finalizar</button></div></div><nav className="pos-reference-steps" aria-label="Seções da venda"><a href="#pos-identification"><UserRound size={20}/>Identificação</a><a className="active" href="#pos-products"><ShoppingBag size={20}/>Produtos</a><a href="#pos-finance"><CreditCard size={20}/>Financeiro</a><a href="#pos-finalize"><Check size={20}/>Finalização</a></nav></>}
    <div className="pos-toolbar"><div className="pos-view-toggle"><button type="button" className={display==='express'?'active':''} onClick={()=>setMode('express')}><ShoppingBag size={17}/> Express</button><button type="button" className={display==='classic'?'active':''} onClick={()=>setMode('classic')}><List size={17}/> Comercial</button><button type="button" className={display==='touch'?'active':''} onClick={()=>setMode('touch')}><LayoutGrid size={17}/> Touch</button></div><div>{display==='express'&&<button type="button" className="pos-express-customer-toggle" aria-expanded={customerExpanded} onClick={()=>setCustomerExpanded(value=>!value)}><UserRound size={16}/>{customerId?'Cliente selecionado':'Identificar cliente'}</button>}<span><ShieldCheck size={15}/> Comprovante não fiscal</span><Link href={`${base}/pos/mobile`}><ShoppingBag size={16}/> PDV Móvel</Link><Link href={base}><ArrowLeft size={16}/> Dashboard</Link></div></div>
    <div className="pos-identification-panel">
      {(demo||companyName.toUpperCase().startsWith('DEMONSTRAÇÃO'))&&<div className="pos-demo-banner">AMBIENTE DE DEMONSTRAÇÃO · Use somente dados sintéticos</div>}
      {lockedCustomer&&<div role="status" className="pos-resume-notice">
        Cliente da venda suspensa: <strong>{initialCustomer}</strong>. Para trocar de cliente, inicie uma nova venda.
      </div>}
      {unavailable.length>0&&<div role="alert" className="pos-resume-notice">
        Produto inativo ou com unidade alterada. Remova do carrinho: {unavailable.map(item=>item.name).join(', ')}.
      </div>}
      {adjustments.length>0&&!priceConfirmed&&<div role="alert" className="pos-resume-notice">
        <strong>Os preços mudaram desde a suspensão.</strong>
        <ul>{adjustments.map(item=><li key={item.id}>{item.name} · {formatMoney(item.previousPrice)} → {formatMoney(item.sale_price_cents)}</li>)}</ul>
        <button type="button" onClick={()=>setPriceConfirmed(true)}>Confirmar preços e total de {formatMoney(total)}</button>
      </div>}
      {resumeMissing&&!state.saleId&&<p role="alert" className="pos-payment-alert">Esta venda não está disponível para retomada. <button type="button" className="underline" onClick={newSale}>Iniciar nova venda</button></p>}
      {state.message==='Venda suspensa.'&&cart.length===0&&<div role="status" className="pos-sale-success">Venda suspensa. Use Recuperar para continuar.</div>}
      {recentReceiptId&&<div className="pos-sale-success" role="status"><Check size={19}/><strong>Venda registrada. Pronto para a próxima.</strong><Link href={`${base}/pos/sales/${recentReceiptId}`}>Abrir comprovante não fiscal</Link><button type="button" onClick={()=>setRecentReceiptId(null)} aria-label="Dispensar aviso">×</button></div>}
      <div className="pos-customer" id="pos-identification"><div className="pos-customer-choice"><span><UserRound size={24}/></span><input type="search" aria-label="Pesquisar cliente por nome" disabled={lockedCustomer} placeholder="Buscar cliente" maxLength={120}
        value={customerQuery} onChange={event=>{setCustomerQuery(event.target.value);setMatches(null);setCustomerSearchError(false);}}
        className="w-1/3 min-w-0 rounded-md border border-current/25 bg-transparent px-2 py-2 text-xs"/>
        <label><small>CLIENTE · {shortcuts.customer}</small><select ref={registeredCustomerRef} disabled={lockedCustomer} value={customerId} onChange={event=>{setCustomerId(event.target.value);const chosen=customerOptions.find(item=>item.id===event.target.value);setCustomer(chosen?.name??'');}}><option value="">Consumidor não identificado</option>{customerSearchError&&<option disabled>Busca indisponível</option>}
          {customerQuery.trim()&&matches?.length===0&&<option disabled>Nenhum resultado</option>}
          {customerOptions.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>{referenceMode&&<><label className="pos-reference-seller"><UserRound size={22}/><span><small>Vendedor</small><select disabled={lockedSeller||Boolean(assignedSellerId&&!manager)} value={sellerId} onChange={event=>setSellerId(event.target.value)} aria-label="Vendedor da venda"><option value="">Sem vendedor atribuído</option>{sellers.filter(seller=>seller.active||seller.id===sellerId).map(seller=><option key={seller.id} value={seller.id}>{seller.code} · {seller.name}{seller.active?'':' (inativo)'}</option>)}</select></span></label><div className="pos-reference-price"><ReceiptText size={22}/><span><small>Tabela de preço</small><strong>{customerSnapshot?.price_table??'Padrão'}</strong></span></div></>}<div className="pos-customer-metrics">{customerId?<><span><small>Crédito disponível</small><strong>{customerSnapshot?formatMoney(customerSnapshot.credit_available_cents):'—'}</strong></span><span className={customerSnapshot?.overdue_cents?'danger':''}><small>Em atraso</small><strong>{customerSnapshot?formatMoney(customerSnapshot.overdue_cents):'—'}</strong></span><span><small>Saldo devedor</small><strong>{customerSnapshot?formatMoney(customerSnapshot.debt_cents):'—'}</strong></span><span><small>Última compra</small><strong>{customerSnapshot?.last_purchase?new Date(customerSnapshot.last_purchase).toLocaleDateString('pt-BR'):'—'}</strong></span><span><small>Tabela de preços</small><strong>{customerSnapshot?.price_table??'Padrão'}</strong></span><Link href={`${base}/customers/${customerId}`}>Histórico →</Link></>:<p>Selecione um cliente para consultar crédito e histórico conforme as permissões.</p>}{customerError&&<em>{customerError}</em>}</div></div>
      <label className="pos-seller"><UserRound size={18}/><span>Vendedor</span><select disabled={lockedSeller||Boolean(assignedSellerId&&!manager)} value={sellerId} onChange={event=>setSellerId(event.target.value)} aria-label="Vendedor da venda"><option value="">Sem vendedor atribuído</option>{sellers.filter(seller=>seller.active||seller.id===sellerId).map(seller=><option key={seller.id} value={seller.id}>{seller.code} · {seller.name}{seller.active?'':' (inativo)'}</option>)}</select></label>
    </div>
    <div className="pos-main-grid">
      <div className="pos-left-stack"><div className="pos-work-area" id="pos-products">
        {display==='express'&&<div className="pos-express-title"><ShoppingBag size={30}/><h1>Venda Rápida</h1>
          <button type="button" className="ml-auto rounded-lg border px-3 py-2 text-sm font-semibold" onClick={()=>setMode('classic')}>PDV Comercial</button></div>}
        {(display!=='express'||openSessions.length!==1)&&<label className="pos-session-select">Caixa aberto<select value={activeSessionId} onChange={event=>setSessionId(event.target.value)}><option value="">Selecione um caixa</option>{openSessions.map(session=><option key={session.id} value={session.id}>{session.register_name}</option>)}</select></label>}
        <label className="pos-search"><Barcode size={22}/><input ref={searchRef} value={query} onChange={event=>{
          setPendingCode('');setSearchError('');setActiveResult(0);setCollection(undefined);setQuery(event.target.value);setFavoriteOnly(false);
        }} onKeyDown={event=>{
          if(event.key==='ArrowDown'){event.preventDefault();setActiveResult(value=>Math.max(0,Math.min(value+1,9,visibleResults.length-1)));}
          if(event.key==='ArrowUp'){event.preventDefault();setActiveResult(value=>Math.max(value-1,0));}
          if(event.key==='Enter'){event.preventDefault();if(!event.repeat)submitProductSearch();}
        }} aria-label="Pesquisar produto, código ou código de barras" placeholder={display==='express'?'Digite o produto, código ou leia o código de barras...':'Nome, prefixo, código, barras, marca ou categoria'}/><kbd>{shortcuts.search}</kbd><Search size={19}/></label>
        <div className="tr-pos-filter">
          <CodePhoto label="Ler por foto" onRead={value=>{
            const term=value.trim();
            if(!term||term.length>120){setSearchError('Use a foto de um código de produto.');return}
            setCollection(undefined);setFavoriteOnly(false);setSearchError('');setActiveResult(0);
            if(term===query.trim()&&resultQuery===term){
              const match=exactProductCode(results,term);if(match&&!priceCheck)add(match);
              else setSearchError('Confira o código e selecione o produto.');
            }else{setQuery(term);setPendingCode(term)}
          }}/>
          {display==='express'&&<button type="button" aria-controls="pos-identification" aria-expanded={customerExpanded}
            aria-pressed={customerExpanded||!!sellerId||!!customerId}
            onClick={()=>setCustomerExpanded(v=>!v)}><UserRound size={17}/>Cliente e vendedor
            {sellerId&&<span className="tr-seller-tag">{sellers.find(s=>s.id===sellerId)?.name}</span>}
          </button>}
          {collection&&<button type="button" onClick={()=>setCollection(undefined)}>Todos ×</button>}
          <button type="button" aria-pressed={collection?.filter==='popular'} onClick={()=>filterProducts('popular')}>Mais vendidos</button>
          <button type="button" aria-pressed={collection?.filter==='bulk'} onClick={()=>filterProducts('bulk')}>Atacado</button>
          {query&&visibleResults[activeResult]&&<button type="button" onClick={()=>filterProducts('similar',visibleResults[activeResult])}>Similares e grade</button>}
        </div>
        {collection&&<p className="tr-collection-info" role="status">{collection.filter==='similar'?'Alternativas para '+collection.name:collection.filter==='popular'?'Mais vendidos nos últimos 30 dias':'Produtos com preço por quantidade'}
          {results.length===0?' · Sem itens para exibir':''}</p>}
        {pendingCode&&<p role="status" className="mt-2 text-xs">Conferindo o código do produto…</p>}
        {searchError&&<p role="alert" className="mt-2 text-xs text-[#b42318]">{searchError}</p>}
        {priceCheck&&<p className="pos-price-note">Consulta de preço ativa. Para incluir um produto, use o botão Adicionar.</p>}
        {(query||collection)&&<div className="pos-results" role="listbox" aria-label="Resultados de produtos">{visibleResults.slice(0,10).map((product,index)=><div key={product.id} className={activeResult===index?'selected':''} role="option" aria-selected={activeResult===index}><span className="pos-result-photo">{photoFor(product)?<Image unoptimized src={photoFor(product)!} width={48} height={48} alt=""/>:<Package size={23}/>}</span><button type="button" onClick={()=>priceCheck?setActiveResult(index):add(product)}><strong>{product.name}</strong><small>{product.sku??product.internal_code??product.barcode??'Sem código'} · {product.brand??product.category??'Catálogo'} · Estoque {product.stock??0} {product.unit}{product.scale_quantity?' · '+product.scale_quantity.toLocaleString('pt-BR')+' kg':''}{product.wholesale_from?' · '+formatMoney(product.wholesale_price_cents)+' a partir de '+Number(product.wholesale_from):''}</small></button><strong>{formatMoney(product.sale_price_cents)}</strong>{priceCheck&&<button type="button" onClick={()=>add(product)}>Adicionar</button>}</div>)}{!visibleResults.length&&!pendingCode&&resultQuery===query.trim()&&<p>Nenhum produto encontrado nesta filial.</p>}</div>}
        {(display==='classic'||display==='express')&&<div className="pos-classic-discovery"><div className="pos-classic-categories"><button type="button" className={!query&&!favoriteOnly?'active':''} onClick={()=>{setCollection(undefined);setPendingCode('');setQuery('');setFavoriteOnly(false);}}>Todos</button><button type="button" className={favoriteOnly?'active':''} onClick={()=>{setCollection(undefined);setFavoriteOnly(value=>!value)}}><Star size={16}/> Favoritos</button></div><div className="pos-classic-featured"><div>{visibleResults.slice(0,8).map((product,index)=><div className="pos-quick-tile" key={product.id}><button type="button" className="pos-quick-favorite" onClick={()=>toggleFavorite(product.id)} aria-label={favorites.includes(product.id)?`Remover ${product.name} dos favoritos`:`Favoritar ${product.name}`}><Star size={17} fill={favorites.includes(product.id)?'currentColor':'none'}/></button><button type="button" className="pos-quick-product" onClick={()=>add(product)}>{photoFor(product)?<Image unoptimized src={photoFor(product)!} width={160} height={112} alt="" className="pos-feature-photo" loading={index===0?"eager":"lazy"}/>:<span className="pos-feature-icon">{fold(product.name).includes('cafe')?<Coffee size={43}/>:fold(product.name).includes('leite')?<Milk size={43}/>:fold(product.name).includes('agua')?<Droplets size={43}/>:<Package size={43}/>}</span>}<strong>{product.name}</strong><small>{display==='express'?`(${product.unit.toLowerCase()})`:`Cód. ${product.sku??product.internal_code??'—'}`}</small><b>{formatMoney(product.sale_price_cents)}</b><em>Estoque: {product.stock??0} {product.unit}</em></button></div>)}</div>{favoriteOnly&&!visibleResults.length&&<p>Marque produtos na estrela para exibir seus favoritos.</p>}</div></div>}
        {display==='express'&&<button type="button" className="pos-express-all-products" onClick={()=>setMode('touch')}><LayoutGrid size={22}/>Ver todos os produtos</button>}
        {display==='touch'&&<div className="pos-touch-catalog"><div className="pos-categories"><button type="button" className={favoriteOnly?'active':''} onClick={()=>setFavoriteOnly(!favoriteOnly)}><Star size={16}/> Favoritos</button>{categories.map(name=><button type="button" key={name} className={!favoriteOnly&&name==='Todos'?'active':''} onClick={()=>{setPendingCode('');setFavoriteOnly(false);setQuery(name==='Todos'?'':name);}}>{name}</button>)}</div><div className="pos-product-grid">{visibleResults.slice(0,12).map(product=><div key={product.id} className="pos-product-tile"><button type="button" className="pos-favorite" aria-label={favorites.includes(product.id)?`Remover ${product.name} dos favoritos`:`Favoritar ${product.name}`} onClick={()=>toggleFavorite(product.id)}><Star size={17} fill={favorites.includes(product.id)?'currentColor':'none'}/></button><button type="button" onClick={()=>add(product)}>{photoFor(product)?<Image unoptimized src={photoFor(product)!} width={144} height={100} alt="" className="pos-touch-photo"/>:<span>{product.name.slice(0,2).toUpperCase()}</span>}<small>{product.sku??product.internal_code??'—'}</small><strong>{product.name}</strong><b>{formatMoney(product.sale_price_cents)}</b><em>Estoque: {product.stock??0} {product.unit}</em></button></div>)}</div>{favoriteOnly&&!visibleResults.length&&<p>Pesquise produtos e toque na estrela para marcar favoritos desta filial.</p>}</div>}
      </div><div className="pos-cart"><div className="pos-cart-title"><div><small>{display==='express'?'CARRINHO':'ITENS DA VENDA'}</small><h2>{display==='express'?'Itens da Venda':'Carrinho'} <span>{cart.length} {cart.length===1?'produto':'produtos'}</span></h2></div><button type="button" onClick={newSale}>{display==='express'?<Trash2 size={16}/>:<Plus size={16}/>} {display==='express'?'Limpar':'Nova venda'} <kbd>{shortcuts.new}</kbd></button></div>
        {display!=='express'&&<div className="pos-cart-head"><span>Código</span><span>Produto</span><span>Qtde</span><span>Estoque</span><span>Unitário</span><span>Desc.</span><span>Subtotal</span><span></span></div>}
        {cart.length?cart.map((item,index)=>{
          const step=/^(KG|L)$/i.test(item.unit)?0.1:1;
          const setQuantity=(quantity:number)=>setCart(current=>current.map(p=>p.id===item.id?{...p,quantity:Math.round(Math.max(step===1?1:0.001,quantity)*10000)/10000}:p));
          return display==='express'?<div key={item.id} className="pos-express-cart-row">
            <span className="pos-express-item-number">{index+1}</span>
            <div className="pos-express-item-name"><strong>{item.name}{item.wholesale?' · Atacado':''}</strong><small>{item.quantity.toLocaleString('pt-BR',{maximumFractionDigits:4})} {item.unit} × {formatMoney(item.sale_price_cents)}</small></div>
            <div className="pos-express-quantity"><button type="button" aria-label={`Diminuir quantidade de ${item.name}`} onClick={()=>setQuantity(item.quantity-step)}><Minus size={19}/></button><input ref={index===0?quantityRef:undefined} aria-label={`Quantidade de ${item.name}`} type="number" min="0.0001" step="0.0001" value={item.quantity} onChange={event=>setQuantity(Number(event.target.value))}/><button type="button" aria-label={`Aumentar quantidade de ${item.name}`} onClick={()=>setQuantity(item.quantity+step)}><Plus size={19}/></button></div>
            <strong className="pos-express-line-total">{formatMoney(lineTotals[index])}</strong>
            <button type="button" className="pos-express-remove" aria-label={`Remover ${item.name}`} onClick={()=>setCart(current=>current.filter(p=>p.id!==item.id))}><Trash2 size={20}/></button>
          </div>:<div key={item.id} className="pos-cart-row"><span className="pos-code">{item.sku??item.internal_code??item.barcode??'—'}</span><span className="pos-item"><strong>{item.name}{item.wholesale?' · Atacado':''}</strong><small>{item.brand??item.category??item.unit}</small></span><label><small>Qtde</small><input ref={index===0?quantityRef:undefined} aria-label={`Quantidade de ${item.name}`} type="number" min="0.0001" step="0.0001" value={item.quantity} onChange={event=>setQuantity(Number(event.target.value))}/></label><span className="pos-stock">{item.stock===undefined?'—':item.stock} {item.unit}</span><span>{formatMoney(item.sale_price_cents)}</span><label><small>Desc.</small><input aria-label={`Desconto de ${item.name}`} inputMode="decimal" value={item.discount} onChange={event=>setCart(current=>current.map(p=>p.id===item.id?{...p,discount:event.target.value}:p))}/></label><strong>{formatMoney(lineTotals[index])}</strong><button type="button" aria-label={`Remover ${item.name}`} onClick={()=>setCart(current=>current.filter(p=>p.id!==item.id))}><Trash2 size={16}/></button></div>;
        }):<div className="pos-cart-empty"><ShoppingBag size={30}/><strong>A venda começa aqui</strong><p>Digite um código, use o leitor ou selecione um produto.</p></div>}
        <div className="pos-cart-foot"><span><ShoppingBag size={18}/> {cart.length} {cart.length===1?'item':'itens'} · {quantityTotal.toLocaleString('pt-BR',{maximumFractionDigits:4})} unidades</span><div><button type="button" onClick={()=>quantityRef.current?.focus()}>Quantidade · {shortcuts.quantity}</button><button type="button" onClick={()=>discountRef.current?.focus()}>Desconto · {shortcuts.discount}</button><button type="button" onClick={()=>{setPendingCode('');setPriceCheck(true);searchRef.current?.focus();}}>Preço · {shortcuts.price}</button></div></div></div>
      {referenceMode&&footerActions}</div><div className="pos-right-stack"><form ref={formRef} action={action} onSubmit={event=>{if(holdCash)event.preventDefault()}} className="pos-checkout">
        <input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/>
        <input type="hidden" name="session_id" value={activeSessionId}/><input type="hidden" name="request_key" value={key}/>
        <input type="hidden" name="customer_id" value={customerId}/>
        <input type="hidden" name="seller_id" value={sellerId}/>
        <input type="hidden" name="resume_id" value={resumeId??''}/>
        <input type="hidden" name="items" value={JSON.stringify(cart.map(item=>({product_id:item.id,quantity:item.quantity,...(item.wholesale?{price_basis:'wholesale'}:{}),unit_price_cents:Number(item.sale_price_cents),unit:item.unit,discount_cents:toCents(item.discount)??-1})))}/>
        <input type="hidden" name="payments" value={JSON.stringify(paymentsPayload)}/>
        <div className="pos-total-card"><small>RESUMO DA VENDA</small><div><span>Subtotal</span><strong>{formatMoney(rawSubtotal)}</strong></div><div><span>Descontos</span><strong>- {formatMoney(lineDiscounts+(toCents(discount)??0))}</strong></div><div><span>Acréscimos</span><strong>{formatMoney(toCents(surcharge)??0)}</strong></div><div><span>Quantidade</span><strong>{quantityTotal.toLocaleString('pt-BR',{maximumFractionDigits:4})}</strong></div>{display==='express'&&<div className="pos-express-totals-meta"><span><ShoppingBag size={21}/>Itens: <strong>{cart.length}</strong></span><span><Package size={21}/>Qtd.: <strong>{quantityTotal.toLocaleString('pt-BR',{maximumFractionDigits:4})}</strong></span></div>}<div className="pos-total"><span>TOTAL DA VENDA</span><strong>{formatMoney(total)}</strong></div></div>
        <div className="pos-adjustments"><label>Desconto total<input ref={discountRef} name="discount" value={discount} onChange={event=>setDiscount(event.target.value)} inputMode="decimal" aria-label="Desconto total da venda em reais"/></label><label>Acréscimo<input name="surcharge" value={surcharge} onChange={event=>setSurcharge(event.target.value)} inputMode="decimal" aria-label="Acréscimo da venda em reais"/></label></div>
        <div className="pos-payment" id="pos-finance"><h2>Pagamento</h2><div className={demo?"pos-payment-buttons tr-methods":"pos-payment-buttons"}><button type="button" className={payments.length===1&&payments[0].method==='cash'?'active':''} onClick={()=>{setPayments([{method:'cash',amount:''}]);requestAnimationFrame(()=>tenderedRef.current?.focus());}}><span className="pos-pay-symbol cash"><HandCoins size={22}/></span>Dinheiro</button>{(['pix','credit_card','debit_card'] as const).map(method=><button key={method} type="button" className={payments.length===1&&payments[0].method===method?'active':''} disabled={!demo} title={demo?'Simular sem cobrança':'Exige confirmação do provedor'} aria-label={paymentNames[method]+(demo?' de teste':' indisponível')} onClick={()=>selectPayment(method)}><span className={`pos-pay-symbol ${method.split('_')[0]}`}>{method==='pix'?<ScanQrCode size={22}/>:<CreditCard size={22}/>}</span>{method==='pix'?'Pix':method==='credit_card'?'Crédito':'Débito'}</button>)}<button type="button" className={payments.length===1&&payments[0].method==='on_account'?'active':''} onClick={()=>{setPayments([{method:'on_account',amount:''}]);setCustomerExpanded(true);requestAnimationFrame(()=>registeredCustomerRef.current?.focus());}}><span className="pos-pay-symbol account"><ReceiptText size={22}/></span>A prazo</button><button type="button" className={payments.length>1?'active':''} onClick={()=>{setPayments([{method:'cash',amount:''},{method:demo?'pix':'on_account',amount:''}]);authorize(null);setParts(1);setTendered('');if(!demo)setCustomerExpanded(true);}}><span className="pos-pay-symbol mixed"><Wallet size={22}/></span>{display==='express'?'Pagamento Misto':'Misto'}</button></div>
          <label className="pos-name-input">Nome para venda sem cadastro<input ref={customerRef} name="customer_name" value={customer} onChange={event=>setCustomer(event.target.value)} disabled={!!customerId} maxLength={160} placeholder="Opcional para dinheiro"/></label>
          <div className="tr-voucher-tools">
            <button type="button" onClick={()=>selectPayment('voucher')}>Usar vale-troca</button>
            <button type="button" onClick={()=>{authorize(null);setPayments([{method:'cash',amount:''},{method:'voucher',amount:''}]);}}>Vale e dinheiro</button>
            {usesVoucher&&<input required aria-label="Código do vale" placeholder="Cole o código do vale-troca" value={voucher} onChange={e=>setVoucher(e.target.value)}/>}
          </div>
          {demo&&payments.length>1&&<label className="tr-mixed">Complementar dinheiro com
            <select value={payments[1].method} onChange={event=>{
              const method=event.target.value as Payment['method'];
              authorize(null);setParts(1);setPayments([payments[0],{...payments[1],method}]);if(method==='on_account')setCustomerExpanded(true);
            }}>{(['pix','credit_card','debit_card','on_account','voucher'] as const).map(m=><option key={m} value={m}>{paymentNames[m]}</option>)}</select>
          </label>}
          {payments.map((payment,index)=><label key={index} className="pos-amount-input">{paymentNames[payment.method]} na venda (R$)<input ref={index===0?paymentRef:undefined} aria-label={`Valor do pagamento ${index+1}`} value={payment.amount} onChange={event=>setPayments(current=>current.map((p,i)=>i===index?{...p,amount:event.target.value}:p))} placeholder={payments.length===1?moneyInput(total):'0,00'} inputMode="decimal"/></label>)}
          {demo&&electronic&&<>
            <input type="hidden" name="tender_id" value={tender?.id??''}/>
            <DemoTender method={electronic.method} amount={electronic.amount_cents} ready={!holdCash&&canRequest} referenceKey={signature}
              tender={tender} onChange={authorize} installments={parts} setParts={setParts}/>
          </>}
          {cashPart>0&&<label className="pos-amount-input">Dinheiro recebido do cliente (R$)<input ref={tenderedRef} value={tendered} onChange={event=>setTendered(event.target.value)} placeholder={moneyInput(cashPart)} inputMode="decimal" aria-label="Dinheiro recebido do cliente"/></label>}
          {payments.some(p=>p.method==='on_account')&&<label className="pos-amount-input">Vencimento da venda a prazo<input type="date" name="due_at" required value={dueAt} onChange={event=>setDueAt(event.target.value)}/></label>}
          <div className="pos-received"><span><small>Valor registrado</small><strong>{formatMoney(paymentTotal)}</strong></span><span><small>Troco informativo</small><strong>{formatMoney(change)}</strong></span></div>
          {display==='touch'&&<div className="pos-keypad" aria-label="Teclado para valor recebido">{['1','2','3','4','5','6','7','8','9','0','00','⌫'].map(digit=><button type="button" key={digit} onClick={()=>setTendered(current=>{const raw=current.replace(/\D/g,'');const next=digit==='⌫'?raw.slice(0,-1):raw+digit;return moneyInput(Number(next||0));})}>{digit}</button>)}</div>}
          {payments.some(p=>p.method==='on_account')&&!customerId&&<p className="pos-payment-alert">Venda a prazo exige cliente cadastrado.</p>}
          {tendered&&received<cashPart&&<p className="pos-payment-alert">Dinheiro recebido menor que o valor da venda em dinheiro.</p>}
        </div>
        {cart.length>0&&!validCart&&<p role="alert" className="pos-payment-alert">Confira as quantidades e os descontos. O total deve ser positivo.</p>}
        {state.error&&<p role="alert" className="pos-payment-alert">{state.error}</p>}
        <div className="pos-checkout-actions" id="pos-finalize"><button ref={suspendRef} name="mode" value="suspend" disabled={holdCash||!!electronic||usesVoucher||!!pendingCode||!activeSessionId||!validCart||pending||!key||!!resumeId||resumeMissing&&!state.saleId}><Pause size={17}/> Suspender <kbd>{shortcuts.suspend}</kbd></button><button ref={completeRef} name="mode" value="complete" disabled={!completeAllowed}><Check size={19}/>{pending?'Registrando...':'Finalizar venda'} <kbd>{shortcuts.complete}</kbd></button></div>
        {(enabled||training)&&<div className="tr-cash-contingency" style={{gridColumn:'1/-1',order:5}}>
          <OfflineCashSale key={training+operatorId+branchId} enabled={enabled||!!training} training={training} hold={setHoldCash} companyId={companyId} branchId={branchId} operatorId={operatorId}
            sessionId={activeSessionId} requestKey={key} eligible={contingencyEligible}
            items={cart.map(item=>({product_id:item.id,name:item.name,unit:item.unit,quantity:item.quantity,
              unit_price_cents:Number(item.sale_price_cents),discount_cents:toCents(item.discount)??0}))}
            totalCents={total} discountCents={toCents(discount)??0} surchargeCents={toCents(surcharge)??0}
            sellerId={sellerId||null} customerId={customerId||null} customerName={customer}
            onSaved={resetCart}/>
        </div>}
        <p className="pos-payment-note">{demo?'Pix e cartões simulados. Nenhum valor será cobrado.':'Pix e cartão exigem integração homologada.'} O troco é informativo.</p>
      </form></div>
    </div>
    {!referenceMode&&footerActions}
  </section>;
}

