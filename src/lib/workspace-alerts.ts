import {amount,countLabel,dateBR} from './desk.ts';
import type {StockData,StockItem} from './stock-desk.ts';
import {formatMoney as money} from './money.ts';
import type {Totals} from './finance-desk.ts';

type Priority='urgent'|'attention'|'check';
export type Notice={title:string;body:string;href:string;priority:Priority};
const percent=(n:number)=>amount(Math.round(n*10)/10)+'%';
const products=(n:number)=>countLabel(n,'produto');
export function notices(m:StockData['metrics'],t:Totals,higher:StockItem[]){
  const list:Notice[]=[];
  const add=(priority:Priority,title:string,body:string,href:string)=>list.push({priority,title,body,href});
  if(t.negative)add('urgent','Saldo negativo previsto em '+dateBR(t.negative.day),
    money(t.negative.balance)+' no fim do dia. Confira os vencimentos e repasses.',
    'finance/desk?tab=calendar&month='+t.negative.day.slice(0,7)+'&day='+t.negative.day);
  if(m.expired)add('urgent','Lotes vencidos',products(m.expired)+' com unidades vencidas. Separe a mercadoria e registre a baixa.',
    'stock/desk?view=expired');
  if(m.short)add('urgent','Risco de falta',products(m.short)+' com saldo esgotado ou cobertura de até 7 dias. Confira os pedidos em aberto.',
    'stock/desk?view=short&sort=days');
  if(m.below)add('urgent','Preço abaixo do custo',products(m.below)+' com preço de venda inferior ao custo de aquisição. Revise as margens.',
    'stock/desk?tab=pricing&view=below');
  if(t.discrepancies)add('urgent','Divergências de cartão',countLabel(t.discrepancies,'repasse')+' com diferença entre o valor esperado e o informado.',
    'finance/desk?tab=cards');
  if(t.cashIssues)add('urgent','Fechamentos com diferença',countLabel(t.cashIssues,'caixa')+' para conferir. Registre a justificativa.',
    'finance/desk?tab=cash');
  if(t.overdue)add('urgent','Contas a pagar vencidas',money(t.overdue)+' em aberto. Confira antes de pagar.',
    'finance/desk?tab=entries&kind=expense&view=overdue');
  if(t.delinquent)add('attention','Clientes em atraso',money(t.delinquent)+' em parcelas vencidas. Revise a cobrança ou proponha um acordo.',
    'finance/desk?tab=late');
  if(t.lateCards)add('attention','Repasses atrasados',money(t.lateCards)+' com prazo de recebimento ultrapassado. Compare com o extrato.',
    'finance/desk?tab=cards');
  if(m.lots)add('attention','Validade próxima',products(m.lots)+' com lotes que vencem nos próximos 30 dias. Priorize a saída dos mais próximos.',
    'stock/desk?view=lots');
  if(m.higher){
    const offers=higher.flatMap(p=>p.offers.filter(q=>q.previous&&q.price>q.previous)
      .map(q=>({name:q.name,product:p.name,change:100*(q.price/q.previous!-1)})));
    const top=offers.sort((a,b)=>b.change-a.change)[0];
    add('attention','Custo maior no fornecedor',products(m.higher)+' com aumento.'+(top?
      ' '+top.name+' aumentou '+percent(top.change)+' em '+top.product+'.':'')+' Compare as cotações.',
      'stock/desk?view=higher');
  }
  if(t.previousSales>0&&t.sales>0&&!t.previousMissing&&!t.missing){
    const current=100*(1-t.cost/t.sales),previous=100*(1-t.previousCost/t.previousSales);
    if(Math.round(current*10)<Math.round(previous*10))add('attention','Queda na margem bruta',
      'De '+percent(previous)+' no mês anterior para '+percent(current)+' no mês em curso. Veja os produtos de menor margem.',
      'finance/desk?tab=profit');
  }
  if(m.idle)add('check','Estoque parado',money(m.tied)+' de custo conhecido em '+products(m.idle)+' sem venda há 90 dias.',
    'stock/desk?view=idle');
  if(t.undatedOut||t.undatedIn)add('check','Títulos sem vencimento',
    money(t.undatedOut)+' a pagar e '+money(t.undatedIn)+' a receber. Complete as datas para melhorar a projeção.',
    'finance/desk?tab=entries&view=undated');
  if(t.uncertain)add('check','Taxas por definir',countLabel(t.uncertain,'repasse')+' do mês sem plano de taxas. Confira os valores líquidos.',
    'finance/desk?tab=cards');
  if(t.missing)add('check','Lucro parcial',countLabel(t.missing,'movimento')+' sem custo no mês. Confira os produtos e ajuste o cadastro para as próximas vendas.',
    'finance/desk?tab=profit');
  return list;
}
