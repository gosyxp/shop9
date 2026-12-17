import { powerShell } from '../src/lib/powershell.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const key='22345678901234567890123456789012345678901234';
const xmlFor=count=>`<?xml version="1.0" encoding="UTF-8"?><NFe><infNFe Id="NFe${key}"><ide><nNF>1</nNF><dhEmi>2026-12-12T12:00:00-03:00</dhEmi></ide><emit><CNPJ>04252011000110</CNPJ><xNome>Fornecedor sintetico</xNome></emit><dest><CNPJ>11222333000181</CNPJ></dest>${Array.from({length:count},(_,i)=>`<det nItem="${i+1}"><prod><cProd>BULK-${i+1}</cProd><xProd>Produto sintetico ${i+1}</xProd><uCom>UN</uCom><qCom>1</qCom><vUnCom>1.00</vUnCom><vProd>1.00</vProd></prod><imposto><ICMS><ICMS00><vICMS>0.18</vICMS></ICMS00></ICMS><IPI><IPITrib><vIPI>0.03</vIPI></IPITrib></IPI><PIS><PISAliq><vPIS>0.02</vPIS></PISAliq></PIS><COFINS><COFINSAliq><vCOFINS>0.09</vCOFINS></COFINSAliq></COFINS></imposto></det>`).join('')}<total><ICMSTot><vProd>${count}.00</vProd><vNF>${count}.00</vNF></ICMSTot></total></infNFe></NFe>`;
const parse=count=>spawnSync(powerShell,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File','scripts/Parse-NFe-Xml.ps1'],
  {input:xmlFor(count),encoding:'utf8',maxBuffer:2*1024*1024,timeout:10000,windowsHide:true});

const accepted=parse(150);
assert.ifError(accepted.error);
assert.equal(accepted.status,0,accepted.stderr);
const parsed=JSON.parse(accepted.stdout);
assert.equal(parsed.items.length,150);
for(const item of parsed.items){
  assert.deepEqual([item.icms_cents,item.ipi_cents,item.pis_cents,item.cofins_cents],[18,3,2,9]);
}
assert.equal(parsed.invoice_total_cents,15000);
assert.equal(parsed.product_total_cents,15000);
assert.equal(parsed.recipient_tax_id,'11222333000181');
const rejected=parse(151);
assert.ifError(rejected.error);
assert.notEqual(rejected.status,0,'151 itens devem ser rejeitados');
assert.match(rejected.stderr,/150 itens/);
console.log('Parser XML: 150 itens aceitos e 151 itens bloqueados.');
