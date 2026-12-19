import type {Named} from './desk';
export type Offer={supplier:string|null;name:string;price:number;previous:number|null;quoted:string;source:string};
export type StockItem=Named&{
  sku:string|null;barcode:string|null;unit:string;category:string|null;price:number;purchase:number|null;
  minimum:number;maximum:number|null;on_hand:number;available:number;pending:number;ordered:number;
  sold:number;daily:number;days_left:number|null;target:number;suggested:number;revenue:number;cost:number|null;
  local_qty:number;book_value:number|null;expires:string|null;expiring:number;expired:number;
  aisle:string|null;shelf:string|null;slot:string|null;offers:Offer[];abc:string;idle:boolean;below:boolean;kit:boolean;
};
export type StockData={
  today:string;count:number;items:StockItem[];suppliers:Named[];categories:Named[];branches:Named[];
  metrics:Record<'products'|'value'|'unpriced'|'short'|'expired'|'lots'|'below'|'higher'|'idle'|'tied'|'buy'|'needed'|'unknown',number>;
  inventory:{id:string;blind:boolean;title:string}|null;
  prices:{id:string;created:string;count:number;mine:boolean;undone:boolean}[];
};
export type ComponentLine=Named&{sku:string|null;unit:string;qty:number;cost:number|null;stock:number};
export type Story={count:number;last_cost:number|null;destinations:string[];
  history:{id:string;kind:string;reason:string|null;reference:string|null;at:string;qty:number;before:number;after:number;
    total:number|null;actor:string;mine:boolean;location:string;reversible:boolean;lots:string|null}[];
  lots:{id:string;lot:string;expires:string;qty:number}[];parts:ComponentLine[]};
export type ScanMatch=Named&{sku:string|null;barcode:string|null;unit:string;price:number;cost:number|null;
  line:string|null;first:number|null;second:number|null;exact:boolean};
export type StockFilter={view:string;q:string;category:string;supplier:string;page:number;tab:string;sort:string;product:string;history:number};
export type StockAction='supplier'|'offer'|'order'|'address'|'lot'|'loss'|'reverse'|'transfer'|'prices'|'undoPrices'|
  'kit'|'assemble'|'openCount'|'count'|'intake'|'receive';
export const stockTabs={list:'Produtos',scan:'Entrada e contagem',buy:'Reposição',pricing:'Preços e etiquetas',analysis:'Curva ABC'};
export const stockViews={all:'Todos os itens',buy:'Comprar agora',short:'Até 7 dias de saldo',lots:'Vencem em até 30 dias',expired:'Vencidos',
  idle:'Sem venda há 90 dias',below:'Abaixo do custo',higher:'Fornecedor aumentou',kit:'Kits',A:'Classe A',B:'Classe B',C:'Classe C'};
export const shelf=(p:StockItem)=>[p.aisle&&'Corredor '+p.aisle,p.shelf&&'Prat. '+p.shelf,p.slot&&'Pos. '+p.slot].filter(Boolean).join(' · ');
