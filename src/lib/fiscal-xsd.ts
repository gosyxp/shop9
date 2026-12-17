import 'server-only';
import { spawn } from 'node:child_process';
import { powerShell } from './powershell.mjs';
import path from 'node:path';

export type FiscalXsdResult={valid:boolean;kind:'NFe'|'EventDetail';package:string;issues:string[]};
export async function validateFiscalXsd(kind:'NFe'|'EventDetail',xml:string,eventCode?:string,expectedModel?:'55'|'65'):Promise<FiscalXsdResult>{
 if(Buffer.byteLength(xml,'utf8')>1048576)throw new Error('XML excede 1 MB.');
 const script=path.join(process.cwd(),'scripts','Fiscal-Validate-Xml.ps1');
 return await new Promise<FiscalXsdResult>((resolve,reject)=>{
  const child=spawn(powerShell,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',script,'-Action','Validate'],
   {windowsHide:true,stdio:['pipe','pipe','pipe']});
  let stdout='',stderr='';
  const timer=setTimeout(()=>{child.kill();reject(new Error('Validação XSD excedeu o tempo permitido.'));},15000);
  child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
  child.stdout.on('data',(value:string)=>{stdout+=value;if(stdout.length>65536)child.kill();});
  child.stderr.on('data',(value:string)=>{stderr+=value;if(stderr.length>8192)child.kill();});
  child.on('error',(error:NodeJS.ErrnoException)=>{
    clearTimeout(timer);
    reject(error.code === 'ENOENT' ? new Error('PowerShell indisponível para processar o XML.') : error);
  });
  child.on('close',code=>{clearTimeout(timer);if(code!==0)return reject(new Error(stderr.trim()||'Falha no validador XSD.'));
   try{const parsed=JSON.parse(stdout) as FiscalXsdResult;
    if(typeof parsed.valid!=='boolean'||!Array.isArray(parsed.issues)||parsed.package!=='PL_010i_v1.02')throw new Error('Resposta XSD inválida.');
    resolve(parsed);
   }catch(error){reject(error);}});
  child.stdin.end(JSON.stringify({kind,event_code:eventCode,expected_model:expectedModel,xml}),'utf8');
 });
}
