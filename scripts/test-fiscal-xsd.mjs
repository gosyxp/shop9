import { powerShell } from '../src/lib/powershell.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const script='scripts/Fiscal-Validate-Xml.ps1';
const run=request=>spawnSync(powerShell,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',script,'-Action','Validate'],
  {input:JSON.stringify(request),encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:2*1024*1024});
const event=`<detEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><descEvento>Aceite de crédito na apuração por emissão de nota de débito</descEvento><cOrgaoAutor>29</cOrgaoAutor><tpAutor>2</tpAutor><verAplic>TRControl</verAplic><indAceitacao>1</indAceitacao></detEvento>`;
const good=run({kind:'EventDetail',event_code:'211134',xml:event});
assert.equal(good.status,0,good.stderr);
assert.equal(JSON.parse(good.stdout).valid,true,good.stdout);
const wrong=run({kind:'EventDetail',event_code:'211134',xml:event.replace('<indAceitacao>1','<indAceitacao>9')});
assert.equal(wrong.status,0,wrong.stderr);
assert.equal(JSON.parse(wrong.stdout).valid,false,'enumeracao de evento deve rejeitar 9');
const nfe=run({kind:'NFe',expected_model:'55',xml:'<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe/></NFe>'});
assert.equal(nfe.status,0,nfe.stderr);
assert.equal(JSON.parse(nfe.stdout).valid,false,'NF-e incompleta deve falhar no XSD oficial');
const xxe=run({kind:'NFe',expected_model:'55',xml:'<!DOCTYPE NFe [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><NFe xmlns="http://www.portalfiscal.inf.br/nfe">&xxe;</NFe>'});
assert.notEqual(xxe.status,0,'DTD/XXE deve ser recusado');
console.log('XSD oficial 010i: evento válido aceito, evento e NF-e inválidos recusados, DTD bloqueada.');
