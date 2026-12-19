import {strict as assert} from 'node:assert';
import {unzipSync,zipSync,strToU8} from 'fflate';
import {workbook,readWorkbook} from '../src/lib/workbook.ts';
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
