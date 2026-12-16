import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont } from 'pdf-lib';

export type ReportPdfData={
  title:string;subtitle:string;companyName:string;companyDetails:string[];
  columns:{label:string;width:number;align?:'right'}[];rows:string[][];
  metrics:{label:string;value:string}[];note:string;logoPng?:Uint8Array;
};
const W=595.28,H=841.89,M=40,C=W-M*2;
const navy=rgb(.035,.12,.25),blue=rgb(.035,.39,.74),cyan=rgb(0,.72,.9),muted=rgb(.35,.43,.53);
const pale=rgb(.94,.97,.99),line=rgb(.82,.87,.92),white=rgb(1,1,1);
const printable=(value:string)=>value.replace(/[\u2013\u2014]/g,'-').replace(/[\u2018\u2019]/g,"'")
  .replace(/[\u201c\u201d]/g,'"').replace(/[^\u0020-\u007e\u00a0-\u00ff]/g,'?');
function wrap(value:string,font:PDFFont,size:number,width:number){
  const result:string[]=[];
  for(const paragraph of printable(value).split(/\r?\n/)){
    const words=paragraph.split(/\s+/).filter(Boolean);let current='';
    for(const word of words){
      const candidate=current?`${current} ${word}`:word;
      if(font.widthOfTextAtSize(candidate,size)<=width){current=candidate;continue;}
      if(current){result.push(current);current='';}
      let piece='';
      for(const character of word){
        if(piece&&font.widthOfTextAtSize(piece+character,size)>width){result.push(piece);piece='';}
        piece+=character;
      }
      current=piece;
    }
    result.push(current);
  }
  return result;
}

export async function generateReportPdf(data:ReportPdfData):Promise<Uint8Array>{
  if(data.columns.length===0||data.columns.some(column=>column.width<=0)
    ||Math.abs(data.columns.reduce((sum,column)=>sum+column.width,0)-C)>1
    ||data.rows.some(row=>row.length!==data.columns.length))throw new Error('Estrutura de relatório inválida.');
  const pdf=await PDFDocument.create();
  const regular=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  pdf.setTitle(`${data.title} - ${data.companyName}`);
  pdf.setAuthor('TR Control | TR Design');
  pdf.setSubject('Relatório gerencial não fiscal');
  let logo:Awaited<ReturnType<typeof pdf.embedPng>>|null=null;
  if(data.logoPng?.length){try{logo=await pdf.embedPng(data.logoPng);}catch{logo=null;}}
  let page!:PDFPage,y=0,rowIndex=0;
  const draw=(value:string,x:number,top:number,size=9,font:PDFFont=regular,color=navy)=>
    page.drawText(printable(value),{x,y:top-size,size,font,color});
  const drawRight=(value:string,right:number,top:number,size=9,font:PDFFont=regular,color=navy)=>{
    const safe=printable(value);draw(safe,right-font.widthOfTextAtSize(safe,size),top,size,font,color);
  };
  const tableHeader=()=>{
    page.drawRectangle({x:M,y:y-27,width:C,height:27,color:navy});
    let x=M;
    for(const column of data.columns){
      if(column.align==='right')drawRight(column.label,x+column.width-8,y-8,7.3,bold,white);
      else draw(column.label,x+8,y-8,7.3,bold,white);
      x+=column.width;
    }
    y-=27;
  };
  const newPage=(first=false)=>{
    page=pdf.addPage([W,H]);
    page.drawRectangle({x:0,y:H-10,width:W,height:10,color:navy});
    page.drawRectangle({x:M,y:H-55,width:5,height:31,color:cyan});
    draw(data.title.toUpperCase(),M+16,H-26,12,bold,navy);
    if(!first)drawRight('CONTINUAÇÃO',W-M,H-29,8,bold,blue);
    page.drawLine({start:{x:M,y:H-67},end:{x:W-M,y:H-67},color:line,thickness:.7});
    y=H-84;
    if(first){
      const logoTop=y;
      if(logo){const scale=Math.min(120/logo.width,45/logo.height,1);
        page.drawImage(logo,{x:M,y:logoTop-48,width:logo.width*scale,height:logo.height*scale});}
      const x=logo?M+140:M;
      draw(data.companyName,x,y,12,bold,navy);y-=17;
      for(const detail of data.companyDetails.filter(Boolean)){
        for(const item of wrap(detail,regular,8,W-M-x)){draw(item,x,y,8,regular,muted);y-=11;}
      }
      y=Math.min(y,logoTop-52)-15;
      draw(data.subtitle,M,y,9,bold,blue);y-=19;
      if(data.metrics.length){
        const width=C/data.metrics.length;
        page.drawRectangle({x:M,y:y-49,width:C,height:49,color:pale});
        data.metrics.forEach((metric,index)=>{
          const x=M+index*width+9;
          draw(metric.label,x,y-7,7.2,regular,muted);
          draw(metric.value,x,y-23,10,bold,navy);
        });
        y-=64;
      }
      if(data.note){for(const item of wrap(data.note,regular,8,C)){draw(item,M,y,8,regular,muted);y-=11;}y-=7;}
    }
    tableHeader();
  };
  newPage(true);
  if(!data.rows.length){draw('Nenhum registro no período selecionado.',M+8,y-12,9,regular,muted);}
  for(const row of data.rows){
    const cells=row.map((value,index)=>wrap(value,regular,8,data.columns[index].width-16));
    const height=Math.max(29,...cells.map(items=>items.length*11+12));
    if(y-height<66)newPage();
    if(rowIndex%2===0)page.drawRectangle({x:M,y:y-height,width:C,height,color:pale});
    let x=M;
    cells.forEach((items,index)=>{
      const column=data.columns[index];
      items.forEach((value,lineIndex)=>{
        if(column.align==='right')drawRight(value,x+column.width-8,y-8-lineIndex*11,8,regular,navy);
        else draw(value,x+8,y-8-lineIndex*11,8,regular,navy);
      });
      x+=column.width;
    });
    y-=height;
    page.drawLine({start:{x:M,y},end:{x:W-M,y},color:line,thickness:.5});
    rowIndex++;
  }
  const pages=pdf.getPages();
  pages.forEach((current,index)=>{
    current.drawLine({start:{x:M,y:52},end:{x:W-M,y:52},thickness:.7,color:line});
    current.drawText('RELATÓRIO GERENCIAL NÃO FISCAL',{x:M,y:37,size:7,font:bold,color:blue});
    current.drawText('TR Control | Tecnologia TR Design',{x:M,y:24,size:7,font:regular,color:muted});
    const label=`Página ${index+1} de ${pages.length}`;
    current.drawText(label,{x:W-M-regular.widthOfTextAtSize(label,7),y:24,size:7,font:regular,color:muted});
  });
  return pdf.save();
}
