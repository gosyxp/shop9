import Link from 'next/link';
import { notFound } from 'next/navigation';
import { randomUUID } from 'node:crypto';
import { getScope } from '@/lib/scope';
import { formatMoney } from '@/lib/money';
import { formatQuoteDate, quoteDateInput } from '@/lib/quote-date';
import { PrintDocumentButton } from '@/components/print-document-button';
import { ShareQuoteButton } from '@/components/share-quote-button';
import { transitionQuote, convertQuote, convertQuoteToCashSale, duplicateQuote } from '@/app/commercial-actions';
import '../quotes-supreme.css';

export const metadata={title:'Orçamento comercial'};
const labels:Record<string,string>={draft:'Rascunho',sent:'Enviado',approved:'Aprovado',rejected:'Recusado',cancelled:'Cancelado',converted:'Convertido',expired:'Vencido'};
type Address=Record<string,unknown>;
const field=(data:Address,key:string)=>typeof data[key]==='string'?(data[key] as string).trim():'';
const taxLabel=(value:string)=>value.replace(/\D/g,'').length===14?'CNPJ':'CPF';
const addressLine=(data:Address)=>[
  [field(data,'street'),field(data,'number')].filter(Boolean).join(', '),field(data,'neighborhood'),
  [field(data,'city'),field(data,'state')].filter(Boolean).join(' / '),
  field(data,'postal_code')?`CEP ${field(data,'postal_code')}`:'',
].filter(Boolean).join(' · ');

