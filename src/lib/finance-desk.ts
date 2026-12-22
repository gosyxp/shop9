import {dayPlus,type Named} from './desk.ts';

export const financeTabs={
  summary:'Visão geral',calendar:'Calendário',entries:'Pagar e receber',late:'Cobranças',
  cards:'Cartões',cash:'Caixa e sócios',profit:'Resultado e metas',
};
export const entryViews={open:'Em aberto',overdue:'Vencidos',today:'Vencem hoje',undated:'Sem data',settled:'Liquidados',cancelled:'Cancelados',all:'Todos'};
export const kinds={income:'Receber',expense:'Pagar'};
export type FinanceFilter={tab:string;month:string;day:string;entry:string;q:string;kind:string;view:string;all:string;page:number};
export type Kind=keyof typeof kinds;
export type FinanceAction='create'|'settle'|'renegotiate'|'due'|'contact'|'document'|'cancel'|'review'|'target'|
  'draw'|'undoDraw'|'plan'|'assign'|'deposit'|'account';
export type CashDay={day:string;incoming:number;outgoing:number;cards:number;count?:number};
export type BranchPosition=Named&{
  available:number;receivable:number;payable:number;delinquent:number;overdue:number;cards:number;late_cards:number;
  undated_in:number;undated_out:number;missing:number;uncertain:number;fees:number;cash_issues:number;discrepancies:number;
  sales:number;profit:number;cost:number;loss:number;previousSales:number;previousCost:number;previousMissing:number;
  target:{sales:number;fixed:number;margin:number;breakEven:number}|null;
  calendar:CashDay[];forecast:CashDay[];
};
export type Position={branches:BranchPosition[];today:string;month:string};
export type Account=Named&{kind:'cash'|'bank'|'other';balance:number;method:string|null};
export type Entry={id:string;description:string;kind:Kind;amount:number;paid:number;due:string|null;late:number;
  status:'open'|'settled'|'cancelled';created:string;counterparty:string|null;category:string|null;source:string;
  phone:string|null;customer:string|null;customer_id:string|null;part:number|null;parts:number|null;
  agreement:boolean;follow_up:string|null;reversible:boolean;selected:number|null;
  schedule:{part:number;parts:number;due:string;remaining:number}[];
  terms:{reason:string;amount:number;parts:number;due:string;at:string}[];
  contacts:{note:string;next:string|null;at:string}[];files:{id:string;name:string;size:number}[];
};
export type EntryDraft={description:string;kind:Kind;amount:number;due:string;parts:number;category:string;party:string};
export type Method='credit_card'|'debit_card';
export type Card={payment:string;sale:string;method:Method;reference:string;provider:string|null;fee_bps:number|null;
  part:number;parts:number;due:string;gross:number;fee:number;net:number;reviewed:number|null;ready:boolean};
export type Plan=Named&{method:Method;fee_bps:number;delay_days:number;preferred:boolean};
export type FinanceData={
  today:string;month:string;accounts:Account[];count?:number;entries?:Entry[];cardCount?:number;cards?:Card[];plans?:Plan[];
  ages?:Record<number,{count:number;amount:number}>;
  deposits?:{id:string;reference:string;part:number;gross:number;actual:number;expected:number;account:string;at:string;reason:string|null}[];
  draws?:{id:string;created:string;account:string;partner:string;amount:number;reason:string;reversed:boolean}[];
  sessions?:(Named&{closed_at:string;expected:number;counted:number;variance:number;reason:string|null})[];
  items?:(Named&{sku:string|null;kind:string;unit:string;sold:number;revenue:number;cost:number|null;profit:number|null})[];
};
export const statuses={open:'Em aberto',settled:'Liquidado',cancelled:'Cancelado'};
export const methods:Record<Method,string>={debit_card:'Débito',credit_card:'Crédito'};
export const datesOf=(month:string)=>{
  const last=new Date(month+'T12:00:00Z');last.setUTCMonth(last.getUTCMonth()+1,0);
  return Array.from({length:last.getUTCDate()},(_,i)=>dayPlus(month,i));
};
export function shiftMonth(date:string,months:number){
  const day=Number(date.slice(-2)),d=new Date(date.slice(0,7)+'-01T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth()+months+1,0);
  d.setUTCDate(Math.min(day,d.getUTCDate()));
  return d.toISOString().slice(0,10);
}
export function installments(total:number,due:string,parts:number){
  if(!Number.isSafeInteger(total)||!Number.isInteger(parts)||parts<1||parts>48||parts>total||
    !/^\d{4}-\d{2}-\d{2}$/.test(due)||due<'1900-01-01'||due>'2200-12-31'||!Number.isFinite(Date.parse(due))||
    new Date(due).toISOString().slice(0,10)!==due||shiftMonth(due,parts-1)>'2200-12-31')return [];
  return Array.from({length:parts},(_,i)=>({amount:Math.floor(total/parts)+(i<total%parts?1:0),due:shiftMonth(due,i)}));
}

export function totalPosition(position:Position){
  const {branches,today,month}=position;
  const sum=(key:keyof BranchPosition)=>branches.reduce((n,b)=>n+Number(b[key]),0);
  const series=(key:'forecast'|'calendar',dates:string[])=>{
    const map=new Map<string,CashDay>();
    for(const row of branches.flatMap(b=>b[key])){
      const v=map.get(row.day)??{day:row.day,incoming:0,outgoing:0,cards:0,count:0};
      v.incoming+=row.incoming;v.outgoing+=row.outgoing;v.cards+=row.cards;v.count=(v.count??0)+(row.count??0);
      map.set(row.day,v);
    }
    let balance=sum('available');
    return dates.map(day=>{
      const row=map.get(day)??{day,incoming:0,outgoing:0,cards:0,count:0};
      balance+=row.incoming+row.cards-row.outgoing;
      return {...row,balance};
    });
  };
  const forecast=series('forecast',Array.from({length:91},(_,i)=>dayPlus(today,i)));
  const goal=branches.reduce((n,b)=>n+(b.target?.sales??0),0);
  const complete=branches.every(b=>!!b.target);
  return {
    available:sum('available'),receivable:sum('receivable'),payable:sum('payable'),delinquent:sum('delinquent'),
    overdue:sum('overdue'),cards:sum('cards'),lateCards:sum('late_cards'),undatedIn:sum('undated_in'),undatedOut:sum('undated_out'),
    discrepancies:sum('discrepancies'),cashIssues:sum('cash_issues'),uncertain:sum('uncertain'),missing:sum('missing'),
    profit:sum('profit'),sales:sum('sales'),loss:sum('loss'),cost:sum('cost'),fees:sum('fees'),
    previousSales:sum('previousSales'),previousCost:sum('previousCost'),previousMissing:sum('previousMissing'),
    goal:complete?goal:0,reached:complete&&goal?100*sum('sales')/goal:null,
    breakEven:complete?branches.reduce((n,b)=>n+b.target!.breakEven,0):null,
    forecast,negative:forecast.find(d=>d.balance<0),calendar:series('calendar',datesOf(month)),
  };
}
export type Totals=ReturnType<typeof totalPosition>;
export function whatsappDraft(entry:Entry,company:string,amount:string,due:string){
  const person=entry.customer||entry.counterparty;
  return 'Olá'+(person?', '+person:'')+'! Aqui é da '+company+'. Tudo bem? Consta em aberto o valor de '+amount+
    ' referente a '+entry.description+(entry.due?', com vencimento em '+due:'')+
    '. Podemos combinar uma data para o pagamento? Se já pagou, por favor desconsidere esta mensagem. Obrigado!';
}
