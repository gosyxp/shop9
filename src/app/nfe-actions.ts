'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { demoEnabled } from '@/lib/demo-enabled';
import { getScope } from '@/lib/scope';
import { parseMoney } from '@/lib/money';
import { parseNfeXml } from '@/lib/nfe-parser';
import { nfeReceiptBlockReason } from '@/lib/nfe-receipt-eligibility';

export type NfeState={error?:string;id?:string;success?:boolean};
export type NfeBatchState={error?:string;results?:{name:string;id?:string;error?:string}[]};
const scope=z.object({company_id:z.uuid(),branch_id:z.uuid()});
const manager=(role:string)=>['owner','admin','manager'].includes(role);
function identityError(message:string){
  if(message.includes('branch tax ID missing'))return 'Informe o CNPJ ou CPF da filial no cadastro fiscal antes de importar a nota.';
  if(message.includes('recipient differs from branch'))return 'O destinatário do XML não corresponde à filial selecionada. Confira a filial e o cadastro fiscal.';
  if(message.includes('recipient missing or invalid'))return 'O XML precisa de um CNPJ ou CPF válido para o destinatário.';
  if(message.includes('supplier tax ID invalid'))return 'O CNPJ do fornecedor no XML é inválido.';
  if(message.includes('supplier ambiguous or inactive'))return 'O CNPJ do fornecedor está duplicado ou inativo. Confira o cadastro de fornecedores.';
  if(message.includes('XML identity mismatch'))return 'A chave, o emitente ou o destinatário diverge do XML original.';
  if(message.includes('already imported'))return 'Esta chave já foi recebida ou está vinculada a outro XML ou filial.';
}

async function readFileForStage(file:File){
  const result=await parseNfeXml(new Uint8Array(await file.arrayBuffer()));
  if(demoEnabled()&&result.environment!=='2')throw new Error('Na demonstração, use somente XML fictício de homologação (tpAmb 2). Use o exemplo desta tela.');
  return result;
}

export async function stageNfeImport(_previous:NfeState,form:FormData):Promise<NfeState>{
  const parsed=scope.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Empresa ou filial inválida.'};
  const file=form.get('file');
  if(!(file instanceof File)||file.size<100||file.size>1048576||!file.name.toLowerCase().endsWith('.xml'))
    return {error:'Selecione um XML NF-e de até 1 MB.'};
  const v=parsed.data,{supabase,membership}=await getScope(parsed.data.company_id,parsed.data.branch_id);
  if(!manager(membership.role))return {error:'Importação XML exige perfil de gestão.'};
  try{
    const {xml,sha256,document}=await readFileForStage(file);
    const {data,error}=await supabase.rpc('stage_nfe_import_v3',{p_company_id:v.company_id,p_branch_id:v.branch_id,
      p_document:document,p_xml:xml,p_sha256:sha256});
    if(error)return {error:identityError(error.message)??'XML não foi preparado. Confira itens, valores e possível duplicidade.'};
    revalidatePath(`/app/${v.company_id}/${v.branch_id}/nfe-imports`);
    return {id:String(data)};
  }catch(error){return {error:error instanceof Error?error.message:'Não foi possível ler o XML.'};}
}

