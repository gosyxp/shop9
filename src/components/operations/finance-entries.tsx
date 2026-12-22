'use client';

import Link from 'next/link';
import {useState} from 'react';
import {CalendarPlus,FileSpreadsheet,Paperclip,MessagesSquare} from 'lucide-react';
import {exportFinancePage,readFinanceFile} from '@/app/finance-desk-actions';
import {type Account,type Entry,type EntryDraft,type Kind,statuses,kinds,installments,entryViews,whatsappDraft} from '@/lib/finance-desk';
import {countLabel,basePath,dateBR,decimalBR,makeQuery,momentBR} from '@/lib/desk';
import {formatMoney as money,parseMoney} from '@/lib/money';
import {Pager,askForm,value} from './shared';
import {SavedFilters} from './saved-filters';
import type {FinanceTools} from './finance-desk';

export function AccountSelect({accounts,label='Conta'}:{accounts:Account[];label?:string}){
  return <label>{label}<select name="account" required defaultValue={accounts.length===1?accounts[0].id:''}>
    <option value="">Escolha uma conta</option>
    {accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {money(a.balance)}</option>)}
  </select></label>;
}
export function AccountForm({op}:Pick<FinanceTools,'op'>){
  return <details><summary>Cadastrar conta</summary>
    <form className="hub-row" onSubmit={askForm((f,node)=>op.run('account',{name:value(f,'name'),kind:value(f,'kind')},
      'Conta cadastrada.',undefined,()=>node.reset()))}>
      <label>Nome da conta<input name="name" required minLength={2} maxLength={80}/></label>
      <label>Tipo<select name="kind"><option value="bank">Banco</option><option value="cash">Caixa</option></select></label>
      <button disabled={op.pending}>Cadastrar conta</button>
    </form></details>;
}

