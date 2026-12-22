'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Bell, Star, BarChart3, Boxes, Building2, ChevronDown, CircleDollarSign, Clock3, Command, FileText, KeyRound, LayoutDashboard, LogOut, Menu, Package, Plus, Search, ShoppingCart, Users, Wifi, WifiOff, X } from 'lucide-react';
import { Brand } from '@/components/brand';
import { ThemeSelect } from '@/components/theme-select';
import { AccessibilityPanel } from '@/components/accessibility-panel';
import { readThemePreference, saveThemePreference, themePreferenceEvent, type ThemePreference } from '@/lib/theme-preference';
import { defaultAccessibility, readAccessibilityPreference, saveAccessibilityPreference, type AccessibilityPreference } from '@/lib/accessibility-preference';
import { signOut } from '@/app/actions';
import { resolveOperationalSearch } from '@/lib/operational-search';
import {useWorkspaceNavigation} from './operations/personal';
import {QuickButton,QuickAdd} from './operations/quick-add';
import {showInSimple} from '@/lib/workspace';
import '@/app/app/[companyId]/[branchId]/finance/control/control.css';
import './operations/operations.css';
import './premium-workspace.css';
import './r21-workspace.css';

type Props = { employee:string; companyId: string; branchId: string; companyName: string; branchName: string; email: string; role: string; roleKey: string; demo: boolean; local: boolean; children: React.ReactNode };
type Item = { label: string; slug: string; icon?: typeof LayoutDashboard };
type OperationalArea = 'owner' | 'seller' | 'stock' | 'finance' | 'cash';
const areaLabels: Record<OperationalArea,string> = { owner:'Proprietário', seller:'Vendedor', stock:'Cadastro e estoque', finance:'Financeiro', cash:'Operador de caixa' };
const areaRoutes: Record<OperationalArea,string[]> = {
  owner: [],
  seller: ['commercial','pos','pos/mobile','quotes','orders','customers','products'],
  stock: ['products','products/catalog','products/labels','stock','stock/desk','stock/inventory','stock/movements','purchases','purchases/coverage','nfe-imports'],
  finance: ['finance','finance/desk','finance/control','reports'],
  cash: ['pos','pos/mobile','commercial','products'],
};
const groups: { title: string; items: Item[] }[] = [
  { title: 'Visão geral', items: [{label:'Meu painel',slug:'overview',icon:Star},{ label: 'Dashboard', slug: '', icon: LayoutDashboard }] },
  { title: 'Comercial', items: [
    {label:'Central do vendedor',slug:'commercial',icon:Users},
    {label:'Frente de caixa',slug:'pos',icon:ShoppingCart}, {label:'Clientes e caderneta',slug:'customers'},
    {label:'Pedidos',slug:'orders',icon:FileText}, {label:'Orçamentos',slug:'quotes',icon:FileText},
  ] },
  { title: 'Produtos e estoque', items: [
    {label:'Produtos',slug:'products',icon:Package}, {label:'Estoque',slug:'stock',icon:Boxes},
    {label:'Central de estoque',slug:'stock/desk',icon:Boxes}, {label:'Movimentações',slug:'stock/movements'}, {label:'Inventário',slug:'stock/inventory'},
    {label:'Transferências',slug:'stock/transfers'}, {label:'Etiquetas',slug:'products/labels'},
  ] },
  { title: 'Compras', items: [{label:'Compras e abastecimento',slug:'purchases'}, {label:'Planejar reposição',slug:'purchases/coverage'}, {label:'Leitor de notas fiscais',slug:'nfe-imports'}] },
  { title: 'Gestão', items: [
    {label:'Financeiro',slug:'finance',icon:CircleDollarSign}, {label:'Central financeira',slug:'finance/desk',icon:CircleDollarSign}, {label:'Controladoria',slug:'finance/control'}, {label:'Vendedores',slug:'salespeople',icon:Users},
    {label:'Relatórios',slug:'reports'}, {label:'Documentos fiscais',slug:'fiscal'},
  ] },
];

