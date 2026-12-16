import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from 'pdf-lib';

export type LabelSize='thermal40'|'thermal50'|'a4';
export type LabelProduct={id:string;name:string;sku:string|null;barcode:string|null;sale_price_cents:number;quantity:number};
const left=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const odd=['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
const right=['1110010','1100110','1101100','1000010','1011100','1001110','1010000','1000100','1001000','1110100'];
const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
const mm=(value:number)=>value*72/25.4;
const safe=(value:string)=>value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^\x20-\x7e]/g,'?');
const money=(cents:number)=>`R$ ${(cents/100).toFixed(2).replace('.',',')}`;
function fit(value:string,font:PDFFont,size:number,width:number){
  const text=safe(value).trim();
  if(font.widthOfTextAtSize(text,size)<=width)return text;
  let end=text.length;
  while(end>0&&font.widthOfTextAtSize(`${text.slice(0,end)}...`,size)>width)end--;
  return `${text.slice(0,end)}...`;
}
export function ean13Bars(raw:string|null):string|null{
  if(!raw||!/^\d{12,13}$/.test(raw))return null;
  const code=raw.length===12?`0${raw}`:raw;
  const sum=[...code.slice(0,12)].reduce((value,digit,index)=>value+Number(digit)*(index%2===0?1:3),0);
  if((10-sum%10)%10!==Number(code[12]))return null;
  const pattern=parity[Number(code[0])];
  return '101'+[...code.slice(1,7)].map((digit,index)=>(pattern[index]==='L'?left:odd)[Number(digit)]).join('')+
    '01010'+[...code.slice(7)].map(digit=>right[Number(digit)]).join('')+'101';
}
function drawLabel(page:PDFPage,x:number,y:number,w:number,h:number,company:string,product:LabelProduct,regular:PDFFont,bold:PDFFont){
  page.drawRectangle({x,y,width:w,height:h,borderColor:rgb(.78,.84,.91),borderWidth:.45,color:rgb(1,1,1)});
  const pad=mm(2.4),rightEdge=x+w-pad;
  page.drawText(fit(company,bold,5.2,w-pad*2),{x:x+pad,y:y+h-10,size:5.2,font:bold,color:rgb(.07,.19,.34)});
  page.drawText(fit(product.name,bold,7.4,w-pad*2),{x:x+pad,y:y+h-23,size:7.4,font:bold,color:rgb(.04,.1,.2)});
  page.drawText(money(product.sale_price_cents),{x:x+pad,y:y+h-42,size:14,font:bold,color:rgb(.02,.24,.5)});
  const bars=ean13Bars(product.barcode);
  if(bars){
    const width=Math.min(w-pad*2,mm(34)),barWidth=width/95,start=x+pad;
    for(let i=0;i<bars.length;i++)if(bars[i]==='1')page.drawRectangle({x:start+i*barWidth,y:y+18,width:barWidth,height:14,color:rgb(0,0,0)});
    page.drawText(product.barcode!,{x:start,y:y+7,size:6,font:regular,color:rgb(.1,.15,.24)});
  }else{
    page.drawText(fit(product.barcode?'GTIN inválido: '+product.barcode:'Sem GTIN',regular,5.5,w-pad*2),
      {x:x+pad,y:y+20,size:5.5,font:regular,color:rgb(.35,.4,.47)});
  }
  const sku=fit(`SKU ${product.sku||'-'}`,regular,5.5,w-pad*2);
  page.drawText(sku,{x:Math.max(x+pad,rightEdge-regular.widthOfTextAtSize(sku,5.5)),y:y+7,size:5.5,font:regular,color:rgb(.27,.34,.44)});
}
export async function generateProductLabelsPdf(company:string,products:LabelProduct[],size:LabelSize):Promise<Uint8Array>{
  const total=products.reduce((sum,product)=>sum+product.quantity,0);
  if(!company.trim()||products.length<1||total<1||total>240||products.some(product=>product.quantity<1||product.quantity>100||!Number.isInteger(product.quantity)||product.sale_price_cents<0))
    throw new Error('Seleção de etiquetas inválida.');
  const layout=size==='thermal40'?{width:mm(40),height:mm(30),cols:1,rows:1,pageW:mm(40),pageH:mm(30),gap:0,left:0,top:0}:
    size==='thermal50'?{width:mm(50),height:mm(30),cols:1,rows:1,pageW:mm(50),pageH:mm(30),gap:0,left:0,top:0}:
    size==='a4'?{width:mm(63),height:mm(38),cols:3,rows:7,pageW:595.28,pageH:841.89,gap:mm(3),left:mm(7.5),top:mm(8)}:null;
  if(!layout)throw new Error('Modelo de etiqueta inválido.');
  const pdf=await PDFDocument.create();
  pdf.setTitle(`Etiquetas de produtos - ${company}`);pdf.setAuthor('TR Control | TR Design');
  const regular=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  let page:PDFPage|null=null,index=0;
  for(const product of products)for(let copy=0;copy<product.quantity;copy++){
    if(index%(layout.cols*layout.rows)===0)page=pdf.addPage([layout.pageW,layout.pageH]);
    const cell=index%(layout.cols*layout.rows),col=cell%layout.cols,row=Math.floor(cell/layout.cols);
    const x=layout.left+col*(layout.width+layout.gap);
    const y=layout.pageH-layout.top-(row+1)*layout.height-row*layout.gap;
    drawLabel(page!,x,y,layout.width,layout.height,company,product,regular,bold);index++;
  }
  return pdf.save();
}
