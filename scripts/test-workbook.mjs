import {strict as assert} from 'node:assert';
import {unzipSync,zipSync,strToU8} from 'fflate';
import {workbook,readWorkbook} from '../src/lib/workbook.ts';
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
