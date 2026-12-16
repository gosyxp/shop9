import Link from 'next/link';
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
  const now=new Date();
  const {data:timeZone,error:timeZoneError}=await supabase.rpc('company_timezone',{p_company_id:companyId});
  if(timeZoneError)throw new Error('Não foi possível obter o fuso horário da empresa.');
  const zone=typeof timeZone==='string'?timeZone:'America/Sao_Paulo';
  const [salesResult,customersResult]=await Promise.all([
    supabase.from('sales').select('id,status,total_cents,created_at').eq('company_id',companyId).eq('branch_id',branchId).order('created_at',{ascending:false}).limit(1000),
    supabase.from('customers').select('id',{count:'exact',head:true}).eq('company_id',companyId).eq('active',true),
  ]);
  if(salesResult.error||customersResult.error)throw new Error('Não foi possível carregar o PDV Móvel.');
  const localDate=(value:string|Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
  const today=localDate(now);
  const todays=(salesResult.data??[]).filter(sale=>sale.status==='completed'&&localDate(sale.created_at)===today);
  const ids=todays.map(sale=>sale.id);
  const lines=ids.length?await supabase.from('sale_lines').select('quantity').eq('company_id',companyId).eq('branch_id',branchId).in('sale_id',ids):{data:[],error:null};
  if(lines.error)throw new Error('Não foi possível carregar os itens vendidos.');
  const revenue=todays.reduce((sum,sale)=>sum+Number(sale.total_cents),0);
  const items=(lines.data??[]).reduce((sum,line)=>sum+Number(line.quantity),0);
  const first:Tile[]=[
    {label:'Clientes',note:'Cadastro e consulta',href:`${base}/customers`,icon:UsersRound,tone:'blue'},
    {label:'Produtos',note:'Buscar e consultar',href:`${base}/products`,icon:PackageSearch,tone:'white'},
    {label:'Vendas (PDV)',note:'Registrar novas vendas',href:`${base}/pos`,icon:ShoppingCart,tone:'cyan'},
    {label:'Check-In',note:'Ainda não implementado',icon:MapPin,tone:'yellow',disabled:true},
    {label:'Sync',note:'Não configurada',icon:RefreshCw,tone:'amber',disabled:true},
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
  const renderTile=(tile:Tile)=>{const content=<><tile.icon className={`mobile-tile-icon ${tile.tone}`} size={58} strokeWidth={1.9}/><strong>{tile.label}</strong><span>{tile.note}</span>{tile.disabled&&<small>Indisponível</small>}</>;
    return tile.href?<Link key={tile.label} href={tile.href} className={`mobile-tile ${tile.tone}`}>{content}</Link>:<div key={tile.label} className={`mobile-tile ${tile.tone} unavailable`}>{content}</div>;
  };
  return <MobileThemeFrame operator={user.email??'Operador'} demo={process.env.NODE_ENV==='development'&&process.env.TR_CONTROL_DEMO==='1'}><main className="mobile-pos-home">
    <header className="mobile-header"><Link href={base} className="mobile-brand"><BrandMark size={60}/><span><strong>TR Control<sup>®</sup></strong><small>Automação Comercial</small></span></Link><div className="mobile-title"><ShoppingCart size={44}/><h1>PDV Móvel</h1><b>PRÉVIA</b></div><div className="mobile-header-states"><span><Wifi size={32}/><small>Servidor Local<strong>{process.env.TR_CONTROL_MODE==='local'?'Online':'Sessão ativa'}</strong></small></span><span><Cloud size={33}/><small>Sync<strong>Não configurada</strong></small></span><Link href={base} aria-label="Voltar ao painel"><Settings size={30}/></Link></div></header>
    <div className="mobile-context"><span><Store size={36}/><small>Filial<strong>{branch.name}</strong></small></span><span><Wifi size={32}/><small>Terminal<strong>Este computador</strong></small></span><span><UsersRound size={34}/><small>Usuário<strong>{user.email??'Operador'}</strong></small></span></div>
    <section className="mobile-tiles five" aria-label="Acesso rápido">{first.map(renderTile)}</section>
    <section className="mobile-tiles four" aria-label="Operação e gestão">{second.map(renderTile)}</section>
    <section className="mobile-tiles commercial" aria-label="Documentos comerciais">{commercial.map(renderTile)}</section>
    <section className="mobile-stats" aria-label="Indicadores de hoje"><div><BarChart3 size={32}/><span>Vendas Hoje<strong className="money">{formatMoney(revenue)}</strong></span></div><div><ShoppingCart size={32}/><span>Vendas<strong>{todays.length}</strong></span></div><div><PackageSearch size={32}/><span>Itens Vendidos<strong>{items.toLocaleString('pt-BR',{maximumFractionDigits:4})}</strong></span></div><div><UsersRound size={32}/><span>Clientes Ativos<strong>{customersResult.count??0}</strong></span></div></section>
    <footer className="mobile-footer"><div><BrandMark size={43}/><span><strong>TR DESIGN</strong><small>Soluções em Tecnologia</small></span></div><form action={signOut}><button><Power size={25}/>Sair do Sistema</button></form><p>Ambiente local · {membership.company?.trade_name}</p></footer>
  </main></MobileThemeFrame>;
}
