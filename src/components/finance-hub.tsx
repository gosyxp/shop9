'use client';

import {useState} from 'react';
import Link from 'next/link';
import {controlAction,type ControlCommand} from '@/app/control-actions';
import {formatMoney as money} from '@/lib/money';
import {ExportCsvButton} from '@/components/export-csv-button';
import {demoBatch,matchCandidates,parseStatement,readDemoBatch,type StatementLine,type Transaction,type Slip} from '@/lib/bank-files';

type Seller={seller_id:string;seller_name:string;net_cents:number;goal_cents:number;commission_estimated_cents:number;booked:number;settled:number};
type Report={loss:number;fees:number;uncertain:number;profit:number;sales:number;returns:number;cost:number;missing:number;interest:number;opening:number;
  days:{day:string;incoming:number;outgoing:number;actual:number}[];
  groups:{center_name:string;account_name:string;kind:string;amount:number}[];sellers:Seller[]};
type Entry={id:string;kind:string;description:string;amount_cents:number;paid_cents:number;source_kind:string;counterparty:string|null;
  center_id:string|null;ledger_id:string|null;due_at:string|null;created_at:string};
export type HubData={asOf:number;companyId:string;branchId:string;tab:string;month:string;today:string;demo:boolean;
  accounts:{id:string;name:string}[];dimensions:{id:string;name:string;code:string;kind:string}[];
  entries:Entry[];billing:Record<string,{part:number;parts:number;amount:number}>;report:Report;transactions:Transaction[];slips:Slip[];
  attempts:{id:string;reference:string;status:string;amount_cents:number;method:string;sale_id:string|null;expires_at:string;installments:number}[]};
