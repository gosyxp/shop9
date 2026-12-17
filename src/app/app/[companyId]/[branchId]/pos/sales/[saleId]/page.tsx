import {ShareQuoteButton} from '@/components/share-quote-button';
import {createFiscalDraft} from '@/app/fiscal-actions';
import { demoEnabled } from '@/lib/demo-enabled';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { PrintButton } from '@/components/print-button';
import { ReturnPanel } from '@/components/return-panel';
import { approveSaleDiscount } from '@/app/pos-actions';

export const metadata={title:'Comprovante comercial'};
const paymentLabels:Record<string,string>={cash:'Dinheiro',pix:'Pix',credit_card:'Crédito',debit_card:'Débito',voucher:'Vale-troca',on_account:'A prazo'};
export default async function SaleDetails({params}:{
  params:Promise<{companyId:string;branchId:string;saleId:string}>;
}){
  const {companyId,branchId,saleId}=await params;
  if(!z.uuid().safeParse(saleId).success)notFound();
  const {supabase,membership,user}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  const manager=['owner','admin','manager'].includes(membership.role);
  const [saleResult,linesResult,paymentsResult,returnsResult,sessionsResult,approvalResult]=await Promise.all([
    supabase.from('sales').select('id,status,operator_id,seller_id,subtotal_cents,discount_cents,surcharge_cents,total_cents,customer_name,created_at,completed_at')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('id',saleId).maybeSingle(),
    supabase.from('sale_lines').select('id,product_name,unit,quantity,unit_price_cents,discount_cents,total_cents')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('sale_id',saleId),
    supabase.from('sale_payments').select('method,amount_cents,recorded_at')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('sale_id',saleId),
    supabase.from('sale_returns').select('id,refund_method,refund_cents,reason,created_at,voucher_code,credit_offset_cents,electronic_cents')
      .eq('company_id',companyId).eq('branch_id',branchId).eq('sale_id',saleId).order('created_at'),
    manager?supabase.from('cash_sessions').select('id,register_name').eq('company_id',companyId)
      .eq('branch_id',branchId).eq('status','open'):Promise.resolve({data:[],error:null}),
    supabase.from('sale_discount_approvals').select('id,approved_at').eq('company_id',companyId)
      .eq('branch_id',branchId).eq('sale_id',saleId).maybeSingle(),
  ]);
  if(saleResult.error||linesResult.error||paymentsResult.error||returnsResult.error||sessionsResult.error||approvalResult.error)throw new Error('Não foi possível carregar a venda.');
  const sale=saleResult.data;
  if(!sale||(!manager&&sale.operator_id!==user.id))notFound();
  const sellerOptions=sale.seller_id?(await supabase.rpc('salesperson_options',{p_company_id:companyId,p_branch_id:branchId})):null;
  if(sellerOptions?.error)throw new Error('Não foi possível carregar o vendedor da venda.');
  const seller=(sellerOptions?.data as {id:string;code:string;name:string}[]|undefined)?.find(item=>item.id===sale.seller_id);
  const returns=(returnsResult.data??[]) as {id:string;voucher_code:string|null;electronic_cents:number|null;credit_offset_cents:number|null;refund_method:string;refund_cents:number;reason:string;created_at:string}[];
  const electronicBalance:Record<string,number>={};
  for(const payment of paymentsResult.data??[]){
    if(['pix','credit_card','debit_card'].includes(payment.method))
      electronicBalance[payment.method]=(electronicBalance[payment.method]??0)+Number(payment.amount_cents);
  }
  for(const r of returns){
    if(Object.hasOwn(electronicBalance,r.refund_method))
      electronicBalance[r.refund_method]-=Number(r.electronic_cents??r.refund_cents);
  }
  const vouchers=returns.filter(r=>r.voucher_code);
  const redemptions=vouchers.length?await supabase.from('sale_payments').select('voucher_return_id,amount_cents').eq('company_id',companyId).eq('branch_id',branchId).in('voucher_return_id',vouchers.map(r=>r.id)):null;
  const attempts=demoEnabled()?await supabase.from('tender_attempts').select('reference,installments,method').eq('company_id',companyId).eq('branch_id',branchId).eq('sale_id',saleId):null;
  if(attempts?.error||redemptions?.error)throw new Error('Não foi possível verificar os pagamentos e os vales.');
  const returnLines=returns.length?(await supabase.from('sale_return_lines').select('sale_line_id,quantity').in('return_id',returns.map(item=>item.id))).data??[]:[];
  const lines=(linesResult.data??[]).map(line=>({...line,returned:returnLines.filter(item=>item.sale_line_id===line.id).reduce((sum,item)=>sum+Number(item.quantity),0)}));
  return <main className="mx-auto max-w-[780px]">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden"><Link href={`/app/${companyId}/${branchId}/pos`} className="text-xs font-semibold text-[#005DB8]">← Frente de caixa</Link><div className="flex flex-wrap items-center gap-3">{sale.status==='completed'&&<>
        <Link href={`/app/${companyId}/${branchId}/pos/sales/${saleId}/pdf?download=1`} className="text-xs font-semibold text-[#005DB8]">Baixar PDF A4</Link>
        {[58,80].map(width=><Link key={width} href={`/app/${companyId}/${branchId}/pos/sales/${saleId}/pdf?paper=${width}`}
          target="_blank" rel="noopener noreferrer" title="Abra o PDF e imprima em tamanho real"
          className="rounded-md border border-[#a8c4eb] px-2 py-1 text-xs font-semibold text-[#005DB8]">Bobina {width} mm</Link>)}
      </>}<PrintButton/></div></div>
    {sale.status==='suspended'&&<section className="tr-card mb-5 rounded-xl border border-[#e3e9f1] bg-white p-4 print:hidden"><h2 className="font-semibold">Venda suspensa</h2><p className="mt-1 text-xs text-[#71809a]">Descontos especiais de operador exigem aprovação gerencial antes da conclusão.</p><div className="mt-3 flex flex-wrap items-center gap-3"><Link href={`/app/${companyId}/${branchId}/pos?resume=${sale.id}`} className="text-xs font-semibold text-[#005DB8]">Retomar venda</Link>{approvalResult.data?<span className="text-xs font-semibold text-[#047857]">Desconto aprovado em {new Date(approvalResult.data.approved_at).toLocaleString('pt-BR')}</span>:manager&&<form action={approveSaleDiscount}><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="sale_id" value={sale.id}/><button className="rounded-lg bg-[#0065D1] px-3 py-2 text-xs font-semibold text-white">Aprovar desconto deste carrinho</button></form>}</div></section>}
    {sale.status==='completed'&&<div className="mb-4 flex flex-wrap items-center gap-3 text-sm print:hidden">
      <ShareQuoteButton kind="venda" number={saleId.slice(0,8)} pdfUrl={`/app/${companyId}/${branchId}/pos/sales/${saleId}/pdf?download=1`}
        message={[demoEnabled()?'*DEMONSTRAÇÃO · SEM COBRANÇA*':'',membership.company?.trade_name,`Venda ${saleId.slice(0,8)} · ${formatMoney(sale.total_cents)}`,
          returns.length?'Devoluções registradas · '+formatMoney(returns.reduce((s,r)=>s+Number(r.refund_cents),0)):'','Comprovante comercial sem valor fiscal.'].filter(Boolean).join('\n')}/>
    </div>}
    {manager&&demoEnabled()&&sale.status==='completed'&&<div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm print:hidden">
      <strong>Treinamento fiscal</strong>{['55','65'].map(model=><form key={model} action={createFiscalDraft}>
        {Object.entries({model,company_id:companyId,branch_id:branchId,sale_id:saleId}).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
        <button className="rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white">Simular {model==='55'?'NF-e':'NFC-e'}</button>
      </form>)}
    </div>}
    <article className="tr-card rounded-2xl border border-[#e3e9f1] bg-white p-6 print:border-0 print:p-0">
      <p className="text-xs font-bold uppercase tracking-[.16em] text-[#0065D1]">TR Control · Comprovante comercial</p>
      <h1 className="mt-2 text-2xl font-semibold">Venda {String(sale.id).slice(0,8).toUpperCase()}</h1>
      <p className="mt-1 text-xs font-semibold text-[#b42318]">{demoEnabled()?'DEMONSTRAÇÃO · SEM COBRANÇA · ':''}DOCUMENTO NÃO FISCAL</p>
      <div className="mt-5 grid gap-2 text-sm sm:grid-cols-2"><p>Situação: <strong>{sale.status==='completed'?'Concluída':sale.status==='suspended'?'Suspensa':'Cancelada'}</strong></p><p>Data: {new Date(sale.completed_at??sale.created_at).toLocaleString('pt-BR')}</p><p>Cliente: {sale.customer_name??'Não identificado'}</p><p>Vendedor: {seller?`${seller.code} · ${seller.name}`:'Não atribuído'}</p><p>Identificador: <span className="break-all font-mono text-xs">{sale.id}</span></p></div>
      <h2 className="mt-7 border-b border-[#e3e9f1] pb-2 text-sm font-semibold">Itens</h2>
      <div className="divide-y divide-[#e3e9f1]">{lines.map(line=><div key={line.id} className="grid grid-cols-[1fr_auto] gap-2 py-3 text-sm"><div><strong>{line.product_name}</strong><p className="text-xs text-[#71809a]">{line.quantity} {line.unit} × {formatMoney(line.unit_price_cents)}{Number(line.discount_cents)>0?` · desconto ${formatMoney(line.discount_cents)}`:''}{line.returned>0?` · devolvido ${line.returned} ${line.unit}`:''}</p></div><strong>{formatMoney(line.total_cents)}</strong></div>)}</div>
      <div className="mt-4 space-y-2 border-t border-[#e3e9f1] pt-4 text-sm"><div className="flex justify-between"><span>Itens após descontos</span><span>{formatMoney(sale.subtotal_cents)}</span></div><div className="flex justify-between"><span>Desconto total</span><span>{formatMoney(sale.discount_cents)}</span></div><div className="flex justify-between"><span>Acréscimos</span><span>{formatMoney(sale.surcharge_cents)}</span></div><div className="flex justify-between text-lg font-bold"><span>Total</span><span>{formatMoney(sale.total_cents)}</span></div></div>
      <h2 className="mt-7 border-b border-[#e3e9f1] pb-2 text-sm font-semibold">Pagamentos registrados</h2>
      {(paymentsResult.data??[]).length?<div className="mt-3 space-y-2">{paymentsResult.data?.map((payment,index)=><div key={index} className="flex justify-between text-sm"><span>{paymentLabels[payment.method]??payment.method}</span><strong>{formatMoney(payment.amount_cents)}</strong></div>)}</div>:<p className="mt-3 text-sm text-[#71809a]">Venda ainda sem pagamento.</p>}
      {attempts?.data?.map(t=><p key={t.reference} className="mt-2 text-sm font-semibold text-blue-700">Simulação · {t.reference} · {t.installments}x</p>)}
      {vouchers.map(v=><div key={v.id} className="mt-4 rounded-xl bg-blue-50 p-4 text-sm text-blue-950">
        <strong>Vale-troca · saldo {formatMoney(Number(v.refund_cents)-(redemptions?.data??[]).filter(p=>p.voucher_return_id===v.id).reduce((n,p)=>n+Number(p.amount_cents),0))}</strong>
        <p>Informe este código no caixa da mesma filial.</p><code className="select-all break-all">{v.voucher_code}</code>
      </div>)}
      {returns.length>0&&<><h2 className="mt-7 border-b border-[#e3e9f1] pb-2 text-sm font-semibold">Devoluções</h2><div className="mt-3 space-y-2">{returns.map(item=><div key={item.id} className="flex justify-between gap-3 text-sm"><span>{item.reason} · {item.refund_method==='on_account'?`Abatimento ${formatMoney(item.credit_offset_cents)}, dinheiro ${formatMoney(item.refund_cents-Number(item.credit_offset_cents))}`:item.electronic_cents&&Number(item.electronic_cents)<Number(item.refund_cents)?
        `${paymentLabels[item.refund_method]} ${formatMoney(item.electronic_cents)}, dinheiro ${formatMoney(item.refund_cents-Number(item.electronic_cents))}`:
        paymentLabels[item.refund_method]} · {new Date(item.created_at).toLocaleString('pt-BR')}</span><strong>-{formatMoney(item.refund_cents)}</strong></div>)}</div></>}
      <p className="mt-7 border-t border-[#e3e9f1] pt-3 text-xs text-[#71809a]">Registro comercial interno. Não substitui documento fiscal nem confirmação de instituição financeira.</p>
    </article>
    {manager&&<ReturnPanel key={saleId+returns.length} electronicBalance={electronicBalance} demo={demoEnabled()} methods={(paymentsResult.data??[]).map(p=>p.method)} subtotal={Number(sale.subtotal_cents)} companyId={companyId} branchId={branchId} saleId={saleId} status={sale.status}
      lines={lines.map(line=>({id:line.id,product_name:line.product_name,unit:line.unit,quantity:Number(line.quantity),returned:line.returned,total_cents:Number(line.total_cents)}))}
      sessions={(sessionsResult.data??[]) as {id:string;register_name:string}[]} refunded={returns.reduce((sum,item)=>sum+Number(item.refund_cents),0)} total={Number(sale.total_cents)} local={process.env.TR_CONTROL_MODE==='local'}/>}
  </main>;
}
