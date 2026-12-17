import { PDFDocument, StandardFonts, type PDFFont } from 'pdf-lib';
import type { QuotePdfData } from './quote-pdf';

type Width=58|80;
type Row={
  height:number; text?:string; right?:string; centered?:boolean; font?:PDFFont; size?:number;
  rule?:boolean; logo?:boolean;
};
const mm=(value:number)=>value*72/25.4;
const currency=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const quantity=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:4});
const money=(value:number)=>currency.format(Number(value)/100).replaceAll('\u00a0',' ');
const height=(rows:Row[])=>rows.reduce((sum,row)=>sum+row.height,0);

export async function generateThermalReceipt(data:QuotePdfData,paper:Width):Promise<Uint8Array>{
  if(data.kind!=='sale'||data.status!=='completed'||![58,80].includes(paper))
    throw new Error('Comprovante térmico indisponível para esta venda.');
  const pdf=await PDFDocument.create();
  const regular=await pdf.embedFont(StandardFonts.Helvetica);
  const bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  const supported=new Set(regular.getCharacterSet());
  const clean=(text:string)=>Array.from(text.normalize('NFC').replace(/\s+/g,' ').trim(),
    char=>supported.has(char.codePointAt(0)!)?char:'?').join('');
  // Measure unkerned glyphs, as emitted by PDF drawText on a thermal printer.
  const span=(text:string,font:PDFFont,size:number)=>Array.from(text).reduce((sum,c)=>sum+font.widthOfTextAtSize(c,size),0);
  const w=mm(paper),margin=mm(paper===58?5:4),width=w-margin*2;
  const size=paper===58?8:9;
  const rule:Row={height:8,rule:true};
  const gap:Row={height:4};
  const paragraph=(message:string,font=regular,pt=size,centered=false):Row[]=>{
    const rows:Row[]=[];
    let line='';
    const emit=()=>{
      if(line)rows.push({text:line,font,size:pt,centered,height:pt+2.75});
      line='';
    };
    for(const word of clean(message).split(' ')){
      const joined=line?line+' '+word:word;
      if(span(joined,font,pt)<=width){line=joined;continue;}
      emit();
      for(const char of word){
        if(span(line+char,font,pt)>width)emit();
        line+=char;
      }
    }
    emit();
    return rows;
  };
  const pair=(label:string,value:string,font=regular,pt=size):Row[]=>{
    const left=clean(label),right=clean(value);
    if(span(left+right,font,pt)+6<=width)
      return [{text:left,right,font,size:pt,height:pt+3}];
    const amount=paragraph(right,font,pt);
    return [...paragraph(left,font,pt),...amount.map(row=>({...row,text:'',right:row.text}))];
  };
  const docNumber=clean(String(data.number));
  pdf.setTitle(`Comprovante de venda ${docNumber} - ${paper} mm`);
  pdf.setSubject('Documento não fiscal');
  pdf.setAuthor('TR Control');
  const logo=data.logoPng?.length?await pdf.embedPng(data.logoPng).catch(()=>null):null;
  const scale=logo?Math.min(width*.78/logo.width,mm(14)/logo.height):0;
  const header=[
    ...paragraph('DOCUMENTO NÃO FISCAL',bold,size+.5,true),
    ...paragraph('Venda '+docNumber,bold,size,true),rule,
  ];
  const footerHeight=rule.height+size-1+2.75;
  const room=mm(260)-margin*2-height(header)-footerHeight;
  const pages:Row[][]=[[]];
  let remaining=room;
  function append(rows:Row[]){
    const group=height(rows);
    if(group>room){for(const row of rows)append([row]);return;}
    if(group>remaining){pages.push([]);remaining=room;}
    pages[pages.length-1].push(...rows);
    remaining-=group;
  }

  if(logo)append([{logo:true,height:logo.height*scale+5}]);
  const company=data.company;
  append(paragraph(company.tradeName,bold,size+2,true));
  for(const text of [
    company.legalName!==company.tradeName?company.legalName:'',
    company.taxId?'CNPJ/CPF '+company.taxId:'',company.address,
    company.phone?'Tel. '+company.phone:'',company.whatsapp?'WhatsApp '+company.whatsapp:'',company.email,
  ])if(text)append(paragraph(text,regular,size-.5,true));
  const date=new Date(data.issuedAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
  append([gap,...paragraph(date,bold,size,true),rule]);
  append(paragraph('Cliente: '+data.customer.name));
  if(data.seller)append(paragraph('Vendedor: '+data.seller));
  for(const [index,item] of data.lines.entries()){
    const rows=index===0?[rule,...pair('ITENS',String(data.lines.length),bold)]:[];
    rows.push(gap,...paragraph(`${index+1}. ${item.name}`,bold));
    const description=`${quantity.format(Number(item.quantity))} ${item.unit} x ${money(item.unitPriceCents)}`;
    if(Number(item.discountCents)>0){
      rows.push(...paragraph(description),...pair('Desconto do item','-'+money(item.discountCents)),
        ...pair('Valor do item',money(item.totalCents),bold));
    }else rows.push(...pair(description,money(item.totalCents)));
    append(rows);
  }
  append([rule,...pair('Itens líquidos',money(data.subtotalCents)),
    ...pair('Desconto geral','-'+money(data.discountCents)),
    ...pair('Acréscimo',money(data.surchargeCents)),gap,
    ...pair('TOTAL',money(data.totalCents),bold,size+2),rule,
    ...paragraph('PAGAMENTOS',bold),
    ...data.paymentTerms.split(/\r?\n/).flatMap(payment=>paragraph(payment))]);
  if(data.notes)append([gap,...paragraph(data.notes)]);
  append([rule,...paragraph('Este comprovante não substitui o documento fiscal.',regular,size-.5,true)]);
  if(data.thankYou)append([gap,...paragraph(data.thankYou,bold,size,true)]);

  for(const [index,body] of pages.entries()){
    const rows=[...header,...body,rule,...paragraph(`Página ${index+1} de ${pages.length}`,regular,size-1,true)];
    const h=Math.ceil((height(rows)+2*margin)/mm(1))*mm(1);
    const page=pdf.addPage([w,h]);
    let y=h-margin;
    for(const row of rows){
      if(row.rule)page.drawLine({start:{x:margin,y:y-4},end:{x:w-margin,y:y-4},thickness:.6});
      if(row.logo&&logo)page.drawImage(logo,{x:(w-logo.width*scale)/2,y:y-logo.height*scale,width:logo.width*scale,height:logo.height*scale});
      if(row.font&&row.size){
        const {font,size:fontSize}=row;
        const style={font,size:fontSize,y:y-fontSize};
        if(row.text)page.drawText(row.text,{...style,x:row.centered?(w-span(row.text,font,fontSize))/2:margin});
        if(row.right)page.drawText(row.right,{...style,x:w-margin-span(row.right,font,fontSize)});
      }
      y-=row.height;
    }
  }
  return pdf.save();
}
