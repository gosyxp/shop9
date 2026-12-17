import { powerShell } from '../src/lib/powershell.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const parser=process.argv[2]?path.resolve(process.argv[2]):path.join(root,'scripts','Parse-NFe-Xml.ps1');
const key='1'.repeat(44);
function xml({unit='0.3333333333',quantity='3.0000',product='1.00',invoice='1.10',tax='0.18',duplicate=false}={}){
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${key}">
<ide><nNF>123</nNF><dhEmi>2026-12-15T10:00:00-03:00</dhEmi></ide>
<emit><xNome>Fornecedor Sintetico R26</xNome><CNPJ>12345678000199</CNPJ></emit>
<dest><CPF>52998224725</CPF></dest>
<det nItem="1"><prod><cProd>SINT-R26</cProd><xProd>Produto Sintetico R26</xProd><uCom>UN</uCom><cEAN>7891234567895</cEAN><NCM>19059090</NCM><qCom>${quantity}</qCom><vUnCom>${unit}</vUnCom><vProd>${product}</vProd></prod><imposto><ICMS><ICMS00><vICMS>${tax}</vICMS></ICMS00></ICMS><IPI><IPITrib><vIPI>0.03</vIPI></IPITrib></IPI><PIS><PISAliq><vPIS>0.02</vPIS></PISAliq></PIS><COFINS><COFINSAliq><vCOFINS>0.09</vCOFINS></COFINSAliq></COFINS></imposto></det>
<total><ICMSTot><vProd>${product}</vProd><vFrete>0.10</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vOutro>0.00</vOutro><vNF>${invoice}</vNF></ICMSTot></total>
${duplicate?'<cobr><dup><nDup>001</nDup><dVenc>2027-01-15</dVenc><vDup>1.10</vDup></dup></cobr>':''}
</infNFe></NFe></nfeProc>`;
}
function parse(input){
  const result=spawnSync(powerShell,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',parser],{input,encoding:'utf8',windowsHide:true});
  if(result.status!==0)throw new Error(result.stderr.trim());
  return JSON.parse(result.stdout);
}
const highPrecision=parse(xml());
assert.equal(highPrecision.invoice_total_cents,110);
assert.equal(highPrecision.recipient_tax_id,'52998224725');
assert.equal(highPrecision.product_total_cents,100);
assert.equal(highPrecision.items[0].unit_cost_raw,'0.3333333333');
assert.equal(highPrecision.items[0].unit_cost_cents,33);
assert.equal(highPrecision.items[0].total_cents,100);
assert.equal(highPrecision.items[0].icms_cents,18);
assert.equal(highPrecision.items[0].ipi_cents,3);
assert.equal(highPrecision.items[0].pis_cents,2);
assert.equal(highPrecision.items[0].cofins_cents,9);
assert.equal(highPrecision.invoice_details.freight_cents,10);
assert.equal(highPrecision.invoice_details.discount_cents,0);
assert.deepEqual(highPrecision.invoice_details.installments,[]);
const withDuplicate=parse(xml({duplicate:true}));
assert.equal(withDuplicate.invoice_details.installments[0].due_on,'2027-01-15');
assert.equal(withDuplicate.invoice_details.installments[0].amount_cents,110);
const simple=parse(xml({unit:'1.00',quantity:'1.0000',invoice:'1.00'}));
assert.equal(simple.product_total_cents,simple.invoice_total_cents);
assert.throws(()=>parse(xml({product:'2.00'})),/diverge|divergem/i);
console.log('XML sintético: preço com 10 decimais, ajuste de cabeçalho, tributos e divergência dos produtos conferidos.');