export function FinanceCreate({data,op,filter}:FinanceTools){
  const [cost,price]=useState(''),[parts,split]=useState(1),[due,select]=useState(data.today);
  const [imported,load]=useState<EntryDraft[]>([]);
  const preview=installments(parseMoney(cost)??0,due,parts);
  const submit=askForm((f,node)=>{
    const kind=value(f,'kind'),total=parseMoney(cost);
    if(!preview.length||!total)return op.fail('Informe um valor positivo, uma data válida e até 48 parcelas de pelo menos um centavo.');
    const rows=[{kind,amount:total,due,description:value(f,'description'),party:value(f,'party'),category:value(f,'category'),parts}];
    op.run('create',{rows},'Lançamento registrado em '+countLabel(parts,'parcela')+'.',
      'Registrar '+money(total)+' a '+kinds[kind as Kind].toLowerCase()+' em '+countLabel(parts,'parcela')+'?',()=>{
        node.reset();price('');split(1);select(data.today);
      });
  });
  return <section id="novo" className="hub-panel">
    <h2 className="ops-inline"><CalendarPlus size={19}/> Novo lançamento</h2>
    <form className="ops-stack" onSubmit={submit}>
      <div className="hub-grid">
        <label>Operação<select name="kind" defaultValue={filter.kind==='income'?'income':'expense'}>
          <option value="expense">Pagar</option><option value="income">Receber</option></select></label>
        <label>Descrição<input name="description" placeholder="Ex. aluguel" required minLength={3} maxLength={200}/></label>
        <label>Valor total (R$)<input inputMode="decimal" required placeholder="0,00" value={cost} onChange={e=>price(e.target.value)}/></label>
        <label>Primeiro vencimento<input type="date" required min="1900-01-01" max="2200-12-31" value={due} onChange={e=>select(e.target.value)}/></label>
        <label>Parcelas mensais<input type="number" required min={1} max={48} value={parts||''} onChange={e=>split(Number(e.target.value))}/></label>
        <label>Cliente ou fornecedor<input name="party" maxLength={160}/></label>
        <label>Categoria<input name="category" maxLength={80}/></label>
        <button disabled={op.pending}>Registrar lançamento</button>
      </div>
      {parts>1&&preview.length>0&&<div className="ops-chips">{preview.map((p,i)=><span key={p.due} className="hub-chip">{i+1} · {dateBR(p.due)} · {money(p.amount)}</span>)}</div>}
    </form>
    <details>
      <summary><FileSpreadsheet size={18}/> Importar lançamentos por Excel</summary>
      <p>Use a primeira aba do modelo, com até 150 linhas e 500 parcelas no total. Revise antes de importar. Cada confirmação cria novos títulos.</p>
      <div className="hub-row">
        <button className="secondary" type="button" onClick={async()=>{
          const {financeHeaders}=await import('@/lib/finance-sheet');
          const {downloadSheet}=await import('@/lib/workbook');
          downloadSheet('Modelo financeiro',[financeHeaders,['Pagar','Conta de luz',123.45,data.today,1,'Exemplo','Energia'],
            ['Receber','Mensalidade',90,data.today,3,'Exemplo','Serviços']]);
        }}>Baixar modelo financeiro</button>
        <label>Selecionar Excel<input type="file" accept=".xlsx" disabled={op.pending} onChange={async e=>{
          const file=e.target.files?.[0];e.target.value='';load([]);if(!file)return;
          if(file.size>2000000)return op.fail('Use um arquivo de até 2 MB.');
          try{const {parseEntries}=await import('@/lib/finance-sheet');load(parseEntries(new Uint8Array(await file.arrayBuffer())))}
          catch(err){op.fail(err instanceof Error?err.message:'Confira o arquivo Excel.')}
        }}/></label>
      </div>
      {imported.length>0&&<>
        <div className="hub-scroll ops-preview"><table><thead><tr><th>Tipo</th><th>Descrição</th><th>Vencimento</th><th>Parcelas</th><th>Total</th></tr></thead>
          <tbody>{imported.map((e,i)=><tr key={i}><td>{kinds[e.kind]}</td><td>{e.description}<small className="block">{e.party}</small></td>
            <td>{dateBR(e.due)}</td><td>{e.parts}</td><td>{money(e.amount)}</td></tr>)}</tbody></table></div>
        <button disabled={op.pending} onClick={()=>op.run('create',{rows:imported},'Importação financeira concluída.',
          'Confirmar '+countLabel(imported.length,'linha')+' e '+countLabel(imported.reduce((n,i)=>n+i.parts,0),'parcela')+'?',()=>load([]))}>Confirmar importação financeira</button>
      </>}
    </details>
  </section>;
}

export function FinanceExport({data,op,filter,scope}:FinanceTools){
  const [busy,set]=useState(false),[block,select]=useState(0);
  const count=data.count||0,blocks=Math.ceil(count/5000);
  async function save(){
    set(true);
    try{
      const {downloadSheet}=await import('@/lib/workbook');
      const isProfit=filter.tab==='profit';
      const lines:(number|string|null)[][]=[];
      const max=Math.min(5000,count-block*5000);
      const seen=new Set<string>();
      for(let n=0;n<Math.ceil(max/500);n++){
        const page=await exportFinancePage({...scope,...filter,page:block*10+n+1});
        if(!page||page.count!==count)throw Error();
        if(isProfit){
          for(const i of page.items||[]){seen.add(i.id);lines.push([i.name,i.sku,i.unit,i.sold,i.revenue/100,i.cost==null?null:i.cost/100,i.profit==null?null:i.profit/100])}
        }else{
          for(const e of page.entries||[]){seen.add(e.id);lines.push([kinds[e.kind],e.description,e.amount/100,e.due,e.parts||1,e.customer||e.counterparty,e.category,
            statuses[e.status],e.paid/100,e.status==='open'?(e.amount-e.paid)/100:0,e.late/100,e.id])}
        }
      }
      if(seen.size!==max)throw Error();
      downloadSheet((isProfit?'Margem ':'Títulos ')+filter.month.slice(0,7)+(blocks>1?' parte '+(block+1):''),[
        isProfit?['Produto','SKU','Unidade','Venda líquida','Receita','Custo','Lucro bruto']:
          ['Tipo','Descrição','Valor','Vencimento','Parcelas','Pessoa','Categoria','Situação','Baixado','Em aberto','Vencido','Identificador'],...lines]);
    }catch{op.fail('Atualize a lista antes de exportar o arquivo.')}
    finally{set(false)}
  }
  return <div className="hub-row">
    {blocks>1&&<label>Parte<select value={block} onChange={e=>select(Number(e.target.value))}>
      {Array.from({length:blocks},(_,i)=><option key={i} value={i}>{i*5000+1} a {Math.min(count,(i+1)*5000)}</option>)}</select></label>}
    <button type="button" className="secondary" disabled={busy||!count} onClick={save}>{busy?'Exportando…':'Exportar Excel'}</button>
  </div>;
}

