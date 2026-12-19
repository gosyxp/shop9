import {installments,type EntryDraft} from './finance-desk.ts';
import {parseMoney} from './money.ts';
import {readWorkbook} from './workbook.ts';

export const financeHeaders=['Tipo','Descrição','Valor total','Vencimento','Parcelas','Pessoa','Categoria'];
function excelDay(text:string){
  const s=text.trim();
  if(/^\d{4,5}$/.test(s))return new Date(Date.UTC(1899,11,30+Number(s))).toISOString().slice(0,10);
  return s.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/,'$3-$2-$1');
}
export function parseEntries(bytes:Uint8Array){
  const [headers,...rows]=readWorkbook(bytes,150);
  if(!headers||!financeHeaders.every((h,i)=>h===headers[i]?.trim())||rows.length===0)
    throw Error('Use o modelo financeiro, mantendo os títulos e a ordem das colunas.');
  const result:EntryDraft[]=[];
  let count=0;
  for(const [i,row] of rows.entries()){
    const [type='',description='',price='',date='',times='',party='',category='']=row.map(v=>v.trim());
    const kind=type.toLowerCase()==='pagar'?'expense':type.toLowerCase()==='receber'?'income':null;
    const due=excelDay(date),amount=parseMoney(price),parts=Number(times||1);
    const validDay=/^\d{4}-\d{2}-\d{2}$/.test(due)&&due>='1900-01-01'&&due<='2200-12-31'&&
      Number.isFinite(Date.parse(due))&&new Date(due).toISOString().slice(0,10)===due;
    if(!kind||!amount||description.length<3||description.length>200||!validDay||!Number.isInteger(parts)||
      !installments(amount,due,parts).length||party.length>160||category.length>80)throw Error('Confira os dados da linha '+(i+2)+'.');
    result.push({kind,description,amount,due,parts,party,category});count+=parts;
  }
  if(count>500)throw Error('Use no máximo 500 parcelas por importação.');
  return result;
}
