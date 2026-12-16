'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getScope } from '@/lib/scope';
import { fiscalTestCertificate, type TestCertificateMetadata, type TestSignatureResult } from '@/lib/fiscal-test-certificate';

export type CertificateState={error?:string;success?:string};
const schema=z.object({company_id:z.uuid(),branch_id:z.uuid()});
const formScope=(form:FormData)=>schema.safeParse(Object.fromEntries(form));
const allowed=(role:string)=>['owner','admin','manager'].includes(role);
const pathFor=(company:string,branch:string)=>`/app/${company}/${branch}/fiscal/certificates`;

async function registerCertificate(company_id:string,branch_id:string,storage_id:string,supabase:Awaited<ReturnType<typeof getScope>>['supabase'],metadata:TestCertificateMetadata):Promise<CertificateState>{
 const {data:previous,error:readError}=await supabase.from('fiscal_test_certificates').select('storage_id').eq('company_id',company_id).eq('branch_id',branch_id).eq('active',true).maybeSingle();
 if(readError){
  await fiscalTestCertificate('RemoveTest',{company_id,branch_id,storage_id}).catch(()=>{});
  return {error:'Não foi possível conferir o certificado atual da filial.'};
 }
 const {error}=await supabase.rpc('register_fiscal_test_certificate',{
  p_company_id:company_id,p_branch_id:branch_id,p_storage_id:storage_id,
  p_thumbprint:metadata.thumbprint,p_subject:metadata.subject,p_issuer:metadata.issuer,
  p_not_before:metadata.not_before,p_not_after:metadata.not_after,
 });
 if(error){
  await fiscalTestCertificate('RemoveTest',{company_id,branch_id,storage_id}).catch(()=>{});
  return {error:'Não foi possível vincular o certificado de teste à filial.'};
 }
 if(previous?.storage_id&&previous.storage_id!==storage_id)
  await fiscalTestCertificate('RemoveTest',{company_id,branch_id,storage_id:previous.storage_id}).catch(()=>{});
 revalidatePath(pathFor(company_id,branch_id));
 return {success:'Certificado sintético protegido e associado à filial. Não é aceito pela SEFAZ.'};
}

export async function createFiscalTestCertificate(_previous:CertificateState,form:FormData):Promise<CertificateState>{
 const parsed=formScope(form);if(!parsed.success)return {error:'Empresa ou filial inválida.'};
 const {company_id,branch_id}=parsed.data,{supabase,membership}=await getScope(company_id,branch_id);
 if(!allowed(membership.role))return {error:'Acesso à central de certificados negado.'};
 const storage_id=randomUUID();
 try{
  const metadata=await fiscalTestCertificate<TestCertificateMetadata>('CreateTest',{company_id,branch_id,storage_id});
  return await registerCertificate(company_id,branch_id,storage_id,supabase,metadata);
 }catch{await fiscalTestCertificate('RemoveTest',{company_id,branch_id,storage_id}).catch(()=>{});return {error:'Não foi possível criar o certificado local de teste.'};}
}

export async function importFiscalTestCertificate(_previous:CertificateState,form:FormData):Promise<CertificateState>{
 const parsed=formScope(form);if(!parsed.success)return {error:'Empresa ou filial inválida.'};
 const file=form.get('file'),password=form.get('password');
 if(!(file instanceof File)||file.size<100||file.size>1048576||!/^.+\.(pfx|p12)$/i.test(file.name)||typeof password!=='string'||password.length>256)
  return {error:'Selecione um PFX/P12 de teste de até 1 MB e informe a senha.'};
 const {company_id,branch_id}=parsed.data,{supabase,membership}=await getScope(company_id,branch_id);
 if(!allowed(membership.role))return {error:'Acesso à central de certificados negado.'};
 const storage_id=randomUUID();
 try{
  const pfx=Buffer.from(await file.arrayBuffer()).toString('base64');
  const metadata=await fiscalTestCertificate<TestCertificateMetadata>('ImportTest',{company_id,branch_id,storage_id,pfx,password});
  return await registerCertificate(company_id,branch_id,storage_id,supabase,metadata);
 }catch{await fiscalTestCertificate('RemoveTest',{company_id,branch_id,storage_id}).catch(()=>{});return {error:'PFX de teste recusado. Verifique a senha, validade, chave privada e marcação TR CONTROL TEST ONLY. Certificados reais não são aceitos neste laboratório.'};}
}

export async function signFiscalTestDocument(_previous:CertificateState,form:FormData):Promise<CertificateState>{
 const parsed=schema.extend({certificate_id:z.uuid()}).safeParse(Object.fromEntries(form));
 if(!parsed.success)return {error:'Certificado ou filial inválido.'};
 const {company_id,branch_id,certificate_id}=parsed.data,{supabase,membership}=await getScope(company_id,branch_id);
 if(!allowed(membership.role))return {error:'Acesso à central de certificados negado.'};
 const {data:certificate,error}=await supabase.from('fiscal_test_certificates').select('storage_id,thumbprint,active').eq('id',certificate_id).eq('company_id',company_id).eq('branch_id',branch_id).maybeSingle();
 if(error||!certificate?.active)return {error:'Certificado ativo indisponível.'};
 let success=false;
 try{
  const result=await fiscalTestCertificate<TestSignatureResult>('SignTest',{company_id,branch_id,storage_id:certificate.storage_id});
  success=result.test_only&&result.thumbprint===certificate.thumbprint&&result.signature_valid&&result.tampering_rejected;
 }catch{success=false;}
 const {error:recordError}=await supabase.rpc('record_fiscal_test_signature',{p_certificate_id:certificate_id,p_result:success?'ok':'failed'});
 if(recordError)return {error:'Resultado da assinatura não pôde ser registrado; operação não foi considerada concluída.'};
 revalidatePath(pathFor(company_id,branch_id));
 return success?{success:'Assinatura de XML sintético válida; alteração posterior rejeitada. Nenhuma NF-e/NFC-e foi assinada.'}:{error:'O ensaio de assinatura falhou. Confira o certificado no servidor local.'};
}

export async function deactivateFiscalTestCertificate(_previous:CertificateState,form:FormData):Promise<CertificateState>{
 const parsed=schema.extend({certificate_id:z.uuid()}).safeParse(Object.fromEntries(form));
 if(!parsed.success)return {error:'Certificado ou filial inválido.'};
 const {company_id,branch_id,certificate_id}=parsed.data,{supabase,membership}=await getScope(company_id,branch_id);
 if(!allowed(membership.role))return {error:'Acesso à central de certificados negado.'};
 const {data:certificate,error:readError}=await supabase.from('fiscal_test_certificates').select('storage_id,active').eq('id',certificate_id).eq('company_id',company_id).eq('branch_id',branch_id).maybeSingle();
 if(readError||!certificate)return {error:'Certificado indisponível.'};
 const {error}=await supabase.rpc('deactivate_fiscal_test_certificate',{p_certificate_id:certificate_id});
 if(error)return {error:'Não foi possível desativar o certificado.'};
 if(certificate.active)await fiscalTestCertificate('RemoveTest',{company_id,branch_id,storage_id:certificate.storage_id}).catch(()=>{});
 revalidatePath(pathFor(company_id,branch_id));
 return {success:'Certificado de teste desativado. O arquivo protegido local foi removido quando disponível.'};
}
