import {zipSync,unzipSync,strToU8,strFromU8} from 'fflate';
import {SaxesParser} from 'saxes';

export type SheetCell=number|string|null|undefined;
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg='http://schemas.openxmlformats.org/package/2006/relationships';
const xml=(s:string)=>strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+s);
const escapeText=(v:string)=>v.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,'')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function column(n:number){
  let text='';for(n++;n>0;n=Math.floor((n-1)/26))text=String.fromCharCode(65+(n-1)%26)+text;
  return text;
}

// Text is always written as inlineStr. Product codes retain leading zeroes
// and text beginning with "=" never becomes a formula when opened by Excel.
export function workbook(title:string,rows:SheetCell[][]){
  const cols=rows[0]?.length||0;
  if(!cols||cols>64||rows.length>10001)throw Error('Confira o tamanho da planilha.');
  const widths=rows[0].map((_,i)=>Math.min(45,Math.max(13,...rows.slice(0,100).map(row=>String(row[i]??'').length+3))));
  const sheet=rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>{
    const ref='r="'+column(j)+(i+1)+'"';
    if(typeof v==='number'&&Number.isFinite(v))return '<c '+ref+'><v>'+v+'</v></c>';
    return '<c '+ref+' t="inlineStr" s="'+(i?0:1)+'"><is><t xml:space="preserve">'+escapeText(String(v??''))+'</t></is></c>';
  }).join('')+'</row>').join('');
  const name=escapeText(title.replace(/[\\/*?:[\]]/g,' ').trim().slice(0,31)||'Relatório');
  return zipSync({
    '[Content_Types].xml':xml(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
      </Types>`),
    '_rels/.rels':xml(`<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml':xml(`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels':xml(`<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml':xml(`<styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>
      <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
      <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="FF11457D"/></patternFill></fill></fills>
      <borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
      <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/></cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
    'xl/worksheets/sheet1.xml':xml(`<worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols>
      <sheetData>${sheet}</sheetData><autoFilter ref="A1:${column(cols-1)}${rows.length}"/></worksheet>`),
  },{level:4});
}

export function downloadSheet(title:string,rows:SheetCell[][]){
  const blob=new Blob([new Uint8Array(workbook(title,rows))],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=title+'.xlsx';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

function parseXml(content:Uint8Array,open:(name:string,attr:(key:string)=>string)=>void,
  text:(value:string)=>void,close:(name:string)=>void){
  const parser=new SaxesParser({xmlns:true});
  let depth=0;
  parser.on('doctype',()=>{throw Error('Declaração externa não permitida.')});
  parser.on('opentag',tag=>{
    if(++depth>48)throw Error('Estrutura da planilha muito profunda.');
    open(tag.local,k=>tag.attributes[k]?.value??(k==='r:id'?
      Object.values(tag.attributes).find(a=>a.local==='id'&&a.uri.endsWith('/relationships'))?.value:'')??'');
  });
  parser.on('text',text);parser.on('cdata',text);parser.on('closetag',tag=>{depth--;close(tag.local)});
  parser.write(strFromU8(content)).close();
}
export function readWorkbook(input:Uint8Array,maxRows=5000){
  return firstWorksheet(input,maxRows).rows;
}

export function firstWorksheet(input:Uint8Array,maxRows=5000){
  if(input.byteLength>2_000_000)throw Error('Use uma planilha de até 2 MB.');
  let bytes=0;
  function extract(names:string[]){
    const wanted=new Set(names),seen=new Set<string>();
    return unzipSync(input,{filter:f=>{
      if(seen.size>=300||/vbaProject\.bin|^xl\/externalLinks\//i.test(f.name))throw Error('Use uma planilha simples, sem macros nem conexões externas.');
      if(seen.has(f.name))throw Error('Planilha com arquivos duplicados.');
      seen.add(f.name);
      if(!wanted.has(f.name))return false;
      bytes+=Math.max(f.originalSize,f.size);
      if(!Number.isSafeInteger(bytes)||bytes>16_000_000)throw Error('A planilha descompactada excede 16 MB.');
      return true;
    }});
  }
  // Sheet numbers do not reflect tab order after a user rearranges a workbook.
  const book='xl/workbook.xml',links='xl/_rels/workbook.xml.rels',meta=extract([book,links]);
  if(!meta[book]||!meta[links])throw Error('Confira a estrutura do arquivo .xlsx.');
  const noop=()=>{};
  let date1904=false,first='',target='';
  parseXml(meta[book],(name,attr)=>{
    if(name==='workbookPr')date1904=['1','true'].includes(attr('date1904'));
    if(!first&&name==='sheet'&&(!attr('state')||attr('state')==='visible'))first=attr('r:id');
  },noop,noop);
  parseXml(meta[links],(name,attr)=>{
    if(name!=='Relationship'||!first||attr('Id')!==first)return;
    if(target||attr('TargetMode')==='External'||!attr('Type').endsWith('/worksheet'))
      throw Error('A primeira aba visível deve ser uma planilha local.');
    target=attr('Target').replace(/^\/xl\//,'').replace(/^\.\//,'');
  },noop,noop);
  if(!/^worksheets\/[^/:\\?#]+\.xml$/.test(target))throw Error('Confira a primeira aba visível do arquivo .xlsx.');
  const files=extract(['xl/sharedStrings.xml','xl/'+target]);
  const sheet=files['xl/'+target],strings=files['xl/sharedStrings.xml'];
  if(!sheet)throw Error('Confira a primeira aba visível do arquivo .xlsx.');
  let current='',reading=false;
  const shared:string[]=[];
  const add=(value:string)=>{
    if(!reading)return;
    current+=value;
    if(current.length>4096)throw Error('Texto de célula muito longo.');
  };
  if(strings)parseXml(strings,name=>{if(name==='si')current='';if(name==='t')reading=true},add,name=>{
    if(name==='t')reading=false;
    if(name==='si'){if(shared.length>100000)throw Error('Muitos textos na planilha.');shared.push(current)}
  });
  const rows:string[][]=[];
  let row:string[]=[],index=0,type='',cells=0;
  reading=false;
  parseXml(sheet,(name,attr)=>{
    if(name==='row')row=[];
    if(name==='f')throw Error('Substitua as fórmulas por valores antes de importar.');
    if(name==='c'){
      const letters=attr('r').match(/^[A-Z]+/)?.[0];
      index=letters?[...letters].reduce((n,ch)=>26*n+ch.charCodeAt(0)-64,0)-1:row.length;
      if(index<row.length)throw Error('Células repetidas ou fora de ordem.');
      if(index>=64||++cells>160000)throw Error('Use até 64 colunas e 160 mil células.');
      type=attr('t');current='';
      if(type==='e')throw Error('Remova as células com erro.');
    }
    if(name==='t'||name==='v')reading=true;
  },add,name=>{
    if(name==='t'||name==='v')reading=false;
    if(name==='c'){
      const value=type==='s'?shared[Number(current)]:current;
      if(value==null)throw Error('Referência de texto inválida.');
      while(row.length<index)row.push('');
      row[index]=value;
    }
    if(name==='row'&&row.some(c=>c.trim())){
      if(rows.length>maxRows)throw Error('O limite é de '+maxRows+' linhas de dados.');
      rows.push(row);
    }
  });
  return {rows,date1904};
}
