import type {DeskScope} from './desk.ts';

const everyone=[
  ['overview','Meu painel'],['search','Busca geral'],['products','Produtos'],
];
const selling=[
  ['pos','Frente de caixa'],['pos/mobile','PDV móvel'],['commercial','Central do vendedor'],
  ['orders','Pedidos'],['orders/new','Novo pedido'],['quotes','Orçamentos'],
];
const manage=[
  ['stock/desk','Central de estoque'],['finance/desk','Central financeira'],['overview?tab=alerts','Notificações'],
  ['stock/desk?tab=scan','Entrada e contagem'],['stock/desk?tab=buy','Reposição'],['stock/desk?tab=pricing','Preços e etiquetas'],
  ['finance/desk?tab=entries','Pagar e receber'],['finance/desk?tab=calendar','Calendário financeiro'],
  ['finance/desk?tab=late','Cobranças'],['finance/desk?tab=cards','Cartões'],['finance/desk?tab=profit','Resultado e metas'],
  ['finance/desk?tab=cash','Caixa e sócios'],['overview?tab=history','Histórico de operações'],
  ['customers','Clientes'],['products/new','Novo produto'],['products/catalog','Grade e preços'],
  ['products/labels','Etiquetas'],['products/import','Importar produtos'],['stock','Estoque'],
  ['stock/transfers','Transferências'],['stock/inventory','Inventário'],['stock/movements','Movimentações'],
  ['nfe-imports','Leitor de notas'],['purchases','Compras'],['purchases/coverage','Planejar reposição'],
  ['finance','Tesouraria'],['finance/control','Controladoria'],['reports','Relatórios'],['fiscal','Documentos fiscais'],
  ['orders/channels','Loja virtual e entregas'],['salespeople','Vendedores'],
];
export type Shortcut={slug:string;label:string};
export function shortcuts(role:string,demo:boolean):Shortcut[]{
  const admin=['admin','manager','owner'].includes(role);
  return [...everyone,...(admin?manage:[]),...(role==='operator'||admin?selling:[]),
    ...(admin&&demo?[['training','Roteiro de testes']]:[])].map(([slug,label])=>({slug,label}));
}
export const blocks={money:'Posição financeira',buy:'Lista de compras',alerts:'Alertas do dia',popular:'Mais utilizados'};
export type Section=keyof typeof blocks;
export type Preferences={
  simple:boolean;favorites:string[];hidden:Section[];keys:Record<string,string>;visits:Record<string,number>;
};
export const preferenceId=(scope:DeskScope)=>'tr-control:v3:'+scope.employee+':'+scope.co+':'+scope.br;
export function readPreferences(raw:string,options:Shortcut[]):Preferences{
  const allowed=new Set(options.map(o=>o.slug));
  const defaults=options.some(o=>o.slug==='stock/desk')?['stock/desk','finance/desk','stock/desk?tab=scan','finance/desk?tab=entries']:
    ['products','commercial','pos'];
  const prefs:Preferences={simple:false,favorites:defaults.filter(s=>allowed.has(s)),hidden:[],visits:{},keys:{}};
  try{
    const value=JSON.parse(raw);
    if(!value||typeof value!=='object'||Array.isArray(value))return prefs;
    prefs.simple=value.simple===true;
    if(Array.isArray(value.favorites)){
      prefs.favorites=Array.from(new Set<string>(value.favorites.filter((s:unknown)=>typeof s==='string'&&allowed.has(s)))).slice(0,12);
    }
    if(Array.isArray(value.hidden)){
      prefs.hidden=(Object.keys(blocks) as Section[]).filter(k=>value.hidden.includes(k));
    }
    for(const s of allowed){
      const key=value.keys?.[s],count=value.visits?.[s];
      if(typeof key==='string'&&/^[A-Z0-9]$/.test(key)&&!Object.values(prefs.keys).includes(key))prefs.keys[s]=key;
      if(Number.isSafeInteger(count)&&count>0)prefs.visits[s]=Math.min(count,1000000);
    }
  }catch{/* Use defaults on the first visit or after a damaged setting. */}
  return prefs;
}
export function popular(prefs:Preferences){
  return Object.keys(prefs.visits).filter(s=>!['search','overview'].includes(s))
    .sort((a,b)=>prefs.visits[b]-prefs.visits[a]).slice(0,5);
}
export function workspacePath(path:string,base:string,options:Shortcut[]){
  if(!path.startsWith(base+'/'))return null;
  const slug=path.slice(base.length+1);
  return options.find(o=>o.slug===slug)?.slug??
    options.filter(o=>slug.startsWith(o.slug+'/')).sort((a,b)=>b.slug.length-a.slug.length)[0]?.slug??null;
}
export function showInSimple(slug:string,prefs:Preferences){
  return !prefs.simple||['overview','commercial','products','pos','stock/desk','finance/desk','training','search'].includes(slug)
    ||prefs.favorites.includes(slug);
}
export type SearchHit={id:string;title:string;detail:string|null;amount:number|null};
export const searchLabels={product:'Produtos e serviços',customer:'Clientes',entry:'Contas',supplier:'Fornecedores',
  purchase:'Compras',sale:'Vendas',order:'Pedidos',quote:'Orçamentos',invoice:'Notas de entrada',fiscal:'Documentos fiscais'};
export type SearchKind=keyof typeof searchLabels;
export type Results=Partial<Record<SearchKind,{count:number;items:SearchHit[]}>>;
export function resultPath(kind:SearchKind,row:SearchHit,manager:boolean){
  const id=encodeURIComponent(row.id);
  return ({
    product:'products/'+id,customer:manager?'customers/'+id:'commercial?q='+encodeURIComponent(row.title.slice(0,120))+'#clientes',
    entry:'finance/desk?entry='+id,supplier:'stock/desk?supplier='+id,purchase:'purchases?request='+id+'#registros',
    sale:'pos/sales/'+id,order:'orders/'+id,quote:'quotes/'+id,invoice:'nfe-imports/'+id,fiscal:'fiscal/'+id,
  })[kind];
}
export type HistoryRow={id:string;actor:string|null;mine:boolean;at:string;action:string;ref:string|null;
  product:string|null;entry:string|null;count:number|null;total:number|null;original:string|null;can_check:boolean};
export type HistoryData={count:number;items:HistoryRow[]};
export type Practice={ready:boolean;product?:string;second?:string;sale?:string|null;sku?:string};