export function AppShell({ employee, companyId, branchId, companyName, branchName, email, role, roleKey, demo, local, children }: Props) {
  const base = `/app/${companyId}/${branchId}`;
  const canManage = ['owner','admin','manager'].includes(roleKey);
  const canSell = roleKey !== 'viewer';
  const synthetic = demo;
  const path = usePathname();
  const posScreen = path === `${base}/pos` || path === `${base}/pos/mobile`;
  const premiumScreen = !posScreen;
  const scope={co:companyId,br:branchId,employee};
  const {prefs}=useWorkspaceNavigation({scope,role:roleKey,demo});
  const entry=canManage?<QuickAdd key={path} scope={scope}/>:null;
  const quickBar=canManage?<div className="tr-v3-tools">
    <QuickButton/><Link href={base+'/overview?tab=alerts'} aria-label="Central de notificações" title="Central de notificações"><Bell size={18}/></Link>
  </div>:null;
  const router = useRouter();
  const searchRef = useRef<HTMLInputElement>(null);
  const quickRef = useRef<HTMLDetailsElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [appearance, setAppearance] = useState<ThemePreference>('light');
  const [accessibility,setAccessibility]=useState<AccessibilityPreference>(defaultAccessibility);
  const [area,setArea]=useState<OperationalArea>(canManage?'owner':'seller');
  const [online, setOnline] = useState(true);
  const [serverConnected, setServerConnected] = useState<boolean | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const saved = readThemePreference(email, demo ? 'dark' : 'light');
    queueMicrotask(() => { setAppearance(saved); setOnline(navigator.onLine); setNow(new Date()); });
    const timer = setInterval(() => setNow(new Date()), 60000);
    const onOnline = () => setOnline(navigator.onLine);
    const onTheme = () => setAppearance(readThemePreference(email, demo ? 'dark' : 'light'));
    window.addEventListener('online', onOnline); window.addEventListener('offline', onOnline);
    window.addEventListener(themePreferenceEvent, onTheme); window.addEventListener('storage', onTheme);
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !posScreen && !document.querySelector('dialog[open]')) { event.preventDefault(); searchRef.current?.focus(); }
      if (event.key === '/' && !posScreen && !event.defaultPrevented && !document.querySelector('dialog[open]') &&
          !(event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]'))) { event.preventDefault(); searchRef.current?.focus(); }
      if (event.key === 'Escape') { setMobileOpen(false); quickRef.current?.removeAttribute('open'); }
    };
    window.addEventListener('keydown', onKey);
    return () => { clearInterval(timer); window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOnline); window.removeEventListener(themePreferenceEvent, onTheme); window.removeEventListener('storage', onTheme); window.removeEventListener('keydown', onKey); };
  }, [base,demo,email,path,posScreen]);
  useEffect(()=>{
    queueMicrotask(()=>setAccessibility(readAccessibilityPreference(email)));
    const onStorage=()=>setAccessibility(readAccessibilityPreference(email));
    window.addEventListener('storage',onStorage);
    return()=>window.removeEventListener('storage',onStorage);
  },[email]);
  useEffect(()=>{
    try {
      const saved=window.localStorage.getItem(`tr-control-area:${email}`) as OperationalArea|null;
      if(saved&&Object.hasOwn(areaLabels,saved)&&(canManage||saved==='seller'||saved==='cash'))queueMicrotask(()=>setArea(saved));
    } catch { /* Private browsing may disable local storage. */ }
  },[email,canManage]);
  useEffect(()=>{
    const root=document.documentElement;
    root.style.setProperty('zoom',String(accessibility.zoom/100));
    root.style.fontSize=`${16*accessibility.fontSize/100}px`;
    root.dataset.trDensity=accessibility.density;
    return()=>{root.style.removeProperty('zoom');root.style.removeProperty('font-size');delete root.dataset.trDensity;};
  },[accessibility]);
  useEffect(() => {
    if (!local) return;
    let active = true;
    const check = async () => {
      try {
        const response = await fetch('/api/local/status', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
        const connected = response.ok && (await response.json()).database === 'available';
        if (active) setServerConnected(connected);
      } catch { if (active) setServerConnected(false); }
    };
    void check();
    const timer = setInterval(check, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [local]);
  const theme = (next: ThemePreference) => { setAppearance(next); saveThemePreference(next,email); };
  const setAccess=(next:AccessibilityPreference)=>{setAccessibility(next);saveAccessibilityPreference(email,next);};
  const changeArea=(next:OperationalArea)=>{setArea(next);try{window.localStorage.setItem(`tr-control-area:${email}`,next);}catch{/* Session preference remains active. */}const home:Record<OperationalArea,string>={owner:base,seller:`${base}/commercial`,stock:`${base}/stock/desk`,finance:`${base}/finance/desk`,cash:`${base}/pos`};router.push(home[next]);};
  const searchTargets=[
    {label:'Meu painel',href:base+'/overview'},{label:'Busca geral',href:base+'/search'},
    {label:'Personalizar',href:base+'/overview?tab=settings'},
    ...(canManage?[{label:'Notificações',href:base+'/overview?tab=alerts'},{label:'Histórico de operações',href:base+'/overview?tab=history'}]:[]),
    ...(canManage?[{label:'Dashboard',href:base},{label:'Central de estoque',href:base+'/stock/desk'},{label:'Central financeira',href:base+'/finance/desk'},{label:'Cobranças',href:base+'/finance/desk?tab=late'},{label:'Entrada por câmera',href:base+'/stock/desk?tab=scan'},{label:'Nova despesa',href:`${base}/finance#nova-despesa`},{label:'Pesquisar despesas',href:`${base}/finance#pesquisa-despesas`},{label:'Contas a pagar',href:`${base}/finance#contas`},{label:'Contas a receber',href:`${base}/finance#contas`},{label:'Financeiro',href:`${base}/finance`},{label:'Estoque',href:`${base}/stock`},{label:'Estoque baixo',href:`${base}/stock#reposicao`},{label:'Novo produto',href:`${base}/products/new`},{label:'Leitor de NF-e',href:`${base}/nfe-imports`},{label:'Compras',href:`${base}/purchases`},{label:'Relatórios',href:`${base}/reports`}]:[]),
    ...(canSell?[{label:'Nova venda',href:`${base}/pos`},{label:'Novo orçamento',href:`${base}/quotes`},{label:'Novo pedido',href:`${base}/orders/new`},{label:'Clientes',href:`${base}/commercial#clientes`},{label:'Minhas vendas',href:`${base}/commercial#atendimentos`},{label:'Produtos',href:`${base}/products`}]:[{label:'Produtos',href:`${base}/products`}]),
  ];
  const submitSearch=(value:string)=>{const href=resolveOperationalSearch(value,{base,canManage,canSell,targets:searchTargets,global:true});if(href)router.push(href);};
  const current = groups.flatMap(group => group.items).find(item => item.slug !== undefined && path === `${base}${item.slug ? `/${item.slug}` : ''}`)?.label ?? 'Área de trabalho';
  const quickActions = [
    ...(canSell?[{ label: 'Nova venda', href: `${base}/pos` }]:[]),
    ...(canManage?[
    ...(demo?[{label:'Roteiro de testes',href:`${base}/training`}]:[]),
    { label: 'Novo produto', href: `${base}/products/new` },
    { label: 'Movimentar estoque', href: `${base}/stock/movements` },
    { label: 'Abrir inventário', href: `${base}/stock/inventory` },
    { label: 'Transferir entre filiais', href: `${base}/stock/transfers` },
    { label: 'Importar produtos CSV', href: `${base}/products/import` },
    { label: 'Solicitar compra', href: `${base}/purchases` },
    ]:[]),
  ];
  const navigationGroups = groups.map(group => ({
    ...group, items: [...group.items,...(demo&&canManage&&group.title===`Visão geral`?[{label:`Roteiro de testes`,slug:`training`,icon:FileText}]:[])].filter(({slug}) =>
      showInSimple(slug,prefs)&&(canManage || slug === 'overview'||slug === 'products' || (canSell && ['commercial','pos','orders','quotes'].includes(slug)))),
  })).filter(group => group.items.length > 0);
  const navigation = <><div className="flex items-center justify-between px-3"><Brand href={base} light /><button type="button" onClick={() => { setCollapsed(!collapsed); setMobileOpen(false); }} aria-label="Recolher menu" className="rounded-lg p-2 text-[#b2c4dc] hover:bg-white/10"><Menu size={19} /></button></div>
    {!collapsed && <><Link href="/app/companies" className="mx-3 mt-7 flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[.055] p-3 hover:bg-white/10"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#0065D1] text-xs font-bold text-white">{companyName.slice(0,2).toUpperCase()}</span><span className="min-w-0 flex-1"><strong className="block truncate text-xs">{companyName}</strong><small className="block truncate text-[#9aabc5]">{branchName}</small></span><ChevronDown size={15} /></Link>
      <nav className="mt-6 flex-1 overflow-y-auto px-3 pb-8" aria-label="Módulos do ERP">{navigationGroups.map(group => <div key={group.title} className="mb-6"><div className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[.18em] text-[#7890af]">{group.title}</div>{group.items.map(item => <Link key={item.label} href={`${base}${item.slug ? `/${item.slug}` : ''}`} onClick={() => setMobileOpen(false)} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] ${path === `${base}${item.slug ? `/${item.slug}` : ''}` ? 'bg-[#0065D1] font-semibold text-white' : 'text-[#b6c4d7] hover:bg-white/10'}`}>{item.icon && <item.icon size={17} />}{item.label}</Link>)}</div>)}</nav>
      <div className="border-t border-white/10 px-5 py-4"><div className="truncate text-xs font-semibold">{email}</div><div className="mt-1 text-[11px] text-[#9aabc5]">{role}</div><form action={signOut}><button className="mt-3 flex items-center gap-2 text-xs text-[#cbd5e1]"><LogOut size={14} /> Encerrar sessão</button></form></div></>}</>;
  if (premiumScreen && appearance !== 'legacy') {
    const premiumItems = [
      {label:'Meu painel',href:base+'/overview',icon:Star,enabled:true},
      { label:'Dashboard', href:base, icon:LayoutDashboard, enabled:canManage },
      { label:'Roteiro de testes', href:`${base}/training`, icon:FileText, enabled:canManage&&demo },
      { label:'Central do vendedor', href:`${base}/commercial`, icon:Users, enabled:canSell },
      { label:'Frente de caixa', href:`${base}/pos`, icon:ShoppingCart, enabled:canSell },
      { label:'PDV Móvel', href:`${base}/pos/mobile`, icon:ShoppingCart, enabled:canSell },
      { label:'Orçamentos', href:`${base}/quotes`, icon:FileText, enabled:canSell },
      { label:'Pedidos', href:`${base}/orders`, icon:FileText, enabled:canSell },
      { label:'Loja virtual e entregas', href:`${base}/orders/channels`, icon:ShoppingCart, enabled:canManage },
      { label:'Vendedores', href:`${base}/salespeople`, icon:Users, enabled:canManage },
      { label:'Clientes', href:`${base}/customers`, icon:Users, enabled:canManage },
      { label:'Produtos', href:`${base}/products`, icon:Package, enabled:true },
      { label:'Grade e preços', href:`${base}/products/catalog`, icon:Boxes, enabled:canManage },
      { label:'Etiquetas', href:`${base}/products/labels`, icon:Package, enabled:canManage },
      { label:'Inventário', href:`${base}/stock/inventory`, icon:Boxes, enabled:canManage },
      { label:'Central de estoque', href:base+'/stock/desk', icon:Boxes, enabled:canManage },
      { label:'Estoque', href:`${base}/stock`, icon:Boxes, enabled:canManage },
      { label:'Central financeira', href:base+'/finance/desk', icon:CircleDollarSign, enabled:canManage },
      { label:'Financeiro', href:`${base}/finance`, icon:CircleDollarSign, enabled:canManage },
      { label:'Controladoria', href:`${base}/finance/control`, icon:BarChart3, enabled:canManage },
      { label:'Compras', href:`${base}/purchases`, icon:ShoppingCart, enabled:canManage },
      { label:'Planejar reposição', href:`${base}/purchases/coverage`, icon:Boxes, enabled:canManage },
      { label:'Leitor de NF-e', href:`${base}/nfe-imports`, icon:FileText, enabled:canManage },
      { label:'Documentos fiscais', href:`${base}/fiscal`, icon:FileText, enabled:canManage },
      { label:'Certificados', href:`${base}/fiscal/certificates`, icon:KeyRound, enabled:canManage&&!demo },
      { label:'Relatórios', href:`${base}/reports`, icon:LayoutDashboard, enabled:canManage },
      { label:'Identidade da empresa', href:`${base}/identity`, icon:Building2, enabled:['owner','admin'].includes(roleKey) },
    ];
    const availableAreas=(canManage?Object.keys(areaLabels):canSell?['seller','cash']:[]) as OperationalArea[];
    const visibleItems=premiumItems.filter(item=>item.enabled&&showInSimple(item.href.slice(base.length+1),prefs)&&
      (item.href===base+'/overview'||area==='owner'||(demo&&item.href===`${base}/training`)||areaRoutes[area].some(route=>item.href===`${base}/${route}`)));
    const selected = visibleItems.filter(item=>item.href===path || (item.href!==base && path.startsWith(item.href+'/')))
      .sort((a,b)=>b.href.length-a.href.length)[0]?.href;
    const side = <><div className="tr-premium-brand"><Brand href={base} light /><span>Gestão Comercial</span></div>{availableAreas.length>0&&<label className="tr-premium-area">Ambiente<select value={area} onChange={event=>changeArea(event.target.value as OperationalArea)}>{availableAreas.map(option=><option key={option} value={option}>{areaLabels[option]}</option>)}</select></label>}<nav aria-label={`Módulos do ambiente ${areaLabels[area]}`}>{visibleItems.map((item,index)=><Link key={item.label} href={item.href} onClick={()=>setMobileOpen(false)} className={`${selected===item.href?'active':''} ${index===0?'section-start':''}`} aria-current={selected===item.href?'page':undefined}><item.icon size={19}/>{item.label}</Link>)}</nav><div className="tr-premium-side-status"><span className={serverConnected===false?'bad':'good'}>● {local?serverConnected===false?'Servidor indisponível':serverConnected===null?'Verificando servidor':'Servidor local ativo':'Sessão ativa'}</span><small>{synthetic?'Dados sintéticos · demonstração':local?'Operação local':'Ambiente conectado'}</small></div></>;
    return <div className={`tr-premium ${appearance === 'dark' ? 'tr-dark' : ''}`}><aside className="tr-premium-sidebar">{side}</aside><div className="tr-premium-center">{entry}<header className="tr-premium-top"><button type="button" className="tr-premium-menu" onClick={()=>setMobileOpen(true)} aria-label="Abrir menu"><Menu size={22}/></button><form onSubmit={event=>{event.preventDefault();submitSearch(searchRef.current?.value??'');}} className="tr-premium-global-search"><Search size={18}/><input ref={searchRef} list="tr-global-search-options" aria-label="Pesquisar funções, clientes e produtos" placeholder="Buscar na filial… " maxLength={120}/><datalist id="tr-global-search-options">{searchTargets.map(item=><option key={`${item.label}-${item.href}`} value={item.label}/>)}</datalist><kbd>Ctrl + K</kbd></form>{quickBar}<div className="tr-premium-top-right"><span className={serverConnected===false?'offline':'online'}>{serverConnected===false?<WifiOff size={17}/>:<Wifi size={17}/>}{local?serverConnected===null?'Verificando':serverConnected?'Local ativo':'Indisponível':'Sessão ativa'}</span><ThemeSelect theme={appearance} onChange={theme}/><AccessibilityPanel value={accessibility} theme={appearance} onChange={setAccess} onThemeChange={theme}/><Link href="/app/companies" title="Trocar filial"><Building2 size={18}/>{branchName}<ChevronDown size={15}/></Link><details className="tr-premium-user"><summary><b>{email.slice(0,1).toUpperCase()}</b><span>{email}<small>{role}</small></span><ChevronDown size={15}/></summary><div><form action={signOut}><button type="submit"><LogOut size={16}/> Encerrar sessão</button></form></div></details></div></header>{local&&serverConnected===false&&<div role="alert" className="bg-amber-100 px-5 py-3 text-sm font-semibold text-amber-950">Servidor local indisponível. Confira a conexão com a loja e aguarde a confirmação antes de repetir uma operação.</div>}{synthetic&&<div className="tr-premium-demo" role="status">Demonstração local · dados sintéticos · sem conexão com produção</div>}<div className="tr-premium-body">{children}</div></div>{mobileOpen&&<div className="tr-premium-drawer"><aside>{side}</aside><button onClick={()=>setMobileOpen(false)} aria-label="Fechar menu"><X size={22}/></button></div>}</div>;
  }
  return <div className={`tr-workspace min-h-screen ${appearance === 'dark' ? 'tr-dark' : ''}`}><div className={`min-h-screen lg:grid ${posScreen ? 'lg:grid-cols-1' : collapsed ? 'lg:grid-cols-[76px_minmax(0,1fr)]' : 'lg:grid-cols-[264px_minmax(0,1fr)]'}`}>
    {!posScreen&&<aside className="hidden h-screen flex-col bg-[#071426] py-6 text-white lg:sticky lg:top-0 lg:flex">{navigation}</aside>}
    {mobileOpen && <div className="fixed inset-0 z-50 bg-[#071426]/70 lg:hidden"><aside className="flex h-full w-[min(320px,90vw)] flex-col bg-[#071426] py-6 text-white">{navigation}</aside><button className="absolute right-4 top-5 rounded-xl bg-white p-2 text-[#071426]" onClick={() => setMobileOpen(false)} aria-label="Fechar menu"><X size={20} /></button></div>}
    <div className="min-w-0">{entry}{!posScreen&&<header className="tr-topbar sticky top-0 z-20 flex min-h-[76px] flex-wrap items-center gap-3 border-b px-4 py-3 sm:px-7"><button className="rounded-xl p-2 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Abrir menu"><Menu size={22} /></button><div className="hidden min-w-0 text-sm sm:block"><span className="text-[#7b899e]">{companyName} / {branchName} / </span><strong>{current}</strong></div><form onSubmit={event => { event.preventDefault(); const value = searchRef.current?.value.trim(); if (value) submitSearch(value); }} className="tr-search ml-auto flex w-full max-w-[380px] items-center gap-2 rounded-xl border px-3 py-2 sm:w-auto sm:flex-1"><Search size={17} className="text-[#70839b]" /><input ref={searchRef} aria-label="Pesquisa global" maxLength={120} placeholder="Buscar na filial..." className="min-w-0 flex-1 bg-transparent text-sm outline-none" /><kbd className="hidden text-[11px] text-[#8090a4] lg:block">/</kbd></form><div className="flex flex-wrap items-center gap-2">{quickBar}<details ref={quickRef} className="relative"><summary aria-label="Ações rápidas" className="flex cursor-pointer list-none items-center gap-1 rounded-lg border border-[#bdd3f0] px-2 py-2 text-xs font-semibold text-[#005DB8] hover:bg-[#eef4ff]"><Plus size={17} /><span className="hidden md:inline">Ações rápidas</span></summary><div className="tr-card absolute right-0 top-full z-30 mt-2 w-60 rounded-xl border border-[#e3e9f1] bg-white p-2 shadow-xl">{quickActions.map(action => <Link key={action.href} href={action.href} onClick={() => quickRef.current?.removeAttribute('open')} className="block rounded-lg px-3 py-2 text-sm hover:bg-[#eef4ff]">{action.label}</Link>)}</div></details><span title={online ? 'Rede do dispositivo disponível; internet não verificada' : 'Rede do dispositivo indisponível'} className={`rounded-lg p-2 ${online ? 'text-[#059669]' : 'text-[#b42318]'}`}>{online ? <Wifi size={18} /> : <WifiOff size={18} />}</span><span className="hidden items-center gap-1 text-xs text-[#71809a] xl:flex"><Clock3 size={14} />{now?.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) ?? '—'}</span><ThemeSelect theme={appearance} onChange={theme}/><AccessibilityPanel value={accessibility} theme={appearance} onChange={setAccess} onThemeChange={theme}/><Link href="/app/companies" aria-label="Trocar empresa ou filial" className="rounded-lg p-2 text-[#64748b]"><Building2 size={18} /></Link></div></header>}
      <div className={posScreen?'pos-shell-content':'mx-auto max-w-[1580px] p-5 sm:p-8'}>{!posScreen&&demo && <div role="status" className="mb-5 rounded-xl border border-[#a8d7ff] bg-[#e8f5ff] px-4 py-2 text-xs font-semibold text-[#00518f]">Demonstração local · dados sintéticos · sem conexão com produção</div>}{!posScreen&&local && <div role="status" className={`mb-5 rounded-xl border px-4 py-2 text-xs font-semibold ${serverConnected === false ? 'border-[#f5bbbb] bg-[#fff1f2] text-[#9f1d1d]' : 'border-[#a8d7ff] bg-[#e8f5ff] text-[#00518f]'}`}>{serverConnected === false ? 'Servidor ou banco local indisponível. Contingência de terminal ainda não disponível.' : serverConnected === null ? 'Verificando servidor local.' : 'Servidor local ativo · operação local disponível'} · Sincronização com a nuvem não configurada{!online && serverConnected === true ? ' · Rede do dispositivo indisponível; servidor local acessível.' : ''}</div>}{!posScreen&&<div className="mb-5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.16em] text-[#7b8ca6]"><Command size={13} /> TR CONTROL / {current}</div>}{children}</div>
    </div></div></div>;
}
