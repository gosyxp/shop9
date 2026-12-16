import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';

const script=path.resolve('scripts/Fiscal-Test-Certificate.ps1');
const scope={company_id:randomUUID(),branch_id:randomUUID(),storage_id:randomUUID()};
const run=(action,input)=>new Promise((resolve,reject)=>{
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',script,'-Action',action],{windowsHide:true,stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';
 child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
 child.stdout.on('data',value=>stdout+=value);child.stderr.on('data',value=>stderr+=value);
 child.on('error',reject);child.on('close',code=>code===0?resolve(JSON.parse(stdout)):reject(new Error(stderr.trim()||`PowerShell ${code}`)));
 child.stdin.end(JSON.stringify(input),'utf8');
});
const verifyXml=xml=>new Promise((resolve,reject)=>{
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',path.resolve('scripts/Fiscal-Verify-NFe-Signature.ps1')],{windowsHide:true,stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';
 child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
 child.stdout.on('data',value=>stdout+=value);child.stderr.on('data',value=>stderr+=value);
 child.on('error',reject);child.on('close',code=>code===0?resolve(JSON.parse(stdout)):reject(new Error(stderr.trim()||`PowerShell ${code}`)));
 child.stdin.end(xml,'utf8');
});
try{
 const created=await run('CreateTest',scope);
 assert.equal(created.test_only,true);
 assert.match(created.thumbprint,/^[A-F0-9]{40}$/i);
 assert.match(created.subject,/TR CONTROL TEST ONLY/);
 const signed=await run('SignTest',scope);
 assert.equal(signed.signature_valid,true);
 assert.equal(signed.tampering_rejected,true);
 const key='1'.repeat(44);
 const nfe=`<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${key}" versao="4.00"><ide><mod>55</mod></ide></infNFe></NFe>`;
 const fiscal=await run('SignNFeXmlTest',{...scope,xml:nfe});
 assert.equal(fiscal.signature_valid,true);
 assert.equal(fiscal.tampering_rejected,true);
 assert.match(fiscal.signed_xml,/<Signature/);
 assert.match(fiscal.signed_xml,/xmldsig#rsa-sha1/);
 assert.match(fiscal.signed_xml,/xmldsig#sha1/);
 assert.match(fiscal.signed_xml,new RegExp(`URI="#NFe${key}"`));
 assert.equal((await verifyXml(fiscal.signed_xml)).signature_valid,true);
 assert.equal((await verifyXml(fiscal.signed_xml.replace('<mod>55</mod>','<mod>65</mod>'))).signature_valid,false);
 const evidenceDir=process.env.TR_CONTROL_FISCAL_EVIDENCE_DIR;
 if(evidenceDir){await mkdir(evidenceDir,{recursive:true});await writeFile(path.join(evidenceDir,'nfe-structure-test-signed.xml'),fiscal.signed_xml,'utf8');}
 await assert.rejects(run('SignNFeXmlTest',{...scope,xml:nfe.replace('</NFe>','<infNFe Id="NFe'+'2'.repeat(44)+'"/></NFe>')}),/one infNFe/i);
 await assert.rejects(run('SignNFeXmlTest',{...scope,xml:`<!DOCTYPE NFe [<!ENTITY xxe SYSTEM "file:///c:/Windows/win.ini">]>${nfe}`}),/DTD/i);
 await assert.rejects(run('SignTest',{...scope,branch_id:randomUUID()}),/unavailable/i);
 await assert.rejects(run('ImportTest',{...scope,storage_id:randomUUID(),pfx:'AA==',password:'wrong'}),/size invalid/i);
 console.log('Certificado de teste: DPAPI, escopo, XMLDSig NF-e RSA-SHA1, assinatura RSA-SHA256 genérica e adulteração detectada.');
}finally{await run('RemoveTest',scope).catch(()=>{});}
