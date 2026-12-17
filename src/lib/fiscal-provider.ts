import { request as httpsRequest } from 'node:https';
import { spawn } from 'node:child_process';
import { powerShell } from './powershell.mjs';
import path from 'node:path';

export type FiscalEnvironment='synthetic'|'homologation'|'production';
export type FiscalCapability='status'|'dfe_distribution'|'nfe_authorization'|'nfce_authorization'|
 'protocol_query'|'cancellation'|'event'|'danfe'|'contingency';
export type FiscalDfeRequest={cnpj:string;lastNsu:string};
export type FiscalDfeResult={status:string;reason:string;ult_nsu:string;max_nsu:string;
 documents:Array<{nsu:string;schema:string;root:string;xml:string}>;next_poll_seconds:number;source:string};
export type FiscalProviderInfo={id:string;environment:FiscalEnvironment;
 capabilities:Readonly<Record<FiscalCapability,boolean>>};
export interface FiscalProvider{
 readonly info:FiscalProviderInfo;
 distributeDfe(request:FiscalDfeRequest):Promise<FiscalDfeResult>;
}
export class FiscalUnavailableError extends Error{constructor(message:string){super(message);this.name='FiscalUnavailableError';}}

const capabilities=(dfe:boolean):Readonly<Record<FiscalCapability,boolean>>=>Object.freeze({
 status:false,dfe_distribution:dfe,nfe_authorization:false,nfce_authorization:false,
 protocol_query:false,cancellation:false,event:false,danfe:false,contingency:false,
});
const officialDfeHomolog='https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx';
const esc=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export function buildDfeSoap(request:FiscalDfeRequest):string{
 if(!/^\d{14}$/.test(request.cnpj)||!/^\d{15}$/.test(request.lastNsu))
  throw new Error('CNPJ ou NSU de consulta inválido.');
 return `<?xml version="1.0" encoding="utf-8"?>`+
 `<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">`+
 `<soap12:Body><nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe">`+
 `<nfeDadosMsg><distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">`+
 `<tpAmb>2</tpAmb><cUFAutor>91</cUFAutor><CNPJ>${esc(request.cnpj)}</CNPJ>`+
 `<distNSU><ultNSU>${esc(request.lastNsu)}</ultNSU></distNSU>`+
 `</distDFeInt></nfeDadosMsg></nfeDistDFeInteresse></soap12:Body></soap12:Envelope>`;
}

export type FiscalClientCertificate={pfx:Buffer;passphrase:string;cnpj:string};
export type SoapSender=(xml:string,certificate:FiscalClientCertificate)=>Promise<string>;
export function officialDfeSoapSender(endpoint=officialDfeHomolog):SoapSender{
 const target=new URL(endpoint);
 if(target.href!==officialDfeHomolog)throw new Error('Endpoint DF-e não autorizado.');
 return (xml,certificate)=>new Promise<string>((resolve,reject)=>{
  if(!/^\d{14}$/.test(certificate.cnpj)||certificate.pfx.length<100||certificate.pfx.length>1048576)
   return reject(new Error('Certificado cliente inválido.'));
  const body=Buffer.from(xml,'utf8');
  if(body.length>1048576)return reject(new Error('SOAP DF-e excede 1 MB.'));
  const req=httpsRequest(target,{method:'POST',pfx:certificate.pfx,passphrase:certificate.passphrase,
   minVersion:'TLSv1.2',rejectUnauthorized:true,timeout:15000,
   headers:{'content-type':'application/soap+xml; charset=utf-8; action="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse"',
    'content-length':body.length}},res=>{
    let chunks:Buffer[]=[];let length=0;
    res.on('data',(part:Buffer)=>{length+=part.length;if(length>6*1024*1024){req.destroy(new Error('Resposta DF-e excede 6 MB.'));return;}chunks.push(part);});
    res.on('end',()=>{
     if(res.statusCode!==200)return reject(new FiscalUnavailableError(`HTTP DF-e ${res.statusCode??'desconhecido'}`));
     const response=Buffer.concat(chunks).toString('utf8');chunks=[];resolve(response);
    });
   });
  req.on('timeout',()=>req.destroy(new FiscalUnavailableError('Tempo de consulta DF-e excedido.')));
  req.on('error',reject);req.end(body);
 });
}

export function parseDfeResponse(xml:string):Promise<FiscalDfeResult>{
 if(Buffer.byteLength(xml,'utf8')>2000000)throw new Error('Resposta DF-e excede 2 MB para processamento.');
 const script=path.join(process.cwd(),'scripts','Fiscal-Parse-Dfe-Response.ps1');
 return new Promise((resolve,reject)=>{
  const child=spawn(powerShell,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',script],
   {windowsHide:true,stdio:['pipe','pipe','pipe']});
  let stdout='',stderr='';
  const timer=setTimeout(()=>child.kill(),15000);
  child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
  child.stdout.on('data',(value:string)=>{stdout+=value;if(stdout.length>8*1024*1024)child.kill();});
  child.stderr.on('data',(value:string)=>{stderr+=value;if(stderr.length>8192)child.kill();});
  child.on('error',(error:NodeJS.ErrnoException)=>{
    clearTimeout(timer);
    reject(error.code === 'ENOENT' ? new Error('PowerShell indisponível para processar o XML.') : error);
  });
  child.on('close',code=>{clearTimeout(timer);if(code!==0)return reject(new Error(stderr.trim()||'Resposta DF-e inválida.'));
   try{const result=JSON.parse(stdout) as FiscalDfeResult;
    if(!/^\d{3}$/.test(result.status)||!Array.isArray(result.documents)||result.source!=='controlled_response')
     throw new Error('Estado DF-e desconhecido.');
    resolve(result);
   }catch(error){reject(error);}
  });
  child.stdin.end(xml,'utf8');
 });
}

export class ControlledFiscalProvider implements FiscalProvider{
 readonly info: FiscalProviderInfo={id:'controlled-local',environment:'synthetic',capabilities:capabilities(true)};
 private readonly responseXml:string;
 constructor(responseXml:string){this.responseXml=responseXml;}
 async distributeDfe(request:FiscalDfeRequest):Promise<FiscalDfeResult>{
  buildDfeSoap(request);
  return parseDfeResponse(this.responseXml);
 }
}

export class OfficialHomologationFiscalProvider implements FiscalProvider{
 readonly info:FiscalProviderInfo={id:'sefaz-national-direct',environment:'homologation',capabilities:capabilities(true)};
 private readonly certificate:FiscalClientCertificate;
 private readonly sender:SoapSender;
 constructor(certificate:FiscalClientCertificate,sender:SoapSender=officialDfeSoapSender()){
  this.certificate=certificate;this.sender=sender;
 }
 async distributeDfe(request:FiscalDfeRequest):Promise<FiscalDfeResult>{
  if(process.env.TR_CONTROL_FISCAL_HOMOLOGATION_CALLS!=='AUTHORIZED')
   throw new FiscalUnavailableError('Consulta oficial bloqueada sem autorização de homologação.');
  if(this.certificate.cnpj!==request.cnpj)throw new Error('CNPJ diverge do certificado configurado.');
  const xml=await this.sender(buildDfeSoap(request),this.certificate);
  const parsed=await parseDfeResponse(xml);
  return {...parsed,source:'official_homologation'};
 }
}
