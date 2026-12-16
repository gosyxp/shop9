import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from 'pdf-lib';

const formatMoney=(cents:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
const formatQuoteDate=(value:string)=>{
  const match=/^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match?`${match[3]}/${match[2]}/${match[1]}`:value;
};

export type QuotePdfData={
  number:number|string;issuedAt:string;validUntil:string;status:string;kind?:'quote'|'order'|'sale';
  company:{tradeName:string;legalName:string;taxId:string;address:string;phone:string;whatsapp:string;email:string};
  customer:{name:string;taxId:string;phone:string};seller:string;
  lines:{name:string;quantity:number;unit:string;unitPriceCents:number;discountCents:number;totalCents:number;photoPng?:Uint8Array}[];
  subtotalCents:number;discountCents:number;surchargeCents:number;shippingCents:number;totalCents:number;
  paymentTerms:string;deliveryTerms:string;notes:string;thankYou:string;logoPng?:Uint8Array;
};

const navy=rgb(.035,.12,.25),blue=rgb(.035,.39,.74),cyan=rgb(.0,.72,.9),muted=rgb(.35,.43,.53),line=rgb(.82,.87,.92),pale=rgb(.94,.97,.99),white=rgb(1,1,1);
const W=595.28,H=841.89,M=40,content=W-2*M;
const printable=(value:string)=>value.replace(/[\u2013\u2014]/g,'-').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/[^\u0020-\u007e\u00a0-\u00ff]/g,'?');

function wrap(text:string,font:PDFFont,size:number,width:number){
  const result:string[]=[];
  for(const paragraph of printable(text).split(/\r?\n/)){
    const words=paragraph.split(/\s+/).filter(Boolean);
    if(!words.length){result.push('');continue;}
    let current='';
    for(const word of words){
      const attempt=current?`${current} ${word}`:word;
      if(font.widthOfTextAtSize(attempt,size)<=width){current=attempt;continue;}
      if(current){result.push(current);current='';}
      let part='';
      for(const char of word){
        if(part&&font.widthOfTextAtSize(part+char,size)>width){result.push(part);part='';}
        part+=char;
      }
      current=part;
    }
    if(current)result.push(current);
  }
  return result;
}