const identity=(e:Entry)=>({entry:e.id,expected:e.amount-e.paid,prior:e.due});
const rowFor=(e:Entry,amount=e.amount-e.paid)=>({id:e.id,amount,expected:e.amount-e.paid,due:e.due});
const balance=(e:Entry)=>e.amount-e.paid;
function Documents({e,tools:{scope,op}}:{e:Entry;tools:FinanceTools}){
  const [busy,set]=useState(false);
  async function download(id:string){
    set(true);
    try{
      const doc=await readFinanceFile({...scope,id});
      if(!doc)throw Error();
      const bytes=Uint8Array.from(atob(doc.content),c=>c.charCodeAt(0));
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([bytes],{type:doc.mime}));
      const ext=doc.mime==='application/pdf'?'pdf':doc.mime==='image/png'?'png':'jpg';
      a.download=doc.name.replace(/\.[^.]*$/,'').replace(/[^\p{L}0-9 _-]/gu,'_')+'.'+ext;
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }catch{op.fail('Não foi possível recuperar o documento desta filial.')}
    finally{set(false)}
  }
  async function attach(file:File){
    if(file.size>524288||file.size<16||!['image/png','image/jpeg','application/pdf'].includes(file.type))
      return op.fail('Use PDF, PNG ou JPEG de até 512 KB.');
    set(true);
    try{
      const bytes=new Uint8Array(await file.arrayBuffer());
      let raw='';
      for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
      op.run('document',{entry:e.id,mime:file.type,name:file.name.slice(0,120),content:btoa(raw)},
        'Comprovante anexado.','Anexar '+file.name+' ao título '+e.description+'? Em demonstração, use somente documentos fictícios.');
    }catch{op.fail('Não foi possível ler o documento.')}
    finally{set(false)}
  }
  return <details><summary><Paperclip size={17}/> Comprovantes · {e.files.length}</summary>
    {e.files.map(f=><div key={f.id}><button type="button" className="secondary" disabled={busy} onClick={()=>download(f.id)}>
      Baixar {f.name} · {Math.ceil(f.size/1024)} KB</button></div>)}
    {e.status!=='cancelled'&&e.files.length<5&&<label>Anexar PDF, PNG ou JPEG de até 512 KB
      <input type="file" disabled={busy||op.pending} accept="image/png,image/jpeg,application/pdf" onChange={ev=>{
        const file=ev.target.files?.[0];ev.target.value='';if(file)void attach(file);
      }}/></label>}
  </details>;
}