export async function stageNfeBatch(_previous:NfeBatchState,form:FormData):Promise<NfeBatchState>{
  const parsed=scope.safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Empresa ou filial inválida.'};
  const files=form.getAll('files');
  if(!files.length||files.length>10||files.some(file=>!(file instanceof File)) ||
    files.reduce((size,file)=>size+(file instanceof File?file.size:0),0)>10*1048576)
    return {error:'Selecione de 1 a 10 arquivos XML, com até 10 MB no total.'};
  const v=parsed.data,{supabase,membership}=await getScope(v.company_id,v.branch_id);
  if(!manager(membership.role))return {error:'Importação XML exige perfil de gestão.'};
  const results:NfeBatchState['results']=[];
  for(const entry of files){
    const file=entry as File;
    if(file.size<100||file.size>1048576||!file.name.toLowerCase().endsWith('.xml')){
      results.push({name:file.name,error:'Arquivo fora do formato ou limite de 1 MB.'});continue;
    }
    try{
      const {xml,sha256,document}=await readFileForStage(file);
      const {data,error}=await supabase.rpc('stage_nfe_import_v3',{p_company_id:v.company_id,p_branch_id:v.branch_id,
        p_document:document,p_xml:xml,p_sha256:sha256});
      if(error||!data)results.push({name:file.name,error:identityError(error?.message??'')??'XML não preparado. Confira itens e valores.'});
      else results.push({name:file.name,id:String(data)});
    }catch(error){results.push({name:file.name,error:error instanceof Error?error.message:'XML inválido.'});}
  }
  if(results.some(result=>result.id))revalidatePath(`/app/${v.company_id}/${v.branch_id}/nfe-imports`);
  return {results};
}