type Run=(command:ControlCommand)=>Promise<boolean>;
type Controls={data:HubData;run:Run;busy:boolean};
const key=()=>crypto.randomUUID();
const day=(iso:string|null)=>iso?iso.slice(0,10).split('-').reverse().join('/'):'Sem vencimento';
const base=(data:HubData)=>`/app/${data.companyId}/${data.branchId}`;
const value=(form:FormData,name:string)=>String(form.get(name)??'').trim();
function download(text:string,name:string){
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
  a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function Metric({name,cents}:{name:string;cents:number}) {
  return <div className="hub-metric"><span>{name}</span><strong className={cents<0?'negative':''}>{money(cents)}</strong></div>;
}
function Results({report:r,month,today,path}:{path:string;report:Report;month:string;today:string}){
  const [selected,select]=useState(()=>Math.max(0,r.days.findIndex(d=>d.day===today))),[center,choose]=useState('');
  const net=r.sales-r.returns,gross=net-r.cost;
  const income=r.groups.reduce((sum,g)=>sum+(g.kind==='income'?g.amount:0),0);
  const expenses=r.groups.reduce((sum,g)=>sum+(g.kind==='expense'?g.amount:0),0);
  const operational=gross+income-expenses-r.loss,final=r.profit;
  const rows:[string,number,boolean?][]=[
    ['Vendas concluídas',r.sales],['Devoluções',-r.returns],['Vendas líquidas',net,true],
    ['Custo das mercadorias vendidas',-r.cost],['Lucro bruto',gross,true],
    ['Outras receitas',income],['Despesas operacionais',-expenses],['Perdas, avarias e vencimentos',-r.loss],
    ['Resultado operacional',operational,true],
    ['Juros e descontos líquidos',r.interest],['Taxas de cartão',-r.fees],['Resultado gerencial',final,true]];
  const cash=r.days.map((d,i)=>({...d,balance:r.days.slice(0,i+1).reduce((s,m)=>s+m.actual+m.incoming-m.outgoing,r.opening)}));
  const selectedDay=cash[selected];
  const high=Math.max(0,...cash.map(d=>d.balance)),low=Math.min(0,...cash.map(d=>d.balance));
  const extent=Math.max(1,high-low);
  const axis=high===low?50:4+(high/extent)*92;
  const groups=r.groups.filter(g=>!center||center===g.center_name);
  const balance=groups.reduce((n,g)=>n+(g.kind==='income'?g.amount:-g.amount),0);
  return <>
    <section className="hub-grid">
      <Metric name="Vendas líquidas" cents={net}/><Metric name="Lucro bruto" cents={gross}/>
      <Metric name="Resultado gerencial" cents={final}/><Metric name="Saldo contábil projetado no fim do mês" cents={cash.at(-1)?.balance??0}/>
    </section>
    <div className="hub-split">
      <section className="hub-panel">
        <div className="hub-head"><h2>DRE gerencial · {month.split('-').reverse().join('/')}</h2>
          <ExportCsvButton rows={[[month,'Valor em centavos'],...rows.map(([name,v])=>[name,v])]} filename={`DRE-${month}.csv`}/></div>
        <table><tbody>{rows.map(([name,cents,bold])=><tr className={bold?'total':''} key={name}><td>{name}</td><td className={cents<0?'negative':bold?'positive':''}>{money(cents||0)}</td></tr>)}</tbody></table>
        {r.missing>0&&<p role="alert" className="hub-note">{r.missing} movimentos sem custo. O lucro é provisório.</p>}
        {r.uncertain>0&&<p className="hub-note">{r.uncertain} repasse(s) sem taxa definida. O lucro é provisório.</p>}
        <p>As taxas de cartão são estimadas até a conferência e pertencem ao mês da venda. O custo entra quando a mercadoria sai. As compras para estoque e a baixa dos títulos não entram de novo. Impostos só aparecem quando lançados. Esta visão não substitui a contabilidade.</p>
        <button className="secondary" type="button" onClick={()=>window.print()}>Imprimir resultado</button>
      </section>
      <section className="hub-panel">
        <div className="hub-head"><h2>Fluxo de caixa diário</h2><ExportCsvButton filename={`Fluxo-${month}.csv`} rows={[
          ['Dia','Realizado (centavos)','A receber','A pagar','Saldo projetado'],...cash.map(d=>[d.day,d.actual,d.incoming,d.outgoing,d.balance])]}/></div>
        <p>Saldo contábil inicial de caixa e bancos <b>{money(r.opening)}</b>. Inclui os lançamentos de cartão na venda e as parcelas em aberto no mês. Veja o <Link className="hub-link" href={path}>caixa disponível e a previsão de repasses</Link>.</p>
        <div className="ledger-chart" role="group" aria-label="Saldo previsto por dia">
          <div aria-hidden="true" className="ledger-zero" style={{top:axis+'%'}}/>
          {cash.map((d,i)=>{
            const height=Math.abs(d.balance)/extent*92;
            return <button type="button" key={d.day} title={`${day(d.day)} · ${money(d.balance)}`} aria-label={`${day(d.day)} · ${money(d.balance)}`}
              data-loss={d.balance<0} aria-pressed={i===selected} onClick={()=>select(i)}>
              <span style={{top:(d.balance>0?axis-height:axis)+'%',height:height+'%'}}/>
            </button>;
          })}
        </div>
        <div className="ledger-range"><small>Dia 1</small><small>Referência de R$ 0,00</small><small>Dia {cash.length}</small></div>
        <label>Consultar dia do mês
          <select value={selected} onChange={e=>select(Number(e.target.value))}>
            {cash.map((d,i)=><option value={i} key={d.day}>{day(d.day)} · {money(d.balance)}</option>)}
          </select>
        </label>
        {selectedDay&&<div className="hub-note" aria-live="polite"><strong>{day(selectedDay.day)} · Saldo {money(selectedDay.balance)}</strong><br/>
          Realizado {money(selectedDay.actual)} · A receber {money(selectedDay.incoming)} · A pagar {money(selectedDay.outgoing)}</div>}
        <div className="hub-scroll"><table><thead><tr><th>Dia</th><th>Realizado</th><th>Receber</th><th>Pagar</th><th>Saldo</th></tr></thead>
          <tbody>{cash.filter(d=>d.actual||d.incoming||d.outgoing).map(d=><tr key={d.day}>
            <td>{day(d.day).slice(0,5)}</td><td>{money(d.actual)}</td><td>{money(d.incoming)}</td><td>{money(d.outgoing)}</td><td>{money(d.balance)}</td></tr>)}</tbody></table></div>
        {!cash.some(d=>d.actual||d.incoming||d.outgoing)&&<p>Sem movimentos previstos neste mês.</p>}
      </section>
    </div>
    <section className="hub-panel">
      <div className="hub-head"><h2>Receitas e despesas por centro</h2>
        <label>Centro de custo<select value={center} onChange={e=>choose(e.target.value)}><option value="">Todos os centros</option>
          {[...new Set(r.groups.map(g=>g.center_name))].map(n=><option key={n}>{n}</option>)}</select></label></div>
      <p>Lançamentos manuais, comissões e recorrências. As vendas e o custo dos produtos aparecem na DRE acima.</p>
      <div className="hub-scroll"><table><thead><tr><th>Centro</th><th>Conta</th><th>Natureza</th><th>Valor</th></tr></thead><tbody>
        {groups.map((g,i)=><tr key={i}><td>{g.center_name}</td><td>{g.account_name}</td><td>{g.kind==='income'?'Receita':'Despesa'}</td><td>{money(g.amount)}</td></tr>)}
        <tr className="total"><td colSpan={3}>Saldo dos lançamentos</td><td>{money(balance)}</td></tr>
      </tbody></table></div>
    </section>
  </>;
}
function Dimensions({data:d,run,busy}:Controls){
  return <>
    <section className="hub-panel"><h2>Plano de contas e centros de custo</h2>
      <p>Crie um centro para cada setor. Use códigos como 3.1 e 3.1.01 para organizar as contas.</p>
      <form className="hub-row" onSubmit={async e=>{
        e.preventDefault();const el=e.currentTarget,f=new FormData(el);
        if(await run({action:'dimension',kind:value(f,'kind') as 'center'|'expense'|'income',code:value(f,'code'),name:value(f,'name')}))el.reset();
      }}>
        <label>Tipo<select name="kind"><option value="center">Centro de custo</option><option value="expense">Conta de despesa</option><option value="income">Conta de receita</option></select></label>
        <label>Código<input name="code" placeholder="LOJA" maxLength={20} required/></label>
        <label>Nome<input name="name" placeholder="Loja e atendimento" minLength={2} maxLength={80} required/></label>
        <button disabled={busy}>Adicionar</button>
      </form>
      <div className="hub-row">{d.dimensions.map(m=><span className="hub-chip" key={m.id}>{m.kind==='center'?'Centro':m.kind==='income'?'Receita':'Despesa'} · {m.code} · {m.name}</span>)}</div>
    </section>
    <section className="hub-panel"><h2>Classificar lançamentos</h2>
      <p>Escolha o centro e a conta de cada lançamento. A classificação não altera o valor registrado.</p>
      {d.entries.map(e=><div className="hub-entry" key={e.id}>
        <div><strong>{e.description}</strong><small>{e.kind==='expense'?'A pagar':'A receber'} · {day(e.due_at)} · {money(e.amount_cents)}</small></div>
        <form className="hub-row" onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);
          void run({action:'classify',entry:e.id,center:value(form,'center')||null,plan:value(form,'plan')||null})}}>
          {(['center','plan'] as const).map(t=><label key={t}>{t==='center'?'Centro':'Conta'}
            <select name={t} defaultValue={(t==='center'?e.center_id:e.ledger_id)??''}><option value="">Não atribuído</option>
            {d.dimensions.filter(v=>v.kind===(t==='center'?'center':e.kind)).map(v=><option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}</select></label>)}
          <button disabled={busy}>Salvar</button>
        </form></div>)}
      {!d.entries.length&&<p>Nenhum título encontrado.</p>}
    </section>
  </>;
}
function Commissions({data:d,run,busy}:Controls){
  return <section className="hub-panel"><div className="hub-head"><h2>Comissões e metas do mês</h2>
    <Link className="hub-link" href={base(d)+'/salespeople'}>Vendedores e regras</Link></div>
    <p>O cálculo preserva a taxa de cada venda e desconta devoluções. Confira a diferença antes de criar o título. Uma diferença negativa gera um ajuste a receber.</p>
    {d.report.sellers.map(s=>{
      const diff=s.commission_estimated_cents-s.booked;
      return <div key={s.seller_id} className="hub-entry"><div>
        <strong>{s.seller_name} · {money(s.net_cents)} vendidos</strong>
        <small>Meta {money(s.goal_cents)} {s.goal_cents>0&&`· ${Math.round(100*s.net_cents/s.goal_cents)}% alcançados`}</small>
        <small>Comissão {money(s.commission_estimated_cents)} · Lançada {money(s.booked)} · Liquidada {money(s.settled)}</small>
      </div>
      {diff!==0?<form className="hub-row" onSubmit={e=>{e.preventDefault();void run({action:'commission',seller:s.seller_id,
        amount:diff,due:value(new FormData(e.currentTarget),'due'),month:d.month+'-01',key:key()})}}>
        <label>Vencimento<input type="date" name="due" defaultValue={d.today} required/></label>
        <button disabled={busy}>{diff>0?'Lançar':'Ajustar'} {money(Math.abs(diff))}</button>
      </form>:<span className="hub-chip">Sem diferença</span>}
      </div>;
    })}
    {!d.report.sellers.length&&<p>Cadastre o vendedor e sua comissão antes de associá-lo à venda.</p>}
    <Link className="hub-link" href={base(d)+'/finance?entryQuery=comiss#contas'}>Pagar, receber ou conferir comissões na tesouraria</Link>
  </section>;
}

