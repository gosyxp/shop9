import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { FinanceForm } from '@/components/finance-form';
import { ReconciliationForm } from '@/components/reconciliation-form';
import { RecurringManager } from '@/components/recurring-manager';
import { FinanceExpenseReport, type ExpenseMonth } from '@/components/finance-expense-report';
import { QuickExpenseForm } from '@/components/quick-expense-form';
import { ExpenseInsights, type ExpenseInsightsData } from '@/components/expense-insights';
import { FinanceTitaniumOverview, type FinanceTitaniumData } from '@/components/finance-titanium-overview';
import { z } from 'zod';
import './finance-r21.css';

export const metadata={title:'Gestão financeira'};
type Account={id:string;name:string;kind:string;active:boolean};
type Entry={id:string;kind:string;status:string;description:string;amount_cents:number;paid_cents:number;due_at:string|null;counterparty:string|null;category:string|null;responsible_name:string|null;source_kind:string;created_at:string};
const displayDate=(value:string|Date|null)=>value?new Date(value).toLocaleDateString('pt-BR',{timeZone:'UTC'}):'Não definido';
export default async function FinancePage({params,searchParams}: {params:Promise<{companyId:string;branchId:string}>;searchParams:Promise<{month?:string;category?:string;expenseStatus?:string;q?:string;responsible?:string;payment?:string;from?:string;to?:string;overviewFrom?:string;overviewTo?:string;entryStatus?:string;entryKind?:string;entryPage?:string;entryQuery?:string}>}){
  const {companyId,branchId}=await params;
  const filters=await searchParams;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const {data:timeZone,error:zoneError}=await supabase.rpc('company_timezone',{p_company_id:companyId});
  if(zoneError)throw new Error('Não foi possível obter o fuso horário da empresa.');
  const zone=typeof timeZone==='string'?timeZone:'America/Sao_Paulo';
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const monthParts=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit'}).formatToParts(new Date());
  const defaultMonth=`${monthParts.find(part=>part.type==='year')?.value}-${monthParts.find(part=>part.type==='month')?.value}`;
  const month=/^\d{4}-(0[1-9]|1[0-2])$/.test(filters.month??'')?filters.month!:defaultMonth;
  const category=(filters.category??'').trim().slice(0,80);
  const expenseStatus=['open','settled'].includes(filters.expenseStatus??'')?filters.expenseStatus!:'all';
  const q=(filters.q??'').trim().slice(0,120),responsible=(filters.responsible??'').trim().slice(0,120);
  const payment=['all','open','cash','bank','other'].includes(filters.payment??'')?filters.payment!:'all';
  const from=z.iso.date().safeParse(filters.from).success?filters.from!:'';
  const to=z.iso.date().safeParse(filters.to).success?filters.to!:'';
  const overviewFrom=z.iso.date().safeParse(filters.overviewFrom).success?filters.overviewFrom!:`${today.slice(0,7)}-01`;
  const overviewTo=z.iso.date().safeParse(filters.overviewTo).success?filters.overviewTo!:today;
  if(overviewFrom>overviewTo||Date.parse(overviewTo)-Date.parse(overviewFrom)>366*86400000)
    throw new Error('Informe um período gerencial válido de até 366 dias.');
  if((from&&!to)||(!from&&to)||(from&&to&&(from>to||Date.parse(to)-Date.parse(from)>366*86400000)))
    throw new Error('Informe um período válido de até 366 dias.');
  const entryStatus=z.enum(['all','open','settled','cancelled']).catch('all').parse(filters.entryStatus);
  const entryKind=z.enum(['all','income','expense']).catch('all').parse(filters.entryKind);
  const entryQuery=z.string().trim().max(120).catch('').parse(filters.entryQuery);
  const page=z.coerce.number().int().min(1).max(1000000).catch(1).parse(filters.entryPage);
  const pageSize=50,offset=(page-1)*pageSize;
  let ledger=supabase.from('financial_entries')
    .select('id,kind,status,description,amount_cents,paid_cents,due_at,counterparty,category,responsible_name,source_kind,created_at',{count:'exact'})
    .eq('company_id',companyId).eq('branch_id',branchId);
  if(entryStatus!=='all')ledger=ledger.eq('status',entryStatus);
  if(entryKind!=='all')ledger=ledger.eq('kind',entryKind);
  if(entryQuery)ledger=ledger.ilike('description','%'+entryQuery.replace(/[\\%_]/g,char=>'\\'+char)+'%');
  const pageLink=(next:number)=>{
    const search=new URLSearchParams({entryStatus,entryKind,entryQuery,entryPage:String(next)});
    return `/app/${companyId}/${branchId}/finance?${search}#contas`;
  };
  const [accountResult,entryResult,expenseResult,summaryResult,balanceResult,reconciliationResult,recurringResult,insightsResult,overviewResult]=await Promise.all([
    supabase.from('financial_accounts').select('id,name,kind,active').eq('company_id',companyId).eq('branch_id',branchId).order('name'),
    ledger.order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+pageSize-1),
    supabase.rpc('finance_expense_month',{p_company_id:companyId,p_branch_id:branchId,p_month:month+'-01',p_status:expenseStatus,p_category:category}),
    supabase.rpc('finance_scope_summary',{p_company_id:companyId,p_branch_id:branchId,p_from:today,p_to:today}),
    supabase.rpc('account_balances',{p_company_id:companyId,p_branch_id:branchId}),
    supabase.rpc('unreconciled_bank_transactions',{p_company_id:companyId,p_branch_id:branchId,p_limit:50}),
    supabase.from('financial_recurring_rules').select('id,kind,description,amount_cents,day_of_month,active,starts_on,ends_on').eq('company_id',companyId).eq('branch_id',branchId).order('created_at',{ascending:false}).limit(100),
    supabase.rpc('expense_insights',{p_company_id:companyId,p_branch_id:branchId,p_query:q,p_category:category,
      p_responsible:responsible,p_payment:payment,p_from:from||null,p_to:to||null,p_limit:100}),
    supabase.rpc('finance_titanium_overview',{p_company_id:companyId,p_branch_id:branchId,p_from:overviewFrom,p_to:overviewTo}),
  ]);

  if(accountResult.error||entryResult.error||summaryResult.error||balanceResult.error||reconciliationResult.error||recurringResult.error||expenseResult.error||insightsResult.error||overviewResult.error)throw new Error('Não foi possível carregar o financeiro.');
  const accounts=(accountResult.data??[]) as Account[], entries=(entryResult.data??[]) as Entry[];
  const expenses=expenseResult.data as ExpenseMonth;
  const entryCount=entryResult.count??0;
  const pages=Math.max(1,Math.ceil(entryCount/pageSize));
  const summary=summaryResult.data as {balance_cents:number;receivable_cents:number;payable_cents:number;overdue_cents:number};
  const balances=balanceResult.data as Record<string,number>;
  const pendingReconciliations=(reconciliationResult.data??[]) as {id:string;account_name:string;delta_cents:number;description:string;created_at:string}[];
  const labels:Record<string,string>={open:'Em aberto',settled:'Liquidado',cancelled:'Estornado'};
  return <main className="finance-r21 space-y-6"><header><p className="text-xs font-bold uppercase tracking-[.16em] text-[#0065D1]">Tesouraria</p><h1 className="mt-2 text-3xl font-semibold tracking-[-.05em]">Gestão financeira</h1><p className="mt-2 text-sm text-[#71809a]">Lançamentos, liquidações e transferências registrados na filial.</p><a href="#pesquisa-despesas" className="mt-3 inline-flex rounded-lg border border-[#bdd3f0] bg-white px-3 py-2 text-xs font-semibold text-[#005DB8]">Pesquisar despesas</a> <a href="#contas" className="inline-flex px-3 text-xs font-semibold text-[#005DB8] underline">Lançamentos e baixas</a></header>
    <nav aria-label="Análises e cobranças" className="flex flex-wrap gap-2">
      <Link href={'/app/'+companyId+'/'+branchId+'/finance/desk'} className="rounded-xl bg-blue-700 px-4 py-3 text-sm font-bold text-white">Central financeira</Link>
      {[['dre','DRE e fluxo diário'],['banco','Conciliar OFX ou CSV'],['cobrancas','Boletos'],['centros','Plano e centros de custo'],['comissoes','Fechar comissões']].map(([id,label])=>
        <Link className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-900" key={id} href={`/app/${companyId}/${branchId}/finance/control?tab=${id}`}>{label}</Link>)}
    </nav>
    <FinanceTitaniumOverview data={overviewResult.data as FinanceTitaniumData} base={`/app/${companyId}/${branchId}`}/>
    <section id="nova-despesa" className="tr-card rounded-2xl border border-[#d4e4f5] bg-white p-5"><div className="mb-4"><p className="text-xs font-bold uppercase tracking-[.14em] text-[#0065D1]">LANÇAMENTO RÁPIDO</p><h2 className="mt-1 text-xl font-semibold">Nova despesa</h2><p className="mt-1 text-xs text-[#71809a]">Registre e, se já pagou, movimente a conta financeira na mesma operação.</p></div><QuickExpenseForm companyId={companyId} branchId={branchId} today={today} accounts={accounts}/></section>
    <ExpenseInsights data={insightsResult.data as ExpenseInsightsData} filters={{q,category,responsible,payment,from,to}} companyId={companyId} branchId={branchId}/>
    <section aria-label="Resumo financeiro" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
      ['Saldo contábil das contas',formatMoney(summary.balance_cents)],['A receber',formatMoney(summary.receivable_cents)],['A pagar',formatMoney(summary.payable_cents)],['Valores vencidos',formatMoney(summary.overdue_cents)],
    ].map(([label,value])=><div key={label} className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-5"><div className="text-xs text-[#71809a]">{label}</div><strong className="mt-3 block text-2xl">{value}</strong></div>)}</section>
    <div id="bancos" className="grid scroll-mt-24 gap-5 xl:grid-cols-2"><section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-5"><h2 className="mb-4 text-lg font-semibold">Novo lançamento</h2><FinanceForm companyId={companyId} branchId={branchId} intent="entry" accounts={accounts}/></section><section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-5"><h2 className="mb-4 text-lg font-semibold">Contas financeiras</h2>{accounts.length?<div className="mb-5 space-y-2">{accounts.map(account=><div key={account.id} className="flex justify-between border-b border-[#edf1f6] py-2 text-sm"><span>{account.name} · {account.kind==='cash'?'Dinheiro':account.kind==='bank'?'Banco':'Outros'}</span><strong>{formatMoney(balances[account.id]??0)}</strong></div>)}</div>:<p className="mb-5 text-sm text-[#71809a]">Nenhuma conta cadastrada.</p>}<FinanceForm companyId={companyId} branchId={branchId} intent="account" accounts={accounts}/>{accounts.length>1&&<details className="mt-5"><summary className="cursor-pointer text-sm font-semibold">Transferir entre contas</summary><div className="mt-4"><FinanceForm companyId={companyId} branchId={branchId} intent="transfer" accounts={accounts}/></div></details>}</section></div>
    <section className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-5"><h2 className="text-lg font-semibold">Conciliação bancária manual</h2><p className="mt-1 text-xs text-[#71809a]">Compare cada movimento com o extrato do banco antes de registrar a referência. Até 50 movimentos pendentes recentes.</p>{pendingReconciliations.length?<div className="mt-4 space-y-2">{pendingReconciliations.map(item=><details key={item.id} className="rounded-xl border border-[#e3e9f1] p-4"><summary className="flex cursor-pointer flex-wrap justify-between gap-2 text-sm"><span>{item.account_name} · {item.description}</span><strong>{formatMoney(item.delta_cents)}</strong></summary><ReconciliationForm companyId={companyId} branchId={branchId} transactionId={item.id} amountCents={Number(item.delta_cents)}/></details>)}</div>:<p className="mt-4 text-sm text-[#71809a]">Nenhum movimento bancário pendente.</p>}</section>
    <RecurringManager companyId={companyId} branchId={branchId} rules={recurringResult.data??[]}/>
    <FinanceExpenseReport month={month} category={category} status={expenseStatus} rows={expenses.rows} count={expenses.count}/>
    <section id="contas" className="tr-card scroll-mt-24 rounded-2xl border border-[#e3e9f1] bg-white p-5">
      <h2 className="text-lg font-semibold">Lançamentos e baixas</h2>
      <form method="get" action="#contas" className="finance-insights-filters">
        <label>Descrição<input name="entryQuery" type="search" maxLength={120} defaultValue={entryQuery} placeholder="Pesquisar em todo o histórico"/></label>
        <label>Tipo<select name="entryKind" defaultValue={entryKind}>
          <option value="all">Todos</option><option value="expense">A pagar</option><option value="income">A receber</option>
        </select></label>
        <label>Situação<select name="entryStatus" defaultValue={entryStatus}>
          <option value="all">Todas</option><option value="open">Em aberto</option><option value="settled">Liquidado</option><option value="cancelled">Estornado</option>
        </select></label>
        <button>Filtrar lançamentos</button>
      </form>
      <nav aria-label="Páginas de lançamentos" className="mt-4 flex flex-wrap items-center gap-4 text-sm">
        {page>1&&<Link className="underline" href={pageLink(Math.min(pages,page-1))}>← Anterior</Link>}
        <span>{entryCount} lançamento(s) · {page>pages?'Página sem registros':`Página ${page} de ${pages}`}</span>
        {page<pages&&<Link className="underline" href={pageLink(page+1)}>Próxima →</Link>}
      </nav>
      {entries.length?<div className="mt-4 space-y-2">{entries.map(entry=><details key={entry.id} className="rounded-xl border border-[#e3e9f1] p-4"><summary className="flex cursor-pointer flex-wrap justify-between gap-2 text-sm"><span><strong>{entry.kind==='income'?'Receber':'Pagar'} · {entry.description}</strong><span className="ml-2 text-[#71809a]">{entry.counterparty??''}</span></span><span>{formatMoney(entry.amount_cents)} · {labels[entry.status]??entry.status}</span></summary><div className="mt-3 text-xs text-[#71809a]">Vencimento: {displayDate(entry.due_at)} · Categoria: {entry.category??'Não informada'} · Responsável: {entry.responsible_name??'Não informado'} · Em aberto: {formatMoney(entry.status==='open'?Number(entry.amount_cents)-Number(entry.paid_cents):0)}</div>{entry.status==='open'&&accounts.length>0&&<div className="mt-4"><FinanceForm companyId={companyId} branchId={branchId} intent="settle" entryId={entry.id} accounts={accounts} remaining={Number(entry.amount_cents)-Number(entry.paid_cents)}/></div>}{entry.source_kind==='manual'&&entry.status!=='cancelled'&&<details className="mt-4"><summary className="cursor-pointer text-xs font-semibold text-[#b42318]">Estornar lançamento</summary><div className="mt-3"><FinanceForm companyId={companyId} branchId={branchId} intent="reverse" entryId={entry.id} accounts={accounts}/></div></details>}</details>)}</div>:<p className="mt-4 text-sm text-[#71809a]">Nenhum lançamento nesta página para os filtros selecionados.</p>}</section>
  </main>;
}
