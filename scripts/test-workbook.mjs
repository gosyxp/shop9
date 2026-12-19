import {strict as assert} from 'node:assert';
import {unzipSync,zipSync,strToU8} from 'fflate';
import {columns,guessMapping,catalogReview,parseCsv} from '../src/lib/stock-sheet.ts';
import {worksheetDate} from '../src/lib/sheet-date.ts';
import {workbook,readWorkbook,firstWorksheet} from '../src/lib/workbook.ts';
import {financeHeaders,parseEntries} from '../src/lib/finance-sheet.ts';
import {datesOf,installments,shiftMonth} from '../src/lib/finance-desk.ts';
import {adjustedPrice,parseQuantity} from '../src/lib/desk.ts';

const sheet=workbook('Café & pão',[['SKU','Produto','Preço'],['000123','=1+1',9.99],['01','Açaí & leite',0]]);
assert.deepEqual(readWorkbook(sheet),[['SKU','Produto','Preço'],['000123','=1+1','9.99'],['01','Açaí & leite','0']]);
assert.throws(()=>readWorkbook(sheet,1),/limite/);
assert.throws(()=>readWorkbook(new Uint8Array(2000001)),/2 MB/);
const files=unzipSync(sheet);
const file=(row,more={})=>zipSync({...files,'xl/worksheets/sheet1.xml':strToU8('<worksheet><sheetData><row>'+row+'</row></sheetData></worksheet>'),...more});
assert.deepEqual(readWorkbook(file('<c r="A1" t="s"><v>0</v></c><c r="C1"><v>5.28</v></c>',
  {'xl/sharedStrings.xml':strToU8('<sst><si><r><t>Leite</t></r><r><t> em pó</t></r></si></sst>')})),[['Leite em pó','','5.28']]);
assert.throws(()=>readWorkbook(file('<c r="A1"><f>1+1</f></c>')),/fórmulas/);
assert.throws(()=>readWorkbook(file('',{'xl/vbaProject.bin':new Uint8Array()})),/macros/);
assert.equal(adjustedPrice(9999,7000,'margin','30'),10000);
assert.equal(adjustedPrice(500,250,'margin','40'),417);
assert.equal(adjustedPrice(500,null,'margin','20'),null);
assert.equal(adjustedPrice(500,250,'margin','100'),null);
assert.equal(adjustedPrice(1234,250,'relative','-10,5'),1104);
assert.equal(adjustedPrice(1234,250,'fixed','0,01'),1);
assert.equal(parseQuantity('1,2345'),1.2345);assert.equal(parseQuantity('0.00001'),null);
console.log('Excel local, limites de importação, SKU, fórmulas, quantidades e margem sobre venda conferidos.');

const installments2028=installments(10001,'2028-01-31',3);
assert.deepEqual(installments2028,[{amount:3334,due:'2028-01-31'},{amount:3334,due:'2028-02-29'},{amount:3333,due:'2028-03-31'}]);
assert.equal(datesOf('2028-02-01').length,29);
assert.equal(shiftMonth('2028-03-31',-1),'2028-02-29');
assert.deepEqual(installments(100,'2031-02-29',1),[]);
assert.deepEqual(installments(1,'2031-01-01',2),[]);
assert.deepEqual(installments(2,'2200-12-31',2),[]);
const financeFile=rows=>workbook('Financeiro',[financeHeaders,...rows]);
const income=['Receber','Mensalidade',1200.9,45292,5,'Cliente','Plano'];
const item=['Pagar','Transporte','1,20','31/01/2028',3,'Motorista'];
assert.deepEqual(parseEntries(financeFile([income,item])),[
  {description:'Mensalidade',amount:120090,due:'2024-01-01',parts:5,party:'Cliente',category:'Plano',kind:'income'},
  {description:'Transporte',amount:120,due:'2028-01-31',parts:3,party:'Motorista',category:'',kind:'expense'},
]);
assert.throws(()=>parseEntries(sheet),/modelo/);
assert.throws(()=>parseEntries(financeFile([item,['Receber','Mensalidade',200,'2026-02-30']])),/linha 3/);
assert.throws(()=>parseEntries(financeFile(Array(101).fill(income))),/parcelas/);
console.log('Parcelas, ano bissexto, vencimentos e validação de títulos do Excel conferidos.');

const sorted=zipSync({...files,
  'xl/workbook.xml':strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'+
    '<workbookPr date1904="1"/><sheets><sheet r:id="R0" state="hidden"/><sheet r:id="R3"/><sheet r:id="R1"/></sheets></workbook>'),
  'xl/_rels/workbook.xml.rels':strToU8('<Relationships><Relationship Id="R1" Type="test/worksheet" Target="worksheets/sheet1.xml"/>'+
    '<Relationship Id="R3" Type="test/worksheet" Target="/xl/worksheets/sheet3.xml"/></Relationships>'),
  'xl/worksheets/sheet3.xml':strToU8('<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>Custo</t></is></c></row></sheetData></worksheet>')
});
assert.deepEqual(firstWorksheet(sorted),{date1904:true,rows:[['Custo']]});
assert.equal(worksheetDate('45292'),'2024-01-01');assert.equal(worksheetDate('43830',true),'2024-01-01');
assert.equal(worksheetDate('60'),'');assert.equal(worksheetDate('59'),'1900-02-28');
const csv=parseCsv('nome;sku;codigo_barras;unidade;preco_venda\r\n"Café; torrado";002;000999;UN;19,90');
const legacy=catalogReview(csv,guessMapping(csv[0]),false);
assert.equal(legacy.products[0].barcode,'000999');assert.equal(legacy.products[0].price,1990);
assert.equal(legacy.products[0].name,'Café; torrado');assert.equal(legacy.products[0].qty,0);
assert.deepEqual(legacy.issues,[]);
const headers=Object.values(columns);
const draft=['Café 250 g','CAF-025','0012345678905','UN','16.90','11,50','12','4','20','A','03','02','CAF-01','31/12/2099'];
const review=catalogReview([headers,draft],guessMapping(headers),false);
assert.deepEqual(review.issues,[]);
assert.deepEqual(review.products[0],{name:draft[0],sku:draft[1],barcode:draft[2],unit:'UN',price:1690,cost:1150,qty:12,
  minimum:4,maximum:20,aisle:'A',shelf:'03',slot:'02',lot:'CAF-01',expires:'2099-12-31'});
assert.equal(guessMapping(['Nome','Físico','Preço de venda']).qty,-1);
assert.equal(catalogReview([headers,draft,draft],guessMapping(headers),false).issues.length,2);
assert.ok(catalogReview([headers,draft.with(8,'1')],guessMapping(headers),false).issues.some(i=>i.includes('mínimo')));
assert.ok(catalogReview([headers,draft.with(6,'0')],guessMapping(headers),false).issues.some(i=>i.includes('validade')));
console.log('Ordem de abas, datas de Excel, CSV antigo, endereço, saldo e lote conferidos.');
