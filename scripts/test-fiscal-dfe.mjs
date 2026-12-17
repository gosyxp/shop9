import { powerShell } from '../src/lib/powershell.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {gzipSync} from 'node:zlib';

const script='scripts/Fiscal-Parse-Dfe-Response.ps1';
const run=xml=>spawnSync(powerShell,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',script],
 {input:xml,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:8*1024*1024});
const ns='http://www.portalfiscal.inf.br/nfe';
const response=(status,docs='',ult='000000000000001',max='000000000000001')=>
 `<retDistDFeInt xmlns="${ns}" versao="1.01"><tpAmb>2</tpAmb><verAplic>TEST</verAplic><cStat>${status}</cStat><xMotivo>CONTROLLED TEST</xMotivo><dhResp>2026-12-13T00:00:00-03:00</dhResp><ultNSU>${ult}</ultNSU><maxNSU>${max}</maxNSU>${docs}</retDistDFeInt>`;
const empty=run(response('137'));
assert.equal(empty.status,0,empty.stderr);
assert.equal(JSON.parse(empty.stdout).next_poll_seconds,3600);
const summary=`<resNFe xmlns="${ns}"><chNFe>${'1'.repeat(44)}</chNFe><CNPJ>11222333000181</CNPJ>`+
 `<xNome>FORNECEDOR SINTETICO</xNome><dhEmi>2026-12-13T09:00:00-03:00</dhEmi><vNF>18.90</vNF></resNFe>`;
const zipped=gzipSync(Buffer.from(summary)).toString('base64');
const batch=`<loteDistDFeInt><docZip NSU="000000000000001" schema="resNFe_v1.01.xsd">${zipped}</docZip></loteDistDFeInt>`;
const found=run(response('138',batch));
assert.equal(found.status,0,found.stderr);
assert.equal(JSON.parse(found.stdout).documents[0].root,'resNFe');
assert.equal(JSON.parse(found.stdout).documents[0].metadata.supplier_cnpj,'11222333000181');
assert.equal(JSON.parse(found.stdout).documents[0].metadata.total_cents,1890);
assert.equal(JSON.parse(found.stdout).documents[0].metadata.availability,'summary_only');
assert.notEqual(run(response('138',batch+batch)).status,0,'duplicate NSU must fail');
assert.notEqual(run(response('656',batch)).status,0,'documents with rejection must fail');
assert.notEqual(run(response('138',batch,'000000000000000')).status,0,'checkpoint cannot precede document');
assert.notEqual(run(`<!DOCTYPE x [<!ENTITY e SYSTEM "file:///c:/Windows/win.ini">]>${response('137')}`).status,0,'DTD must fail');
const badSummary=gzipSync(Buffer.from(summary.replace('<vNF>18.90</vNF>','<vNF>BAD</vNF>'))).toString('base64');
assert.notEqual(run(response('138',batch.replace(zipped,badSummary))).status,0,'invalid summary amount must fail');
const wrongNamespace=summary.replace('<vNF>18.90</vNF>','<evil:vNF xmlns:evil="urn:evil">18.90</evil:vNF>');
const wrongZip=gzipSync(Buffer.from(wrongNamespace)).toString('base64');
assert.notEqual(run(response('138',batch.replace(zipped,wrongZip))).status,0,'foreign namespace cannot supply summary amount');
console.log('DF-e controlled response: 137 cooldown, 138 gzip document, duplicate NSU, invalid checkpoint and DTD checks passed.');