export async function generateQuotePdf(data:QuotePdfData):Promise<Uint8Array>{
  const pdf=await PDFDocument.create();
  const regular=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  const order=data.kind==='order',sale=data.kind==='sale';
  const documentName=order?'Pedido':sale?'Comprovante de venda':'Orçamento';
  const headerName=sale?'COMPROVANTE COMERCIAL':`${documentName.toUpperCase()} COMERCIAL`;
  pdf.setTitle(`${documentName} ${data.number} - ${data.company.tradeName}`);
  pdf.setAuthor('TR Control | TR Design');
  pdf.setSubject('Proposta comercial não fiscal');
  let logo:Awaited<ReturnType<typeof pdf.embedPng>>|null=null;
  if(data.logoPng?.length){try{logo=await pdf.embedPng(data.logoPng);}catch{logo=null;}}
  let page!:PDFPage,y=0;
  const draw=(value:string,x:number,top:number,size=9,font:PDFFont=regular,color=navy)=>page.drawText(printable(value),{x,y:top-size,size,font,color});
  const drawRight=(value:string,right:number,top:number,size=9,font:PDFFont=regular,color=navy)=>{const s=printable(value);draw(s,right-font.widthOfTextAtSize(s,size),top,size,font,color);};
  const rule=(top:number,x=M,width=content,color=line)=>page.drawLine({start:{x,y:top},end:{x:x+width,y:top},thickness:.7,color});
  const tableHeader=()=>{
    page.drawRectangle({x:M,y:y-25,width:content,height:25,color:navy});
    draw('PRODUTO / SERVIÇO',M+9,y-6,7.6,bold,white);
    drawRight('QTD.',M+314,y-6,7.6,bold,white);
    drawRight('UNIT.',M+395,y-6,7.6,bold,white);
    drawRight('DESC.',M+450,y-6,7.6,bold,white);
    drawRight('TOTAL',W-M-8,y-6,7.6,bold,white);
    y-=25;
  };
  const newPage=(first=false,includeTable=true)=>{
    page=pdf.addPage([W,H]);
    page.drawRectangle({x:0,y:H-10,width:W,height:10,color:navy});
    page.drawRectangle({x:M,y:H-55,width:5,height:31,color:cyan});
    draw(first?headerName:`${headerName} · CONTINUAÇÃO`,M+16,H-26,12,bold,navy);
    drawRight(`#${data.number}`,W-M,H-29,12,bold,blue);
    rule(H-67);
    y=H-83;
    if(first){
      const logoTop=y;
      if(logo){const scale=Math.min(155/logo.width,53/logo.height,1);page.drawImage(logo,{x:M,y:logoTop-55,width:logo.width*scale,height:logo.height*scale});}
      const companyX=logo?M+172:M;
      draw(data.company.tradeName,companyX,y,14,bold,navy);y-=19;
      for(const companyLine of [data.company.legalName,data.company.taxId?`CNPJ/CPF ${data.company.taxId}`:'',data.company.address,
        [data.company.phone?`Tel. ${data.company.phone}`:'',data.company.whatsapp?`WhatsApp ${data.company.whatsapp}`:''].filter(Boolean).join('  ·  '),data.company.email].filter(Boolean)){
        for(const text of wrap(companyLine,regular,8.2,W-M-companyX)){draw(text,companyX,y,8.2,regular,muted);y-=11;}
      }
      y=Math.min(y,logoTop-58)-15;
      page.drawRectangle({x:M,y:y-69,width:content,height:69,color:pale});
      draw('CLIENTE',M+11,y-8,7.2,bold,blue);
      draw(data.customer.name,M+11,y-21,10,bold,navy);
      if(data.customer.taxId)draw(`CNPJ/CPF ${data.customer.taxId}`,M+11,y-37,8,regular,muted);
      if(data.customer.phone)draw(`Contato ${data.customer.phone}`,M+11,y-49,8,regular,muted);
      drawRight(`Emissão ${new Date(data.issuedAt).toLocaleDateString('pt-BR')}`,W-M-11,y-9,8,regular,muted);
      if(data.validUntil)drawRight(`${order?'Entrega prevista':'Validade'} ${formatQuoteDate(data.validUntil)}`,W-M-11,y-24,8,bold,navy);
      else if(sale)drawRight('Venda concluída',W-M-11,y-24,8,bold,navy);
      if(data.seller)drawRight(`Vendedor ${data.seller}`,W-M-11,y-39,8,regular,muted);
      y-=87;
    }
    if(includeTable)tableHeader();
  };
  newPage(true);
  for(let index=0;index<data.lines.length;index++){
    const item=data.lines[index];
    const names=wrap(item.name,bold,8.5,item.photoPng?173:205);
    const rowHeight=Math.max(item.photoPng?48:31,names.length*11+14);
    if(y-rowHeight<150)newPage();
    if(index%2===0)page.drawRectangle({x:M,y:y-rowHeight,width:content,height:rowHeight,color:pale});
    if(item.photoPng?.length){
      try{const photo=await pdf.embedPng(item.photoPng);const scale=Math.min(35/photo.width,35/photo.height);
        const width=photo.width*scale,height=photo.height*scale;
        page.drawImage(photo,{x:M+8+(35-width)/2,y:y-8-height-(35-height)/2,width,height});
      }catch{/* Invalid optional thumbnail is omitted. */}
    }
    names.forEach((name,i)=>draw(name,M+(item.photoPng?50:9),y-8-i*11,8.5,bold,navy));
    drawRight(`${Number(item.quantity).toLocaleString('pt-BR',{maximumFractionDigits:4})} ${item.unit}`,M+314,y-11,8,regular,navy);
    drawRight(formatMoney(item.unitPriceCents),M+395,y-11,8,regular,navy);
    drawRight(formatMoney(item.discountCents),M+450,y-11,8,regular,navy);
    drawRight(formatMoney(item.totalCents),W-M-8,y-11,8,bold,navy);
    y-=rowHeight;rule(y);
  }
  const sections=[
    [sale?'PAGAMENTOS REGISTRADOS':'CONDIÇÕES DE PAGAMENTO',data.paymentTerms],['ENTREGA / RETIRADA',data.deliveryTerms],
    ['OBSERVAÇÕES COMERCIAIS',data.notes],['AGRADECIMENTO',data.thankYou],
  ].filter(([,value])=>Boolean(value.trim()));
  const totalsHeight=91;
  if(y-totalsHeight<125)newPage(false,false);
  y-=14;
  const sub= data.subtotalCents||data.lines.reduce((sum,item)=>sum+item.totalCents,0);
  for(const [label,value] of [['Subtotal',sub],['Desconto geral',-data.discountCents],['Acréscimo',data.surchargeCents],['Frete',data.shippingCents]] as [string,number][]){
    draw(label,W-M-190,y,8,regular,muted);drawRight(formatMoney(value),W-M-6,y,8,bold,navy);y-=15;
  }
  page.drawRectangle({x:W-M-203,y:y-29,width:203,height:30,color:blue});
  draw(order?'TOTAL DO PEDIDO':sale?'TOTAL DA VENDA':'TOTAL DA PROPOSTA',W-M-196,y-8,8,bold,white);drawRight(formatMoney(data.totalCents),W-M-8,y-7,12,bold,white);y-=47;
  const shortSections=sections.map(([title,value])=>({title,lines:wrap(value,regular,8.4,(content-25)/2)}));
  if(shortSections.every(section=>section.lines.length<=4)){
    for(let i=0;i<shortSections.length;i+=2){
      const pair=shortSections.slice(i,i+2),height=Math.max(...pair.map(section=>18+section.lines.length*11))+8;
      if(y-height<59)newPage(false,false);
      pair.forEach((section,column)=>{
        const x=M+column*(content+25)/2;
        draw(section.title,x,y,7.2,bold,blue);
        section.lines.forEach((item,index)=>draw(item,x,y-15-index*11,8.4,regular,navy));
      });
      y-=height;
    }
  }else{
    for(const [title,value] of sections){
      const sectionLines=wrap(value,regular,9,content-12);
      if(y<95)newPage(false,false);
      draw(title,M,y,7.5,bold,blue);y-=16;
      for(const item of sectionLines){
        if(y<75)newPage(false,false);
        draw(item,M,y,9,regular,navy);y-=12;
      }
      y-=10;
    }
  }
  const pages=pdf.getPages();
  pages.forEach((current,index)=>{
    current.drawLine({start:{x:M,y:51},end:{x:W-M,y:51},thickness:.7,color:line});
    current.drawText('DOCUMENTO COMERCIAL NÃO FISCAL',{x:M,y:36,size:7,font:bold,color:blue});
    current.drawText('Desenvolvido com TR Control | Tecnologia TR Design.',{x:M,y:24,size:7,font:regular,color:muted});
    const label=`Página ${index+1} de ${pages.length}`;
    current.drawText(label,{x:W-M-regular.widthOfTextAtSize(label,7),y:24,size:7,font:regular,color:muted});
  });
  return pdf.save();
}