export async function confirmNfeImport(_previous:NfeState,form:FormData):Promise<NfeState>{
  const parsed=scope.extend({import_id:z.uuid(),authorize_payable:z.literal('yes')}).safeParse(Object.fromEntries(form));
  if(!parsed.success)return {error:'Confirme a importação e a criação da conta a pagar.'};
  const v=parsed.data,{supabase,membership}=await getScope(parsed.data.company_id,parsed.data.branch_id);
  if(!manager(membership.role))return {error:'Confirmação exige perfil de gestão.'};
  const [invoiceResult,linesResult]=await Promise.all([
    supabase.from('nfe_imports').select('access_key,recipient_tax_id,supplier_tax_id,invoice_total_cents,invoice_details,original_xml,xml_sha256').eq('company_id',v.company_id)
      .eq('branch_id',v.branch_id).eq('id',v.import_id).maybeSingle(),
    supabase.from('nfe_import_lines').select('id,number,supplier_code,unit,quantity,unit_cost_cents,total_cents').eq('company_id',v.company_id)
      .eq('branch_id',v.branch_id).eq('import_id',v.import_id).order('number'),
  ]);
  const invoice=invoiceResult.data,lines=linesResult.data;
  if(invoiceResult.error||linesResult.error||!invoice||!lines?.length)return {error:'Itens ou XML da NF-e indisponíveis.'};
  if(invoice.invoice_details===null||!invoice.recipient_tax_id)return {error:'Reenvie o XML original para conferir o destinatário com o leitor atual.'};
  try{
    const parsed=await parseNfeXml(new TextEncoder().encode(invoice.original_xml));
    if(parsed.sha256!==invoice.xml_sha256||parsed.document.access_key!==invoice.access_key||
      parsed.document.supplier_tax_id!==invoice.supplier_tax_id||parsed.document.recipient_tax_id!==invoice.recipient_tax_id||
      parsed.document.invoice_total_cents!==Number(invoice.invoice_total_cents))return {error:'XML armazenado diverge da nota preparada.'};
    const original=new Map(parsed.document.items.map(item=>[item.number,item]));
    if(original.size!==lines.length||lines.some(row=>{
      const item=original.get(Number(row.number));
      return !item||item.supplier_code!==row.supplier_code||item.unit!==row.unit||item.total_cents!==Number(row.total_cents)||
        item.unit_cost_cents!==Number(row.unit_cost_cents)||Number(item.quantity)!==Number(row.quantity);
    }))return {error:'Os itens conferidos divergem do XML. Nenhum item foi recebido.'};
    const reason=nfeReceiptBlockReason(parsed.document,lines);
    if(reason)return {error:reason};
  }catch{return {error:'XML original não pôde ser relido. Nenhum item foi recebido.'};}
  const mappings=[];
  for(const line of lines){
    const choice=String(form.get(`product:${line.id}`)??'');
    const lot=String(form.get(`lot:${line.id}`)??'').trim();
    const expires=String(form.get(`expires:${line.id}`)??'').trim();
    if((lot||expires)&&(!lot||lot.length>64||!z.iso.date().safeParse(expires).success||expires<'1900-01-01'||expires>'2200-12-31'))
      return {error:'Confira lote e validade do item '+line.number+'. Preencha os dois campos ou deixe ambos vazios.'};
    const batch=lot?{lot,expires}:{};
    if(choice==='new'){
      const price=parseMoney(String(form.get(`price:${line.id}`)??''));
      if(price===null||price<=0)return {error:'Informe preço de venda válido para cada produto novo.'};
      mappings.push({...batch,line_id:line.id,product_id:null,sale_price_cents:price});
    }else if(z.uuid().safeParse(choice).success){
      const factor=String(form.get(`factor:${line.id}`)??'').trim().replace(',','.');
      if(factor&&(!/^\d{1,7}(?:\.\d{1,4})?$/.test(factor)||Number(factor)<=0||Number(factor)>1000000))
        return {error:'Informe uma conversão positiva com até quatro casas decimais.'};
      mappings.push({...batch,line_id:line.id,product_id:choice,...(factor?{factor,confirm_unit:String(form.get(`confirm_unit:${line.id}`)??'')}:{})});}
    else return {error:'Escolha um produto cadastrado ou crie um novo para cada item.'};
  }
  const {error}=await supabase.rpc('receive_nfe_allocated',{p_import_id:v.import_id,p_mappings:mappings,p_authorize_payable:true});
  if(error)return {error:identityError(error.message)??(error.message.includes('sale price below cost')?'O preço de venda de produto novo deve cobrir o custo.':
    error.message.includes('lot date conflict')?'Já existe um lote com esse código e outra validade. Confira os dados. Nenhum item foi recebido.':
    error.message.includes('inconsistent repeated supplier code')?'Há linhas com o mesmo código do fornecedor. Confira se descrevem o mesmo produto e use o mesmo vínculo ou preço de venda em todas.':
    error.message.includes('do not balance')?'As parcelas ou os ajustes não fecham com o total da NF-e.':
    error.message.includes('invalid NF-e conversion')?'Confira o fator de conversão. O saldo final aceita até quatro casas decimais.':
    error.message.includes('unit conversion required')?'A unidade do XML difere da unidade do produto. Configure a conversão antes do recebimento.':
    error.message.includes('totals require allocation')?'O total da nota ou de um item exige rateio antes de gerar a conta a pagar. Nenhum item foi recebido.':
    'Importação não concluída. Nenhum item foi recebido. Revise os vínculos e valores.')};
  const base=`/app/${v.company_id}/${v.branch_id}`;
  revalidatePath(base+'/stock/desk');revalidatePath(base+'/finance/desk');revalidatePath(base+'/overview');
  revalidatePath(`${base}/nfe-imports`);revalidatePath(`${base}/stock`);revalidatePath(`${base}/finance`);revalidatePath(`${base}/products`);
  return {id:v.import_id,success:true};
}

export async function stageInboxDocument(_prev:NfeState,form:FormData):Promise<NfeState>{
  const parsed=scope.extend({doc:z.uuid()}).safeParse(Object.fromEntries(form));
  if(!demoEnabled()||!parsed.success)return {error:'Documento de ensaio indisponível.'};
  const {company_id:companyId,branch_id:branchId,doc}=parsed.data;
  const {supabase,membership}=await getScope(companyId,branchId);
  if(!manager(membership.role))return {error:'Acesso restrito à gestão.'};
  const {data,error}=await supabase.from('fiscal_dfe_inbox').select('xml_content,sha256').eq('company_id',companyId).eq('branch_id',branchId)
    .eq('id',doc).eq('availability','xml_available').eq('source','controlled_fixture').eq('environment','synthetic').maybeSingle();
  if(error||!data)return {error:'XML de ensaio indisponível.'};
  const bytes=new TextEncoder().encode(data.xml_content);
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  if(sha!==data.sha256)return {error:'O conteúdo do documento foi alterado. Confira a origem do arquivo.'};
  form.set('file',new File([bytes],'exercicio.xml',{type:'application/xml'}));
  return stageNfeImport({},form);
}
