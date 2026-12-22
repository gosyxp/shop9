import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { parseNfeXml } from '@/lib/nfe-parser';
import { nfeAllocation,nfeReceiptBlockReason } from '@/lib/nfe-receipt-eligibility';
import { NfeConfirmForm } from '@/components/nfe-confirm-form';

export const metadata={title:'Conferir NF-e'};
type Params={params:Promise<{companyId:string;branchId:string;importId:string}>};
export default async function NfeImportDetail({params}:Params){
  const {companyId,branchId,importId}=await params;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))notFound();
  const [invoice,lines,products]=await Promise.all([
    supabase.from('nfe_imports').select('id,access_key,supplier_name,supplier_tax_id,recipient_tax_id,invoice_number,issued_at,invoice_total_cents,product_total_cents,invoice_details,original_xml,xml_sha256,status,imported_at').eq('company_id',companyId).eq('branch_id',branchId).eq('id',importId).maybeSingle(),
    supabase.from('nfe_import_lines').select('id,number,name,supplier_code,barcode,ncm,quantity,unit,unit_cost_cents,total_cents,icms_cents,ipi_cents,pis_cents,cofins_cents,suggested_product_id,resolved_product_id,allocated_cents,received_quantity').eq('company_id',companyId).eq('branch_id',branchId).eq('import_id',importId).order('number'),
    supabase.from('products').select('id,name,sku,unit').eq('company_id',companyId).eq('branch_id',branchId).eq('active',true).eq('kind','product').order('name').limit(500),
  ]);
  if(invoice.error||lines.error||products.error)throw new Error('Não foi possível carregar a NF-e.');
  if(!invoice.data)notFound();
  const record=invoice.data,items=lines.data??[];
  const listed=new Set((products.data??[]).map(product=>product.id));
  const missing=[...new Set(items.map(item=>item.suggested_product_id).filter((id):id is string=>!!id&&!listed.has(id)))];
  const extra=missing.length?await supabase.from('products').select('id,name,sku,unit').eq('company_id',companyId)
    .eq('branch_id',branchId).eq('active',true).eq('kind','product').in('id',missing):null;
  if(extra?.error)throw new Error('Não foi possível carregar os produtos sugeridos pela nota.');
  const productOptions=[...(products.data??[]),...(extra?.data??[])];
  const optionIds=new Set(productOptions.map(product=>product.id));
  const conferableItems=items.map(item=>({...item,suggested_product_id:item.suggested_product_id&&optionIds.has(item.suggested_product_id)?item.suggested_product_id:null}));
  let document:Awaited<ReturnType<typeof parseNfeXml>>['document']|null=null;
  let xmlIssue:string|null=null;
  try{
    const parsed=await parseNfeXml(new TextEncoder().encode(record.original_xml));
    if(parsed.sha256!==record.xml_sha256||parsed.document.access_key!==record.access_key||
      parsed.document.invoice_total_cents!==Number(record.invoice_total_cents))throw new Error('XML armazenado diverge dos dados preparados.');
    document=parsed.document;
  }catch(error){xmlIssue=error instanceof Error?error.message:'XML armazenado indisponível.';}
  const productTotal=Number(record.product_total_cents??items.reduce((sum,line)=>sum+Number(line.total_cents),0));
  const receiptBlockedReason=xmlIssue??(record.invoice_details===null||!record.recipient_tax_id?'Reenvie o XML original para conferir o destinatário com o leitor atual.':
    document?nfeReceiptBlockReason(document,items):'XML não pode ser conferido.');
  const allocated=document?nfeAllocation(document,items):[];
  const details=document?.invoice_details;
  const components=details?[
    ['Frete',details.freight_cents],['Seguro',details.insurance_cents],['Descontos',details.discount_cents],
    ['Outras despesas',details.other_cents],['IPI',details.ipi_cents],['ST',details.st_cents],
    ['FCP-ST',details.fcp_st_cents],['Imposto de importação',details.import_tax_cents],
    ['IPI devolvido',details.returned_ipi_cents],
  ] as const:[];
  const duplicateTotal=details?.installments.reduce((sum,entry)=>sum+entry.amount_cents,0)??0;
  const xmlHref=`/app/${companyId}/${branchId}/nfe-imports/${importId}/xml`;
  return <main className="space-y-6">
    <Link href={`/app/${companyId}/${branchId}/nfe-imports`} className="text-sm font-bold text-[#075bc5]">Importações</Link>
    <header><p className="text-xs font-bold uppercase tracking-[.2em] text-[#0065d1]">Conferência de entrada</p>
      <h1 className="mt-1 text-3xl font-bold">NF-e {record.invoice_number}</h1>
      <p className="mt-1 text-sm text-[#61728a]">{record.supplier_name} · CNPJ {record.supplier_tax_id}</p>
      <p className="mt-1 text-sm text-[#61728a]">Destinatário · {record.recipient_tax_id??'Documento anterior à conferência de CPF ou CNPJ'}</p>
      <p className="mt-1 text-sm text-[#61728a]">Produtos: {formatMoney(productTotal)} · Total da nota: {formatMoney(record.invoice_total_cents)}</p>
      <p className="mt-1 break-all text-xs text-[#61728a]">Chave: {record.access_key}</p>
      <Link href={xmlHref} className="mt-3 inline-block text-sm font-bold text-[#075bc5]">Baixar XML original para conferência completa</Link>
    </header>
    {details&&<section className="rounded-2xl border border-[#dce5f1] bg-white p-5" aria-label="Totais e duplicatas da nota">
      <h2 className="text-lg font-bold">Composição informada no XML</h2>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-3">{components.map(([label,value])=><div key={label} className="flex justify-between border-b pb-2"><dt>{label}</dt><dd className="font-bold">{formatMoney(value)}</dd></div>)}</dl>
      <h3 className="mt-5 font-bold">Duplicatas e vencimentos</h3>
      {details.installments.length?<><div className="mt-2 overflow-x-auto"><table className="w-full min-w-[400px] text-left text-sm"><thead><tr><th className="p-2">Número</th><th className="p-2">Vencimento</th><th className="p-2">Valor</th></tr></thead><tbody>{details.installments.map(entry=><tr key={entry.number} className="border-t"><td className="p-2">{entry.number}</td><td className="p-2">{new Date(`${entry.due_on}T12:00:00Z`).toLocaleDateString('pt-BR',{timeZone:'UTC'})}</td><td className="p-2">{formatMoney(entry.amount_cents)}</td></tr>)}</tbody></table></div><p className="mt-2 text-sm font-bold">Total das duplicatas: {formatMoney(duplicateTotal)} · Total da nota: {formatMoney(record.invoice_total_cents)}</p></>
        :<p className="mt-2 text-sm text-[#61728a]">Nenhuma duplicata informada no XML.</p>}
      <p className="mt-3 text-xs text-[#61728a]">Valores lidos do arquivo local. Esta conferência não comprova autorização fiscal.</p>
    </section>}
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-lg font-bold">Rateio por valor dos produtos</h2>
      <p className="mb-4 text-sm text-slate-600">O custo inclui a diferença entre o total da nota e os produtos. Os centavos são ajustados pelo acumulado. Sem duplicatas, a conta vence no dia do recebimento.</p>
      <div className="divide-y">{items.map((row,i)=><div key={row.id} className="flex flex-wrap justify-between gap-2 py-2">
        <span>{row.number} · {row.name} · {row.quantity} {row.unit}</span>
        <span>{formatMoney(row.total_cents)} no XML · <strong>{formatMoney(row.allocated_cents??allocated[i])} com rateio</strong></span>
      </div>)}</div>
      {record.status==='imported'&&<div className="mt-4 flex flex-wrap gap-4 font-semibold text-blue-700"><Link href={`/app/${companyId}/${branchId}/finance#contas`}>Conferir contas</Link><Link href={`/app/${companyId}/${branchId}/stock/movements`}>Ver movimentos</Link></div>}
    </section>
    {record.status==='imported'?<div role="status" className="rounded-xl border border-[#a8dfba] bg-[#e7f8ed] p-5 font-semibold text-[#047a45]">Recebimento concluído. Estoque e conta a pagar registrados. O XML está disponível para auditoria.</div>
      :<><p className="rounded-xl border border-[#bcd2f0] bg-[#eaf2ff] p-4 text-sm">Sugestões de vínculo são auxiliares. Confira cada produto antes de confirmar. O preço de venda é usado somente para produtos novos.</p>
        {receiptBlockedReason&&<p role="alert" className="rounded-xl border border-[#f4c974] bg-[#fff8e8] p-4 text-sm font-semibold">{receiptBlockedReason}</p>}
        <NfeConfirmForm companyId={companyId} branchId={branchId} importId={importId} lines={conferableItems.map((line,i)=>({...line,allocated:allocated[i]}))} products={productOptions} receiptBlockedReason={receiptBlockedReason??undefined}/></>}
  </main>;
}
