import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {demoEnabled} from '@/lib/demo-enabled';
import {formatMoney} from '@/lib/money';
import {fiscalStatus,trainingXml,type TrainingDocument} from '@/lib/fiscal-training';

async function printable({draft:d,series,number,events}:TrainingDocument){
  const pdf=await PDFDocument.create(),bold=await pdf.embedFont(StandardFonts.HelveticaBold),font=await pdf.embedFont(StandardFonts.Helvetica);
  const blue=rgb(.025,.15,.31),alert=rgb(.7,.1,.04),white=rgb(1,1,1);
  const safe=(s:unknown)=>String(s).replace(/\s/g,' ').replace(/[^\x20-\x7e\xa1-\xff]/g,'?');
  const status=fiscalStatus[events.at(-1)!.result];
  const header=()=>{
    const p=pdf.addPage([595,842]);
    p.drawRectangle({x:0,y:743,width:595,height:99,color:blue});
    p.drawText(`TR Control    /    ${d.model==='55'?'NF-e':'NFC-e'} de treinamento`,{x:36,y:795,font:bold,color:white,size:19});
    p.drawText(`Série ${series}   Nº ${number}     |     Venda ${d.source_sale_id.slice(0,8)}     |     ${status}`,{x:36,y:766,font,color:white,size:12});
    p.drawText('SEM VALOR FISCAL    /    NÃO TRANSMITIDO À SEFAZ',{x:36,y:707,font:bold,color:alert,size:15});
    p.drawText('Exercício interno. Não substitui NF-e, NFC-e, DANFE ou comprovante de pagamento.',{x:36,y:31,font,color:blue,size:10});
    p.drawText(String(pdf.getPageCount()),{x:548,y:31,font:bold,color:blue,size:10});return p;
  };
  let page=header(),y=673;
  const row=(fields:unknown[],strong=false)=>{
    if(y<72){page=header();y=673}
    const f=strong?bold:font;
    fields.forEach((value,i)=>{
      const width=fields.length===1?516:[185,85,80,74,85][i];
      let s=safe(value).slice(0,160);
      if(f.widthOfTextAtSize(s,10)>width){
        while(s&&f.widthOfTextAtSize(s+'...',10)>width)s=s.slice(0,-1);
        s+='...';
      }
      page.drawText(s,{x:[36,226,316,402,480][i],y,size:10,color:blue,font:f});
    });y-=20;
  };
  row(['Produto','Quantidade','Unitário','Desconto','Total'],true);
  for(const i of d.items){
    if(y<88) {page=header();y=673;row(['Produto','Quantidade','Unitário','Desconto','Total'],true)}
    row([i.name,Number(i.quantity).toLocaleString('pt-BR',{maximumFractionDigits:4})+' '+i.unit,
      formatMoney(i.unit_price_cents),formatMoney(i.discount_cents),formatMoney(i.total_cents)]);
  }
  const adjustment=Number(d.total_cents)-d.items.reduce((s,i)=>s+Number(i.total_cents),0);
  if(adjustment)row(['Ajustes da venda   '+formatMoney(adjustment)]);
  row(['Total da venda   '+formatMoney(d.total_cents)],true);y-=12;
  row(['Histórico do exercício'],true);
  for(const e of events){
    row([e.step+'   '+fiscalStatus[e.result]+'   /   '+new Date(e.created_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+' BRT'],true);
    if(e.note)for(const line of safe(e.note).match(/.{1,50}/g)??[])row([line]);
  }
  return new Uint8Array(await pdf.save());
}

export async function GET(request:Request,{params}:{params:Promise<{companyId:string;branchId:string;draftId:string}>}){
  const {companyId,branchId,draftId}=await params,format=new URL(request.url).searchParams.get('format');
  const absent=()=>new Response('Exercício indisponível.',{status:404});
  if(!demoEnabled()||!z.uuid().safeParse(draftId).success||(format!=='pdf'&&format!=='xml'))return absent();
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))return absent();
  const [d,a,e]=await Promise.all([
    supabase.from('fiscal_drafts').select('model,source_sale_id,total_cents,items').eq('id',draftId).eq('company_id',companyId).eq('branch_id',branchId).eq('environment','synthetic').maybeSingle(),
    supabase.from('fiscal_number_assignments').select('number,series').eq('company_id',companyId).eq('branch_id',branchId).eq('draft_id',draftId).maybeSingle(),
    supabase.from('fiscal_training_events').select('step,result,note,created_at,id').eq('company_id',companyId).eq('branch_id',branchId).eq('draft_id',draftId).order('step'),
  ]);
  if(!d.data||!a.data||!e.data?.length||d.error||a.error||e.error)return absent();
  const doc:TrainingDocument={draft:d.data,number:a.data.number,series:a.data.series,events:e.data};
  const xml=format==='xml';
  return new Response(xml?trainingXml(doc):await printable(doc),{headers:{
    'Content-Type':xml?'application/xml; charset=utf-8':'application/pdf','X-Content-Type-Options':'nosniff',
    'Content-Disposition':`attachment; filename="treinamento-sem-valor-fiscal-${draftId.slice(0,8)}.${format}"`,'Cache-Control':'private, no-store'}});
}