function Collection({e,tools:{op,company}}:{e:Entry;tools:FinanceTools}){
  const draft=whatsappDraft(e,company,money(e.late||e.schedule[0]?.remaining||balance(e)),dateBR(e.due));
  const [text,set]=useState(draft);
  return <details><summary><MessagesSquare size={18}/> Cobrança pelo WhatsApp</summary>
    <label>Mensagem para revisar<textarea aria-label="Mensagem para revisar" value={text} rows={4} onChange={ev=>set(ev.target.value)}/></label>
    <div className="hub-head">
      <button type="button" className="secondary" disabled={!text.trim()} onClick={async()=>{
        try{await navigator.clipboard.writeText(text);op.message('Mensagem copiada. Escolha o destinatário no WhatsApp e confira antes de enviar.')}
        catch{op.fail('Seu navegador não permitiu a cópia. Selecione a mensagem para copiar manualmente.')}
      }}>Copiar mensagem</button>
      <small>{e.phone||'Telefone não cadastrado'} · Envio manual pelo WhatsApp</small>
    </div>
    <form className="hub-grid" onSubmit={askForm((f,node)=>op.run('contact',{...identity(e),note:value(f,'note'),next:value(f,'next')||undefined},
      'Contato registrado.',undefined,()=>node.reset()))}>
      <label>Resultado do contato<input name="note" minLength={3} maxLength={300} required/></label>
      <label>Próximo contato<input type="date" name="next"/></label>
      <button disabled={op.pending}>Registrar contato</button>
    </form>
    {e.contacts.map(note=><p key={note.at}>{momentBR(note.at)} · {note.note}{note.next?' · Retorno '+dateBR(note.next):''}</p>)}
  </details>;
}
function Renegotiate({e,tools:{data,op}}:{e:Entry;tools:FinanceTools}){
  const [parts,set]=useState(2),[due,pick]=useState(data.today);
  const preview=installments(balance(e),due,parts);
  return <details>
    <summary>Renegociar saldo</summary>
    <p>O saldo de {money(balance(e))} será redistribuído sem novos juros. O acordo preserva as baixas e cancela boletos de treino ainda abertos.</p>
    <form className="hub-grid" onSubmit={askForm(f=>op.run('renegotiate',{...identity(e),due,parts,reason:value(f,'reason')},
      'Acordo registrado no calendário.','Reprogramar o saldo pendente em '+countLabel(parts,'parcela')+' a partir de '+dateBR(due)+'?'))}>
      <label>Primeira data do acordo<input type="date" required min={data.today} value={due} onChange={ev=>pick(ev.target.value)}/></label>
      <label>Parcelas do acordo<input type="number" min="1" max="48" required value={parts||''} onChange={ev=>set(Number(ev.target.value))}/></label>
      <label>Motivo do acordo<input name="reason" required minLength={5} maxLength={250}/></label>
      <button disabled={op.pending||!preview.length}>Confirmar acordo</button>
    </form>
    <div className="ops-chips">{preview.map(p=><span key={p.due} className="hub-chip">{dateBR(p.due)} · {money(p.amount)}</span>)}</div>
  </details>;
}