function BankAccount({data:d,account,choose}:{data:HubData;account:string;choose:(v:string)=>void}){
  return d.accounts.length?<label>Conta bancária<select value={account} onChange={e=>choose(e.target.value)}>
    {d.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>:
    <Link className="hub-link" href={base(d)+'/finance#bancos'}>Cadastrar uma conta bancária na tesouraria</Link>;
}
function Statement({data:d,run,busy}:Controls){
  const [account,choose]=useState(d.accounts[0]?.id??''),[lines,setLines]=useState<StatementLine[]>([]);
  const [selected,setSelected]=useState<string[]>([]),[error,fail]=useState('');
  const tx=d.transactions.filter(t=>t.account_id===account);
  const suggestions=matchCandidates(lines,tx);
  const matches=lines.flatMap((l,i)=>suggestions[i].matches.some(t=>t.id===selected[i])?[{...l,transaction_id:selected[i]}]:[]);
  const duplicates=matches.length!==new Set(matches.map(m=>m.transaction_id)).size;
  const reset=()=>{setSelected([]);setLines([]);fail('')};
  function preview(text:string){
    const rows=parseStatement(text);setLines(rows);
    setSelected(matchCandidates(rows,tx).map(s=>s.selected));
  }
  const example=()=>['data;valor;referencia;descricao',...tx.slice(0,10).map(t=>`${t.day};${(t.delta_cents/100).toFixed(2)};TR-${t.id};Extrato de teste`)].join('\r\n');
  return <>
    <section className="hub-panel"><div className="hub-head"><h2>Conciliar extrato OFX ou CSV</h2>
      <BankAccount data={d} account={account} choose={id=>{reset();choose(id)}}/></div>
      <p>O extrato é lido no dispositivo. Sugestões automáticas exigem valor e dia iguais, sem ambiguidade. Para datas próximas, confira o lançamento manualmente em até cinco dias de diferença.</p>
      <div className="hub-note">CSV com quatro colunas separadas por ponto e vírgula<br/><code>data;valor;referencia;descricao</code><br/><code>12/12/2026;-25,00;TX101;Despesa</code></div>
      <div className="hub-row">
        <label>Extrato de uma conta · até 250 linhas<input type="file" accept=".ofx,.csv" disabled={!account||busy}
          onChange={async e=>{
            const f=e.target.files?.[0];e.target.value='';reset();
            if(!f)return;
            try{if(f.size>1048576)throw Error('O arquivo excede 1 MB.');preview(await f.text())}
            catch(err){fail((err as Error).message)}
          }}/></label>
        {d.demo&&<button className="secondary" disabled={!tx.length||busy} onClick={()=>{reset();preview(example())}}>Usar extrato de exemplo</button>}
      </div>
      {error&&<p role="alert" className="negative">{error}</p>}
      {!tx.length&&<p>Não há lançamentos bancários pendentes nesta conta no período. {d.demo?'Simule uma venda Pix ou uma baixa bancária e escolha a conta usada.':''}</p>}
      {tx.length>0&&<p>{tx.length} movimentos pendentes nesta conta. {d.transactions.length===2000?'A lista mostra os 2.000 últimos movimentos do período.':''}</p>}
      {lines.length>0&&<>
        <div className="hub-scroll"><table className="bank-list"><thead><tr><th>Extrato</th><th>Valor</th><th>Movimento interno</th></tr></thead>
          <tbody>{lines.map((l,i)=><tr key={l.reference}>
            <td><strong>{day(l.date)} · {l.reference}</strong><small className="block">{l.description}</small></td>
            <td className="money">{money(l.amount)}</td>
            <td><select aria-label={`Lançamento para ${l.reference}`} disabled={!suggestions[i].matches.length||busy} value={selected[i]??''} onChange={e=>setSelected(selected.map((prev,j)=>i===j?e.target.value:prev))}>
              <option value="">{suggestions[i].matches.length?'Ignorar ou escolher':'Sem correspondência'}</option>
              {suggestions[i].matches.map(t=><option value={t.id} key={t.id}>{day(t.day)} · {t.description} · {t.id.slice(0,8)}</option>)}
            </select></td>
          </tr>)}</tbody></table></div>
        <div className="hub-row">
          <button disabled={busy||duplicates||!matches.length} onClick={async()=>{
            if(await run({action:'bank',account,rows:matches.map(m=>({...m,request:key()}))}))reset();
          }}>Confirmar {matches.length} de {lines.length} vínculos</button>
          <button disabled={busy} className="secondary" onClick={reset}>Descartar prévia</button>
          {duplicates&&<p role="alert" className="negative">Escolha cada lançamento uma única vez.</p>}
        </div></>}
    </section>
    {d.demo&&<section className="hub-panel"><h2>Últimas tentativas do caixa</h2><p>Os dados abaixo são de treinamento. Só as vendas finalizadas entram no financeiro.</p>
      {d.attempts.map(t=>{
        const status=['pending','approved'].includes(t.status)&&new Date(t.expires_at).valueOf()<d.asOf?'expired':t.status;
        const labels:Record<string,string>={expired:'Expirada',posted:'Registrada',approved:'Aprovada',pending:'Aguardando',declined:'Recusada',cancelled:'Cancelada'};
        return <div className="hub-entry" key={t.id}><div><strong>{t.method==='pix'?'Pix':t.method==='credit_card'?'Crédito':'Débito'} · {money(t.amount_cents)} · {t.installments}x</strong>
          <small>{t.reference}</small></div><span className="hub-chip">{labels[status]??status}</span>
          {t.sale_id&&<Link className="hub-link" href={base(d)+'/pos/sales/'+t.sale_id}>Comprovante</Link>}
        </div>;
      })}
      {!d.attempts.length&&<Link className="hub-link" href={base(d)+'/pos'}>Simular um pagamento no caixa</Link>}
    </section>}
  </>;
}
function Billing({data:d,run,busy}:Controls){
  const [account,choose]=useState(d.accounts[0]?.id??''),[batch,setBatch]=useState<Slip[]>([]),[error,fail]=useState('');
  const issued=d.slips.filter(s=>s.status==='issued'),open=issued.slice(0,250);
  const pending=d.entries.filter(e=>!open.some(s=>s.entry_id===e.id));
  if(!d.demo)return <section className="hub-panel"><h2>Boletos bancários</h2><p>A emissão depende do convênio com o banco e da homologação da carteira. As contas a receber estão disponíveis na tesouraria.</p></section>;
  return <>
    <section className="hub-panel"><div className="hub-head"><h2>Boletos de demonstração</h2><BankAccount data={d} account={account} choose={choose}/></div>
      <p className="hub-note">Treinamento sem cobrança. Escolha uma conta a receber com vencimento. Nenhum dado será enviado ao banco.</p>
      {issued.length>250?<p role="status">Há mais de 250 cobranças abertas. Liquide ou cancele títulos do lote abaixo para acessar os seguintes e emitir novos boletos.</p>:pending.map(e=>{
        const next=d.billing[e.id],amount=next?.amount??e.amount_cents-e.paid_cents;
        return <div className="hub-entry" key={e.id}><div><strong>{e.description} · {money(amount)}</strong>
        <small>{e.counterparty} · {day(e.due_at)}{next&&` · Acordo, parcela ${next.part} de ${next.parts}`}</small></div>
        <button disabled={!e.due_at||busy} onClick={()=>void run({action:'issue',entry:e.id,slip:null,account:null,amount,key:key()})}>Gerar boleto de teste</button>
      </div>})}
      {!pending.length&&issued.length<=250&&<Link className="hub-link" href={base(d)+'/finance#bancos'}>Criar conta a receber com vencimento</Link>}
    </section>
    <section className="hub-panel"><h2>Cobranças abertas · {open.length}{issued.length>250?' mais próximas do vencimento':''}</h2>
      {open.map(s=><div key={s.id} className="hub-entry"><div><strong>{money(s.amount_cents)} · {day(s.due_at)}</strong>
        <small>{s.reference}</small></div>
        <a className="hub-link" href={base(d)+'/finance/control/slip/'+s.id}>Baixar PDF</a>
        <button disabled={busy||!account} onClick={()=>void run({action:'settle',entry:s.entry_id,slip:s.id,amount:Number(s.amount_cents),account,key:key()})}>Simular recebimento</button>
        <button className="secondary" disabled={busy} onClick={()=>void run({action:'cancel',entry:s.entry_id,slip:s.id,amount:Number(s.amount_cents),account:null,key:key()})}>Cancelar boleto</button>
      </div>)}
      {open.length>0&&<>
        <p>Teste o envio e a baixa em lote com arquivos de 400 posições no formato interno do TR Control. O formato bancário depende da carteira contratada.</p>
        <div className="hub-row">
          <button className="secondary" onClick={()=>download(demoBatch(open,'ENVIO'),'remessa-teste.txt')}>Baixar remessa de teste</button>
          <button className="secondary" onClick={()=>download(demoBatch(open,'RETORNO'),'retorno-teste.txt')}>Gerar retorno de teste</button>
          <label>Carregar retorno<input type="file" accept=".txt" onChange={async e=>{
            const f=e.target.files?.[0];e.target.value='';setBatch([]);fail('');if(!f)return;
            try{if(f.size>150000)throw Error('Arquivo muito grande.');setBatch(readDemoBatch(await f.text(),open))}
            catch(err){fail((err as Error).message)}
          }}/></label>
        </div>
        {error&&<p role="alert" className="negative">{error}</p>}
        {!!batch.length&&<button disabled={busy||!account} onClick={async()=>{
          if(await run({action:'batch',account,rows:batch.map(s=>({...s,key:key()}))}))setBatch([]);
        }}>Confirmar recebimento de {batch.length} {batch.length===1?'título':'títulos'} · {money(batch.reduce((n,s)=>n+Number(s.amount_cents),0))}</button>}
      </>}
      <details><summary>Últimas cobranças encerradas</summary>{d.slips.filter(s=>s.status!=='issued').slice(0,20).map(s=>
        <div className="hub-entry" key={s.id}><strong>{s.reference}</strong><span>{money(s.amount_cents)} · {s.status==='paid'?'Liquidada':'Cancelada'}</span></div>)}</details>
    </section>
  </>;
}
export function FinanceHub({data}:{data:HubData}){
  const [busy,setBusy]=useState(false),[notice,notify]=useState<{text:string;error?:boolean}>();
  const run:Run=async cmd=>{
    if(busy)return false;setBusy(true);notify(undefined);
    try{
      const result=await controlAction(data.companyId,data.branchId,cmd);
      notify({text:result.error??result.message??'Confira os dados.',error:!!result.error});return !result.error;
    }catch{notify({text:'Conexão interrompida. Consulte os registros antes de repetir.',error:true});return false}
    finally{setBusy(false)}
  };
  const props={data,run,busy};
  return <>
    {(notice||busy)&&<div className="hub-status print:hidden" role={notice?.error?'alert':'status'}>{busy?'Conferindo lançamentos…':notice?.text}</div>}
    {data.demo&&['banco','cobrancas'].includes(data.tab)&&<section className="hub-panel print:hidden">
      <div className="hub-head"><div><b>Praticar o financeiro</b>
        <p>Cada exemplo cria uma mensalidade a receber de R$ 109,90 e uma despesa paga de R$ 23,50 no Banco Escola. Os valores entram nos relatórios de teste.</p></div>
        <button className="secondary" type="button" disabled={busy} onClick={()=>void run({action:'exercise',key:key()})}>Criar exemplo financeiro</button>
      </div>
    </section>}
    {data.tab==='centros'?<Dimensions {...props}/>:data.tab==='comissoes'?<Commissions {...props}/>:
      data.tab==='banco'?<Statement key={data.accounts[0]?.id} {...props}/>:data.tab==='cobrancas'?<Billing key={data.accounts[0]?.id} {...props}/>:<Results path={base(data)+'/finance/desk'} key={data.month} report={data.report} month={data.month} today={data.today}/>}
  </>;
}
