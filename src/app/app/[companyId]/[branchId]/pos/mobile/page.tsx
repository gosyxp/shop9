import { demoEnabled } from '@/lib/demo-enabled';
import Link from 'next/link';
import {QuickButton} from '@/components/operations/quick-add';
import { notFound } from 'next/navigation';
import { BarChart3, Boxes, ClipboardList, Cloud, CreditCard, FileText, HandCoins, MapPin, PackageSearch, Power, RefreshCw, Settings, ShoppingCart, Store, UsersRound, Wifi } from 'lucide-react';
import { BrandMark } from '@/components/brand-mark';
import { MobileThemeFrame } from '@/components/mobile-theme-frame';
import { signOut } from '@/app/actions';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import './mobile.css';
import './mobile-r21-dark.css';

export const metadata={title:'PDV Móvel'};

type Tile={label:string;note:string;href?:string;icon:typeof UsersRound;tone:string;disabled?:boolean};
export default async function MobilePosHome({params}:{params:Promise<{companyId:string;branchId:string}>}){
  const {companyId,branchId}=await params;
  const {supabase,user,membership,branch}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  const base=`/app/${companyId}/${branchId}`;
  const canManage=['owner','admin','manager'].includes(membership.role);
  const demo=demoEnabled(),queue=demo||process.env.TR_CONTROL_MODE==='local'&&process.env.TR_CONTROL_CASH_CONTINGENCY==='1';
  const {data:activity,error}=await supabase.rpc('mobile_activity',{p_company_id:companyId,p_branch_id:branchId});
  if(error||!activity)throw new Error('Não foi possível conferir o movimento de hoje.');
  const visit=activity.visits.find((v:{outcome:string|null})=>!v.outcome);
  const revenue=activity.gross-activity.refunds;
  const service=base+'/pos/mobile/service';
  const first:Tile[]=[
    {label:'Clientes',note:'Cadastro e consulta',href:`${base}/customers`,icon:UsersRound,tone:'blue'},
    {label:'Produtos',note:'Buscar e consultar',href:`${base}/products`,icon:PackageSearch,tone:'white'},
    {label:'Vendas (PDV)',note:'Registrar novas vendas',href:`${base}/pos`,icon:ShoppingCart,tone:'cyan'},
    {label:'Check-In',note:visit?'Em atendimento':'Iniciar atendimento',href:service,icon:MapPin,tone:'yellow'},
    {label:queue?'Sincronizar':'Atualizar',note:queue?'Pendências do caixa':'Recarregar movimento',href:service+'?tab=sync',icon:RefreshCw,tone:'amber'},
  ];
  const second:Tile[]=[
    {label:'Estoque',note:'Controle e movimentação',href:`${base}/stock`,icon:Boxes,tone:'white'},
    {label:'Últimas Compras',note:'Conferir recebimentos',href:`${base}/purchases`,icon:ShoppingCart,tone:'orange'},
    {label:'Limite de Crédito',note:canManage?'Consultar cliente':'Acesso restrito',href:canManage?`${base}/customers`:undefined,icon:CreditCard,tone:'green',disabled:!canManage},
    {label:'Recebíveis',note:canManage?'Consultar financeiro':'Acesso restrito',href:canManage?`${base}/finance`:undefined,icon:HandCoins,tone:'gold',disabled:!canManage},
  ];
  const commercial:Tile[]=[
    {label:'Orçamentos',note:'Criar e aprovar propostas',href:`${base}/quotes`,icon:FileText,tone:'cyan'},
    {label:'Pedidos',note:'Separar e converter em venda',href:`${base}/orders`,icon:ClipboardList,tone:'blue'},
  ];
  if(canManage)commercial.push({label:'Leitor de notas',note:'XML, chave ou foto',href:base+'/nfe-imports',icon:FileText,tone:'green'},
    {label:'Controladoria',note:'DRE e conciliação',href:base+'/finance/control',icon:BarChart3,tone:'orange'});
  const renderTile=(tile:Tile)=>{const content=<><tile.icon className={`mobile-tile-icon ${tile.tone}`} size={58} strokeWidth={1.9}/><strong>{tile.label}</strong><span>{tile.note}</span>{tile.disabled&&<small>Indisponível</small>}</>;
    return tile.href?<Link key={tile.label} href={tile.href} className={`mobile-tile ${tile.tone}`}>{content}</Link>:<div key={tile.label} className={`mobile-tile ${tile.tone} unavailable`}>{content}</div>;
  };
  return <MobileThemeFrame operator={user.email??'Operador'} demo={demoEnabled()}><main className="mobile-pos-home">
    <header className="mobile-header"><Link href={base} className="mobile-brand"><BrandMark size={60}/><span><strong>TR Control<sup>®</sup></strong><small>Automação Comercial</small></span></Link><div className="mobile-title"><ShoppingCart size={44}/><h1>PDV Móvel</h1>{demo&&<b>DEMO</b>}</div><div className="mobile-header-states"><span><Wifi size={32}/><small>{demo?'Demonstração':'Servidor'}<strong>{process.env.TR_CONTROL_MODE==='local'?'Online':'Sessão ativa'}</strong></small></span><span><Cloud size={33}/><small>Atendimento<strong>{visit?'Em curso':'Livre'}</strong></small></span><Link href={base} aria-label="Voltar ao painel"><Settings size={30}/></Link></div></header>
    <div className="mobile-context"><span><Store size={36}/><small>Filial<strong>{branch.name}</strong></small></span><span><Wifi size={32}/><small>Terminal<strong>Este dispositivo</strong></small></span><span><UsersRound size={34}/><small>Usuário<strong>{user.email??'Operador'}</strong></small></span></div>
    <div className="tr-v3-mobile"><Link href={base+'/overview'}>Meu painel</Link>{canManage&&<>
      <Link href={base+'/stock/desk?tab=scan'}>Entrada e contagem</Link><Link href={base+'/finance/desk'}>Central financeira</Link>
      <QuickButton caption="Cadastro rápido"/></>}</div>
    <section className="mobile-tiles five" aria-label="Acesso rápido">{first.map(renderTile)}</section>
    <section className="mobile-tiles four" aria-label="Operação e gestão">{second.map(renderTile)}</section>
    <section className={canManage?"mobile-tiles four":"mobile-tiles commercial"} aria-label="Documentos comerciais">{commercial.map(renderTile)}</section>
    <section className="mobile-stats" aria-label="Indicadores de hoje"><div><BarChart3 size={32}/><span>Vendas líquidas<strong className="money">{formatMoney(revenue)}</strong></span></div><div><ShoppingCart size={32}/><span>Vendas concluídas<strong>{activity.sold}</strong></span></div><div><PackageSearch size={32}/><span>Devoluções<strong className="money">{formatMoney(activity.refunds)}</strong></span></div><div><UsersRound size={32}/><span>Clientes Ativos<strong>{activity.customers}</strong></span></div></section>
    <footer className="mobile-footer"><div><BrandMark size={43}/><span><strong>TR DESIGN</strong><small>Soluções em Tecnologia</small></span></div><form action={signOut}><button><Power size={25}/>Sair do Sistema</button></form><p>Ambiente local · {membership.company?.trade_name}</p></footer>
  </main></MobileThemeFrame>;
}
