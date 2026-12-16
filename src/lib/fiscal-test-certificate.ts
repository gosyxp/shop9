import 'server-only';
import { spawn } from 'node:child_process';
import path from 'node:path';

export type TestCertificateScope={company_id:string;branch_id:string;storage_id:string};
export type TestCertificateMetadata={thumbprint:string;subject:string;issuer:string;not_before:string;not_after:string;storage_id:string;test_only:true};
export type TestSignatureResult={signature_valid:boolean;tampering_rejected:boolean;algorithm:string;test_only:true;thumbprint:string};
type Action='CreateTest'|'ImportTest'|'SignTest'|'RemoveTest';

export async function fiscalTestCertificate<T>(action:Action,payload:TestCertificateScope & {pfx?:string;password?:string}):Promise<T>{
 if(process.platform!=='win32'||process.env.TR_CONTROL_MODE!=='local')throw new Error('Certificados de teste exigem servidor Windows local.');
 const script=path.join(process.cwd(),'scripts','Fiscal-Test-Certificate.ps1');
 return new Promise<T>((resolve,reject)=>{
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',script,'-Action',action],
   {windowsHide:true,stdio:['pipe','pipe','pipe']});
  let stdout='',stderr='',settled=false;
  const fail=(message:string)=>{if(!settled){settled=true;reject(new Error(message));}};
  const timer=setTimeout(()=>{child.kill();fail('Operação de certificado excedeu o tempo permitido.');},20000);
  child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
  child.stdout.on('data',(value:string)=>{stdout+=value;if(stdout.length>16384)child.kill();});
  child.stderr.on('data',(value:string)=>{stderr+=value;if(stderr.length>8192)child.kill();});
  child.on('error',error=>{clearTimeout(timer);fail(error.message);});
  child.on('close',code=>{clearTimeout(timer);if(settled)return;
   if(code!==0)return fail(stderr.trim()||'Operação de certificado de teste recusada.');
   try{const result=JSON.parse(stdout) as T;settled=true;resolve(result);}catch{fail('Resposta do certificado de teste inválida.');}
  });
  child.stdin.end(JSON.stringify(payload),'utf8');
 });
}