function Title({e,tools,check}:{e:Entry;tools:FinanceTools;check?:React.ReactNode}){
  const {filter,data,scope,op}=tools;
  const open=e.status==='open',income=e.kind==='income';
  const base=basePath(scope),current=balance(e);
  return <article className="ops-title">
    <div className="hub-head">
      <div>{check}<strong>{e.description}</strong>{e.parts!=null&&e.parts>1&&<span> · {e.part}/{e.parts}</span>}
        <small>{[kinds[e.kind],e.customer||e.counterparty,e.category,statuses[e.status]].filter(Boolean).join(' · ')}</small>
        {e.follow_up&&<small>Retorno {dateBR(e.follow_up)}</small>}</div>
      <div><strong className={open?(income?'positive':'negative'):''}>{money(e.selected??(open?current:e.amount))}</strong>
        <small>{dateBR(filter.day||e.due)}{e.paid>0?' · Baixado '+money(e.paid):''}</small></div>
    </div>
    {e.late>0&&<strong className="negative">{money(e.late)} em atraso há {countLabel(Math.round((Date.parse(data.today)-Date.parse(e.due!))/86400000),'dia')}</strong>}
    {open&&e.schedule.length>0&&<div className="ops-chips">{e.schedule.map(p=><span key={p.part} className="hub-chip">
      {p.part}/{p.parts} · {dateBR(p.due)} · {money(p.remaining)}</span>)}</div>}
    {filter.tab==='calendar'?<Link className="hub-link" href={base+'/finance/desk?entry='+e.id}>Consultar título</Link>:<>
      {open&&<details><summary>{income?'Receber valor':'Pagar valor'}{e.agreement?' do acordo':''}</summary>
        <form className="hub-grid" onSubmit={askForm(f=>{
          const amount=parseMoney(value(f,'amount'));
          if(!amount||amount>current)return op.fail('Informe um valor entre um centavo e o saldo em aberto.');
          op.run('settle',{account:value(f,'account'),kind:e.kind,rows:[rowFor(e,amount)]},
            'Baixa registrada.',kinds[e.kind]+' '+money(amount)+' de '+e.description+'? A operação registra a baixa localmente.');
        })}>
          <AccountSelect accounts={data.accounts}/>
          <label>Valor a baixar (R$)<input name="amount" inputMode="decimal" required defaultValue={decimalBR(e.schedule[0]?.remaining??current)}/></label>
          <button disabled={op.pending}>Confirmar baixa</button>
        </form>
        <Link className="hub-link" href={base+'/finance#contas'}>Baixa com juros ou desconto na Tesouraria</Link>
      </details>}
      {open&&income&&<Collection e={e} tools={tools}/>}
      {open&&!e.agreement&&<details><summary>Editar vencimento</summary>
        <form className="hub-row" onSubmit={askForm(f=>op.run('due',{...identity(e),due:value(f,'due')},'Vencimento alterado.',
          'Alterar a data e cancelar eventual boleto de treino com vencimento diferente?'))}>
          <label>Novo vencimento<input type="date" name="due" required defaultValue={e.due||''}/></label><button disabled={op.pending}>Salvar data</button>
        </form>
      </details>}
      {open&&<Renegotiate e={e} tools={tools}/>}
      <Documents e={e} tools={tools}/>
      <details><summary>Histórico e origem</summary>
        <small>Registrado em {momentBR(e.created)} · {e.id}</small>
        <p>Total {money(e.amount)} · {e.source==='sale_payment'?'Venda':e.source==='purchase_receipt'?'Compra':e.source==='recurring'?'Recorrência':e.source==='sale_refund'?'Devolução':'Lançamento'}</p>
        {e.customer_id&&<Link className="hub-link" href={base+'/customers/'+e.customer_id}>Abrir cliente</Link>}
        {e.terms.map(t=><p key={t.at}>{momentBR(t.at)} · Acordo de {money(t.amount)} em {countLabel(t.parts,'parcela')} desde {dateBR(t.due)} · {t.reason}</p>)}
        {!open&&e.contacts.map(c=><p key={c.at}>{momentBR(c.at)} · {c.note}</p>)}
        {e.reversible&&<form className="hub-row" onSubmit={askForm(f=>op.run('cancel',{entry:e.id,amount:e.amount,paid:e.paid,reason:value(f,'reason')},
          'Título estornado com registro no histórico.','Cancelar este título e reverter todas as baixas dele? O histórico será mantido.'))}>
          <label>Motivo do estorno<input name="reason" minLength={5} maxLength={250} required/></label>
          <button className="secondary" disabled={op.pending}>Estornar título</button>
        </form>}
      </details>
    </>}
  </article>;
}

