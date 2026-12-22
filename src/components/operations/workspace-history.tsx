'use client';

import Link from 'next/link';
import {postStock} from '@/app/stock-desk-actions';
import {countLabel,basePath,momentBR,makeQuery,type DeskScope,amount} from '@/lib/desk';
import {formatMoney} from '@/lib/money';
import type {HistoryData,HistoryRow} from '@/lib/workspace';
import {Pager,useOperation} from './shared';

const actions:Record<string,string>={
  'new.product':'Produto cadastrado','new.customer':'Cliente cadastrado','new.supplier':'Fornecedor cadastrado',
  'demo.practice':'Exemplos de treino criados','stock.supplier':'Fornecedor cadastrado','stock.offer':'Cotação registrada',
  'stock.import':'Produtos importados','stock.invoice':'NF-e recebida','stock.order':'Pedido de compra','stock.address':'Endereço alterado','stock.lot':'Lote identificado',
  'stock.loss':'Baixa de estoque','stock.reverse':'Estorno de estoque','stock.transfer':'Transferência',
  'stock.prices':'Preços alterados','stock.undoPrices':'Preços restaurados','stock.kit':'Composição salva',
  'stock.assemble':'Montagem de kit','stock.openCount':'Inventário aberto','stock.count':'Contagem registrada',
  'stock.intake':'Entrada de estoque','stock.receive':'Compra recebida',
  'finance.create':'Títulos registrados','finance.settle':'Baixa financeira','finance.renegotiate':'Renegociação',
  'finance.due':'Vencimento alterado','finance.contact':'Contato de cobrança','finance.document':'Comprovante anexado',
  'finance.cancel':'Estorno financeiro','finance.review':'Caixa conferido','finance.target':'Meta definida',
  'finance.draw':'Retirada de sócio','finance.undoDraw':'Retirada estornada','finance.plan':'Plano de taxas salvo',
  'finance.assign':'Plano de taxas vinculado','finance.deposit':'Conferência de repasse','finance.account':'Conta cadastrada',
};
const domains:Record<string,string>={stock_movements:'Movimentação',financial_entries:'Título',products:'Produto',
  stock_balances:'Saldo de estoque',sales:'Venda',purchase_requests:'Compra',sale_payments:'Pagamento',cash_sessions:'Caixa',
  financial_transactions:'Transação',financial_settlements:'Baixa',sale_lines:'Item de venda',commercial_documents:'Documento comercial'};
function label(action:string){
  const [,table,verb]=action.split('.');
  const verbs:Record<string,string>={INSERT:'Inclusão',UPDATE:'Alteração',DELETE:'Exclusão'};
  if(action.startsWith('audit.'))return (verbs[verb]||verb)+' · '+(domains[table]||table.replaceAll('_',' '));
  return actions[action]||action;
}
function route(r:HistoryRow){
  if(r.action==='stock.invoice')return '/nfe-imports/'+r.ref;
  if(r.entry)return '/finance/desk?entry='+r.entry;
  if(r.action==='new.product')return '/products/'+r.ref;
  if(r.action==='new.customer')return '/customers/'+r.ref;
  if(r.action==='new.supplier'||r.action==='stock.supplier')return '/stock/desk?supplier='+r.ref;
  if(r.product)return '/stock/desk?product='+r.product;
  if(r.action.startsWith('stock.'))return '/stock/desk'+(r.action==='stock.prices'||r.action==='stock.undoPrices'?'?tab=pricing':'');
  if(r.action.startsWith('finance.')){
    if(['finance.draw','finance.undoDraw','finance.review'].includes(r.action))return '/finance/desk?tab=cash';
    if(['finance.deposit','finance.assign','finance.plan'].includes(r.action))return '/finance/desk?tab=cards';
    return '/finance/desk?tab=entries';
  }
  return null;
}
const groups={'':'Todas da V3',stock:'Estoque',finance:'Financeiro',new:'Cadastros rápidos',demo:'Treino',audit:'Auditoria da filial'};
export function Activity({scope,history,demo,group,page}:{scope:DeskScope;history:HistoryData;demo:boolean;group:string;page:number}){
  const base=basePath(scope);
  const link=(group:string,page=1)=>base+'/overview'+makeQuery({tab:'history',group,page});
  const op=useOperation<'undoPrices'>(scope,postStock);
  return <section className="hub-panel"><h2>Histórico de operações · {history.count}</h2>
    <div className="ops-chips">{Object.entries(groups).filter(([g])=>demo||g!=='demo').map(([g,name])=>
      <Link className="hub-link" href={link(g)} key={g} aria-current={g===group?'page':undefined}>{name}</Link>)}</div>
    <p>{group==='audit'?'Registros de inclusão, alteração e exclusão identificados pela filial. Cada operação pode gerar vários registros.':
      'As correções ficam no histórico. Abra a ficha para estornar os movimentos e títulos permitidos. Alterações de preço exigem que o lote permaneça intacto.'}</p>
    {op.notice}
    {history.items.map(r=>{
      const path=route(r);
      return <article className="ops-title" key={r.id}><div className="hub-head">
        <div><strong>{label(r.action)}</strong><small>{momentBR(r.at)} · {r.mine?'Você':r.actor?'Usuário '+r.actor.slice(0,8):'Sistema'}</small>
          <small>Operação {r.id}{r.ref&&r.ref!==r.id?' · Registro '+r.ref:''}</small>
          {r.original&&<small>Referente a {r.original}</small>}</div>
        <div className="ops-chips">
          {r.count!=null&&r.count>1&&<span>{amount(r.count)} itens</span>}{r.total!=null&&<strong>{formatMoney(r.total)}</strong>}
          {path&&<Link className="hub-link" href={base+path}>Consultar</Link>}
          {r.can_check&&<button className="secondary" disabled={op.pending} onClick={()=>op.run('undoPrices',{operation:r.id},
            'Preços restaurados.','Restaurar o lote de '+momentBR(r.at)+(r.count==null?'':' com '+countLabel(r.count,'produto'))+'?')}>Desfazer lote</button>}
        </div>
      </div></article>;
    })}
    {!history.items.length&&<p>Não há registros nesta página.</p>}
    <Pager page={page} size={30} count={history.count} href={n=>link(group,n)}/>
  </section>;
}
