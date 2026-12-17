import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {demoEnabled} from '@/lib/demo-enabled';
import {formatQuoteDate} from '@/lib/quote-date';
import {formatMoney} from '@/lib/money';

export async function GET(_req:Request,{params}:{params:Promise<{companyId:string;branchId:string;slipId:string}>}){
  const {companyId,branchId,slipId}=await params;
  const no=()=>new Response('Boleto de teste indisponível.',{status:404});
  if(!demoEnabled()||!z.uuid().safeParse(slipId).success)return no();
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!['owner','admin','manager'].includes(membership.role))return no();
  const {data:d,error}=await supabase.from('collection_slips').select('reference,amount_cents,due_at,status')
    .eq('company_id',companyId).eq('branch_id',branchId).eq('id',slipId).eq('provider','tr-control-simulation').maybeSingle();
  if(error||!d)return no();
  const pdf=await PDFDocument.create(),page=pdf.addPage([595,420]);
  const bold=await pdf.embedFont(StandardFonts.HelveticaBold),regular=await pdf.embedFont(StandardFonts.Helvetica);
  const blue=rgb(.035,.16,.31),red=rgb(.7,.12,.06);
  page.drawRectangle({x:0,y:325,width:595,height:95,color:blue});
  page.drawText('TR Control   /   Boletos de demonstração',{x:35,y:368,size:19,font:bold,color:rgb(1,1,1)});
  page.drawText('SEM VALOR BANCÁRIO   •   NÃO PAGAR',{x:35,y:282,size:20,font:bold,color:red});
  for(const [i,[label,text]] of [
    ['Referência',String(d.reference)],['Vencimento',formatQuoteDate(d.due_at)],
    ['Valor simulado',formatMoney(d.amount_cents).replace(/\s/g,' ')],['Situação',d.status==='paid'?'Liquidado':d.status==='issued'?'Em aberto':'Cancelado'],
  ].entries()){
    page.drawText(label,{x:35,y:228-i*40,size:14,font:regular,color:blue});
    page.drawText(text,{x:210,y:228-i*40,size:14,font:bold,color:blue});
  }
  page.drawText('Exercício de treinamento. Sem registro bancário, linha digitável ou código de pagamento.',{x:35,y:45,size:12,font:regular,color:blue});
  return new Response(new Uint8Array(await pdf.save()),{headers:{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="boleto-${d.reference}.pdf"`,'Cache-Control':'no-store'}});
}
