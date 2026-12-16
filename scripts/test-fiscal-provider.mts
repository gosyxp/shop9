import assert from 'node:assert/strict';
import {buildDfeSoap,ControlledFiscalProvider,OfficialHomologationFiscalProvider,officialDfeSoapSender}
 from '../src/lib/fiscal-provider.ts';

const cnpj='12345678000195';
const request={cnpj,lastNsu:'000000000000000'};
const response=`<retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>2</tpAmb>`+
 `<verAplic>CONTROLLED</verAplic><cStat>137</cStat><xMotivo>Nenhum documento</xMotivo>`+
 `<dhResp>2026-12-13T00:00:00-03:00</dhResp><ultNSU>000000000000000</ultNSU>`+
 `<maxNSU>000000000000000</maxNSU></retDistDFeInt>`;
assert.match(buildDfeSoap(request),/<tpAmb>2<\/tpAmb><cUFAutor>91<\/cUFAutor>/);
assert.match(buildDfeSoap(request),/<distNSU><ultNSU>000000000000000<\/ultNSU><\/distNSU>/);
assert.throws(()=>buildDfeSoap({...request,cnpj:'1<x'}));
assert.throws(()=>officialDfeSoapSender('https://example.com/'));
const controlled=new ControlledFiscalProvider(response);
assert.equal(controlled.info.environment,'synthetic');
assert.equal(controlled.info.capabilities.nfe_authorization,false);
assert.equal((await controlled.distributeDfe(request)).next_poll_seconds,3600);
let sent=0;
const certificate={pfx:Buffer.alloc(200),passphrase:'test-only',cnpj};
const official=new OfficialHomologationFiscalProvider(certificate,async xml=>{sent++;assert.match(xml,/<CNPJ>12345678000195<\/CNPJ>/);return response;});
const previous=process.env.TR_CONTROL_FISCAL_HOMOLOGATION_CALLS;
try{
 delete process.env.TR_CONTROL_FISCAL_HOMOLOGATION_CALLS;
 await assert.rejects(official.distributeDfe(request),/bloqueada/i);
 assert.equal(sent,0,'sem autorização nenhuma chamada sai');
 process.env.TR_CONTROL_FISCAL_HOMOLOGATION_CALLS='AUTHORIZED';
 await assert.rejects(official.distributeDfe({...request,cnpj:'00000000000000'}),/diverge/i);
 assert.equal(sent,0,'CNPJ divergente não chama transporte');
 const parsed=await official.distributeDfe(request);
 assert.equal(parsed.source,'official_homologation');
 assert.equal(sent,1,'adaptador processa resposta controlada por sender injetado');
}finally{
 if(previous===undefined)delete process.env.TR_CONTROL_FISCAL_HOMOLOGATION_CALLS;
 else process.env.TR_CONTROL_FISCAL_HOMOLOGATION_CALLS=previous;
}
console.log('Provider fiscal: SOAP distNSU, capacidades, bloqueio oficial, CNPJ, endpoint e resposta controlada aprovados.');