export function FinanceEntries(tools:FinanceTools){
  const {scope,filter,data,href,op}=tools;
  const {page,tab,entry}=filter,late=tab==='late',calendar=tab==='calendar';
  const path=basePath(scope)+'/finance/desk';
  const [checked,choose]=useState<string[]>([]);
  const entries=data.entries||[],selected=entries.filter(e=>checked.includes(e.id)&&e.status==='open');
  const [prepay,includeFuture]=useState(false);
  const pick=(ids:string[])=>{choose(ids);includeFuture(false)};
  const installment=(e:Entry)=>e.late||e.schedule[0]?.remaining||balance(e);
  const hasFuture=selected.some(e=>installment(e)<balance(e));
  const toSettle=(e:Entry)=>prepay?balance(e):installment(e);
  const total=selected.reduce((v,e)=>v+toSettle(e),0);
  const toggle=(id:string,yes:boolean)=>pick(yes?[...checked,id]:checked.filter(v=>v!==id));
  const batch=askForm(f=>{
    if(!selected.length)return;
    const kind=selected[0].kind;
    op.run('settle',{kind,account:value(f,'account'),rows:selected.map(e=>rowFor(e,toSettle(e)))},'Baixa em lote concluída.',
      kinds[kind]+' '+countLabel(selected.length,'título')+', total de '+money(total)+'?'+(hasFuture&&prepay?' Inclui o saldo integral dos acordos selecionados.':''),
      ()=>pick([]));
  });
  return <section className="hub-panel" id="titulos">
    <div className="hub-head"><h2>{calendar?'Vencimentos':late?'Clientes em atraso':entry?'Detalhes do título':'Contas'} · {data.count||0}</h2>
      {!calendar&&!entry&&<FinanceExport {...tools}/>}
      {entry&&<Link className="hub-link" href={path+'?tab=entries'}>Todas as contas</Link>}
    </div>
    {!calendar&&!entry&&<>
      <form className="hub-row" method="get" action={path+'#titulos'}>
        <input type="hidden" name="tab" value={tab}/>
        <label className="ops-grow">Título ou pessoa<input type="search" name="q" maxLength={120} defaultValue={filter.q}/></label>
        {!late&&<>
          <label>Operação<select name="kind" defaultValue={filter.kind}><option value="all">Todas</option>
            <option value="income">Receber</option><option value="expense">Pagar</option></select></label>
          <label>Situação<select name="view" defaultValue={filter.view}>{Object.entries(entryViews).map(([v,label])=>
            <option key={v} value={v}>{label}</option>)}</select></label>
        </>}
        <button>Filtrar títulos</button>
      </form>
      <div className="hub-head"><SavedFilters scope={scope} path={path} query={makeQuery({...filter,page:1})}/>
        <Link className="hub-link" href={path+'?tab='+tab}>Limpar filtros</Link></div>
      {late&&<div className="ops-facts">{[[1,7],[8,30],[31,60],[61,Infinity]].map(([min,max])=>{
        const group=data.ages?.[min];
        return <div key={min}><small>{isFinite(max)?min+' a '+max+' dias':'Mais de 60 dias'}</small>
          <strong>{money(group?.amount||0)}</strong><small>{countLabel(group?.count||0,'parcela')} no filtro</small></div>;
      })}</div>}
      <AccountForm op={op}/>
      <div className="hub-head"><small>Selecione títulos da mesma operação para confirmar em grupo.</small>
        <div className="ops-chips">
          {(['expense','income'] as const).map(k=>{
            const group=entries.filter(e=>e.kind===k&&e.status==='open');
            return group.length>0&&<button type="button" key={k} className="secondary"
              onClick={()=>pick(group.every(e=>checked.includes(e.id))?[]:group.map(e=>e.id))}>
              {group.every(e=>checked.includes(e.id))?'Limpar seleção':'Selecionar a '+kinds[k].toLowerCase()}</button>;
          })}
        </div>
      </div>
      {selected.length>0&&<form className="hub-row ops-selected" onSubmit={batch}>
        <strong>{countLabel(selected.length,'título')} · {money(total)}</strong>
        {hasFuture&&<div>
          <small>Nos acordos, a baixa cobre as parcelas atrasadas ou a próxima, quando em dia.</small>
          <label className="ops-check"><input type="checkbox" checked={prepay} onChange={e=>includeFuture(e.target.checked)}/>Quitar também o restante dos acordos</label>
        </div>}
        <AccountSelect accounts={data.accounts} label="Conta para a baixa em lote"/>
        <button disabled={op.pending}>Baixar em lote</button>
      </form>}
    </>}
    {entries.map(e=><Title key={e.id+':'+e.due+':'+e.paid} e={e} tools={tools} check={!calendar&&!entry&&e.status==='open'?
      <input className="ops-select-entry" type="checkbox" aria-label={'Selecionar '+e.description} checked={checked.includes(e.id)}
        disabled={!!selected.length&&selected[0].kind!==e.kind} onChange={ev=>toggle(e.id,ev.target.checked)}/>:null}/>)}
    {!entries.length&&<p>Nenhum título para este filtro.</p>}
    <Pager page={page} count={data.count||0} size={30} href={page=>href({page})+'#titulos'}/>
  </section>;
}