export default async function QuotePage({params}:{params:Promise<{companyId:string;branchId:string;quoteId:string}>}){
  const {companyId,branchId,quoteId}=await params;
  const {supabase,membership,branch,user}=await getScope(companyId,branchId);
  if(!['owner','admin','manager','operator'].includes(membership.role))notFound();
  const manager=['owner','admin','manager'].includes(membership.role);
  const [document,lines,events,customerResult,companyResult,branchResult,sessions,orderResult,zoneResult,profileResult,logoResult]=await Promise.all([
    supabase.from('commercial_documents').select('*').eq('company_id',companyId).eq('branch_id',branchId).eq('id',quoteId).eq('kind','quote').maybeSingle(),
    supabase.from('commercial_document_lines').select('*').eq('company_id',companyId).eq('branch_id',branchId).eq('document_id',quoteId).order('id'),
    supabase.from('commercial_document_events').select('id,from_status,to_status,created_at,details').eq('company_id',companyId).eq('branch_id',branchId).eq('document_id',quoteId).order('created_at'),
    supabase.rpc('quote_customer_summary',{p_quote_id:quoteId}),
    supabase.from('companies').select('trade_name,legal_name,tax_id,logo_path,address').eq('id',companyId).single(),
    supabase.from('branches').select('tax_id,address').eq('company_id',companyId).eq('id',branchId).single(),
    manager?supabase.from('cash_sessions').select('id,register_name').eq('company_id',companyId).eq('branch_id',branchId).eq('status','open').limit(20):Promise.resolve({data:[],error:null}),
    supabase.from('commercial_documents').select('id,status,sale_id').eq('company_id',companyId).eq('branch_id',branchId).eq('source_quote_id',quoteId).eq('kind','order').maybeSingle(),
    supabase.rpc('company_timezone',{p_company_id:companyId}),
    supabase.from('company_commercial_profiles').select('phone,whatsapp,email,thank_you,quote_pdf_photos').eq('company_id',companyId).maybeSingle(),
    supabase.rpc('company_logo_data',{p_company_id:companyId}),
  ]);
  if(document.error||lines.error||events.error||customerResult.error||companyResult.error||branchResult.error||sessions.error||orderResult.error||zoneResult.error||profileResult.error||logoResult.error)
    throw new Error('Não foi possível carregar o orçamento.');
  const doc=document.data;if(!doc||membership.role==='operator'&&doc.created_by!==user.id)notFound();
  const company=companyResult.data;
  const customer=((customerResult.data??[]) as {name:string;tax_id:string|null;phone:string|null}[])[0];
  const sellerOptions=doc.seller_id?(await supabase.rpc('salesperson_options',{p_company_id:companyId,p_branch_id:branchId})):null;
  if(sellerOptions?.error)throw new Error('Não foi possível carregar o vendedor.');
  const seller=(sellerOptions?.data as {id:string;code:string;name:string}[]|undefined)?.find(item=>item.id===doc.seller_id);
  const branchAddress=(branchResult.data?.address??{}) as Address;
  const companyAddress=(company?.address??{}) as Address;
  const address=Object.values(branchAddress).some(Boolean)?branchAddress:companyAddress;
  const location=addressLine(address),phone=profileResult.data?.phone??field(address,'phone'),whatsapp=profileResult.data?.whatsapp??field(address,'whatsapp');
  const taxId=branchResult.data?.tax_id||company?.tax_id||'';
  const zone=typeof zoneResult.data==='string'?zoneResult.data:'America/Sao_Paulo';
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const expired=['draft','sent','approved'].includes(doc.status)&&quoteDateInput(doc.valid_until)<today;
  const effectiveStatus=expired?'expired':doc.status;
  let logoUrl:string|null=null;
  const localLogo=(logoResult.data as {data_base64:string}[]|null)?.[0];
  if(localLogo)logoUrl=`data:image/png;base64,${localLogo.data_base64}`;
  else if(company?.logo_path&&process.env.TR_CONTROL_MODE!=='local'&&process.env.TR_CONTROL_DEMO!=='1'){
    const signed=await supabase.storage.from('company-logos').createSignedUrl(company.logo_path,3600);
    logoUrl=signed.data?.signedUrl??null;
  }
  const base=`/app/${companyId}/${branchId}`;
  const detailLines=(lines.data??[]) as {id:string;product_name:string;quantity:number;unit:string;unit_price_cents:number;discount_cents:number;total_cents:number}[];
  const message=[`Orçamento #${doc.document_number} · ${company?.trade_name??branch.name}`,
    `Cliente: ${customer?.name??'Cliente cadastrado'}`,
    ...detailLines.map(line=>`${Number(line.quantity).toLocaleString('pt-BR',{maximumFractionDigits:4})} ${line.unit} ${line.product_name} — ${formatMoney(line.total_cents)}`),
    `Total: ${formatMoney(doc.total_cents)}`,`Validade: ${formatQuoteDate(doc.valid_until)}`,
    doc.payment_terms?`Pagamento: ${doc.payment_terms}`:'',doc.delivery_terms?`Entrega: ${doc.delivery_terms}`:'',
    'Documento comercial não fiscal. Solicite o PDF ao estabelecimento.'].filter(Boolean).join('\n');
  const action=(status:string)=><form action={transitionQuote}><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="document_id" value={quoteId}/><input type="hidden" name="status" value={status}/><button className="quote-document-action">{({sent:'Marcar enviado',approved:'Aprovar',rejected:'Recusar',cancelled:'Cancelar'} as Record<string,string>)[status]}</button></form>;

  return <main className="quote-document mx-auto max-w-5xl space-y-5">
    <div className="quote-document-toolbar print:hidden"><Link href={`${base}/quotes`}>← Orçamentos</Link><div><Link href={`${base}/quotes/${quoteId}/pdf`} target="_blank" rel="noopener noreferrer">Visualizar PDF</Link><Link href={`${base}/quotes/${quoteId}/pdf?download=1`}>Baixar PDF {profileResult.data?.quote_pdf_photos?'com fotos':'sem fotos'}</Link><Link href={`${base}/quotes/${quoteId}/pdf?photos=${profileResult.data?.quote_pdf_photos?'0':'1'}&download=1`}>PDF {profileResult.data?.quote_pdf_photos?'sem fotos':'com fotos'}</Link><ShareQuoteButton key={String(doc.updated_at)} message={message} pdfUrl={`${base}/quotes/${quoteId}/pdf?download=1`} number={String(doc.document_number)}/><PrintDocumentButton/></div></div>
    <article className="quote-document-paper">
      <header className="quote-document-header"><div className="quote-document-company">
        {/* Private, signed storage URLs must load directly without Next image proxying. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {logoUrl?<img src={logoUrl} alt={`Logotipo ${company?.trade_name??'da empresa'}`} width={220} height={76}/>:<strong className="quote-document-company-name">{company?.trade_name??branch.name}</strong>}
        {company?.legal_name&&company.legal_name!==company.trade_name&&<span>{company.legal_name}</span>}
        <span>{branch.name}{taxId?` · ${taxLabel(taxId)} ${taxId}`:''}</span>
        {location&&<span>{location}</span>}
        {(phone||whatsapp)&&<span>{phone&&`Telefone ${phone}`}{phone&&whatsapp?' · ':''}{whatsapp&&`WhatsApp ${whatsapp}`}</span>}
      </div><div className="quote-document-meta"><small>PROPOSTA COMERCIAL</small><h1>Orçamento #{doc.document_number}</h1><p>Situação: <strong>{labels[effectiveStatus]??effectiveStatus}</strong></p><p>Validade: <strong>{formatQuoteDate(doc.valid_until)}</strong></p></div></header>
      <div className="quote-document-parties"><div><small>CLIENTE</small><strong>{customer?.name??'Cliente cadastrado'}</strong>{customer?.tax_id&&<span>{taxLabel(customer.tax_id)} {customer.tax_id}</span>}{customer?.phone&&<span>Contato {customer.phone}</span>}</div><div><small>RESPONSÁVEL</small><strong>{seller?`${seller.code} · ${seller.name}`:'Não atribuído'}</strong><span>Emissão: {new Date(doc.created_at).toLocaleDateString('pt-BR')}</span></div></div>
      <div className="quote-document-table-wrap"><table><thead><tr><th>Produto</th><th>Qtd.</th><th>Preço unit.</th><th>Desconto</th><th>Total</th></tr></thead><tbody>{detailLines.map(line=><tr key={line.id}><td>{line.product_name}</td><td>{Number(line.quantity).toLocaleString('pt-BR',{maximumFractionDigits:4})} {line.unit}</td><td>{formatMoney(line.unit_price_cents)}</td><td>{formatMoney(line.discount_cents)}</td><td><strong>{formatMoney(line.total_cents)}</strong></td></tr>)}</tbody></table></div>
      <div className="quote-document-bottom"><div className="quote-document-terms">{doc.payment_terms&&<p><b>Condições de pagamento</b><span>{doc.payment_terms}</span></p>}{doc.delivery_terms&&<p><b>Entrega ou retirada</b><span>{doc.delivery_terms}</span></p>}{doc.notes&&<p><b>Observações comerciais</b><span>{doc.notes}</span></p>}</div><div className="quote-document-totals"><p><span>Desconto geral</span><b>{formatMoney(doc.discount_cents)}</b></p><p><span>Acréscimo</span><b>{formatMoney(doc.surcharge_cents)}</b></p><p><span>Frete</span><b>{formatMoney(doc.shipping_cents)}</b></p><p className="quote-document-grand"><span>Total da proposta</span><strong>{formatMoney(doc.total_cents)}</strong></p></div></div>
      <footer className="quote-document-footer"><span>Documento comercial não fiscal</span><span>Desenvolvido com TR Control — Tecnologia TR Design.</span></footer>
    </article>
    <section className="quote-document-actions print:hidden"><form action={duplicateQuote}><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="document_id" value={quoteId}/><input type="hidden" name="request_key" value={randomUUID()}/><button className="quote-document-action">Duplicar orçamento</button></form>
      {manager&&doc.status==='draft'&&<Link href={`${base}/quotes/${quoteId}/edit`} className="quote-document-action">Editar rascunho</Link>}
      {manager&&!expired&&doc.status==='draft'&&<>{action('sent')}{action('approved')}{action('cancelled')}</>}
      {manager&&!expired&&doc.status==='sent'&&<>{action('approved')}{action('rejected')}{action('cancelled')}</>}
      {manager&&!expired&&doc.status==='approved'&&<>{action('cancelled')}<form action={convertQuote} className="quote-conversion-form"><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="document_id" value={quoteId}/><label>Prazo de entrega<input type="date" name="delivery_due" required min={today}/></label><button className="quote-document-action quote-document-primary">Gerar pedido</button></form>
        <form action={convertQuoteToCashSale} className="quote-conversion-form"><input type="hidden" name="company_id" value={companyId}/><input type="hidden" name="branch_id" value={branchId}/><input type="hidden" name="document_id" value={quoteId}/><label>Caixa aberto<select name="session_id" required><option value="">Selecione</option>{(sessions.data??[]).map(session=><option key={session.id} value={session.id}>{session.register_name}</option>)}</select></label><button disabled={!sessions.data?.length} className="quote-document-action quote-document-cash">Vender agora em dinheiro</button></form></>}
      {expired&&<p className="quote-expired-note">Proposta vencida. Duplique para atualizar preços e validade.</p>}
      {doc.status==='converted'&&orderResult.data&&<Link href={orderResult.data.sale_id?`${base}/pos/sales/${orderResult.data.sale_id}`:`${base}/orders/${orderResult.data.id}`} className="quote-document-action quote-document-primary">{orderResult.data.sale_id?'Abrir comprovante':'Abrir pedido'}</Link>}
    </section>
    <section className="quote-document-history print:hidden"><h2>Histórico</h2>{(events.data??[]).map(event=><p key={event.id}>{new Date(event.created_at).toLocaleString('pt-BR')} · {event.details?.action==='revised'?'Rascunho editado':event.details?.action==='duplicated'?'Orçamento duplicado':`${event.from_status?labels[event.from_status]??event.from_status:'Criação'} → ${labels[event.to_status]??event.to_status}`}</p>)}</section>
  </main>;
}
