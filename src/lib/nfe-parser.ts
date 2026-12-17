import 'server-only';
import { spawn } from 'node:child_process';
import { powerShell } from './powershell.mjs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';

const item=z.object({number:z.number().int().positive(),supplier_code:z.string().min(1).max(60),
  name:z.string().min(2).max(160),unit:z.string().min(1).max(12),barcode:z.string().max(14),
  ncm:z.string().max(8),quantity:z.string(),unit_cost_raw:z.string().regex(/^\d{1,10}(?:\.\d{1,10})?$/),
  unit_cost_cents:z.number().int().positive(),total_cents:z.number().int().positive(),
  icms_cents:z.number().int().nonnegative(),ipi_cents:z.number().int().nonnegative(),
  pis_cents:z.number().int().nonnegative(),cofins_cents:z.number().int().nonnegative()});
const cents=z.number().int().nonnegative();
const invoiceDetails=z.object({
  freight_cents:cents,insurance_cents:cents,discount_cents:cents,other_cents:cents,
  ipi_cents:cents,st_cents:cents,fcp_st_cents:cents,import_tax_cents:cents,returned_ipi_cents:cents,
  installments:z.array(z.object({number:z.string().min(1).max(20),due_on:z.iso.date(),amount_cents:z.number().int().positive()})).max(120),
});
const document=z.object({access_key:z.string().regex(/^\d{44}$/),supplier_name:z.string().min(2).max(160),
  supplier_tax_id:z.string().regex(/^\d{14}$/),recipient_tax_id:z.string().regex(/^(?:\d{11}|\d{14})?$/),
  invoice_number:z.string(),issued_at:z.string(),
  invoice_total_cents:z.number().int().positive(),product_total_cents:z.number().int().positive(),
  invoice_details:invoiceDetails,items:z.array(item).min(1).max(150),note:z.string()});

export async function parseNfeXml(bytes:Buffer){
  if(bytes.length<100||bytes.length>1048576)throw new Error('O XML deve ter entre 100 bytes e 1 MB.');
  const xml=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const script=path.join(process.cwd(),'scripts','Parse-NFe-Xml.ps1');
  const output=await new Promise<string>((resolve,reject)=>{
    const child=spawn(powerShell,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',script],
      {windowsHide:true,stdio:['pipe','pipe','pipe']});
    let stdout='',stderr='';
    const timer=setTimeout(()=>{child.kill();reject(new Error('Leitura XML excedeu o tempo permitido.'));},10000);
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
    child.stdout.on('data',(data:string)=>{stdout+=data;if(stdout.length>2097152)child.kill();});
    child.stderr.on('data',(data:string)=>{stderr+=data;if(stderr.length>8192)child.kill();});
    child.on('error',(error:NodeJS.ErrnoException)=>{
    clearTimeout(timer);
    reject(error.code === 'ENOENT' ? new Error('PowerShell indisponível para processar o XML.') : error);
  });
    child.on('close',code=>{clearTimeout(timer);if(code===0)resolve(stdout);
      else reject(new Error(stderr.trim()||'XML inválido ou fora do formato NF-e.'));});
    child.stdin.end(xml,'utf8');
  });
  const parsed=document.safeParse(JSON.parse(output));
  if(!parsed.success)throw new Error('Campos obrigatórios da NF-e inválidos.');
  return {xml,sha256:createHash('sha256').update(xml,'utf8').digest('hex'),document:parsed.data};
}
