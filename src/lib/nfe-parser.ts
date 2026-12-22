import { SaxesParser } from 'saxes';
import { z } from 'zod';
import { readNfeKey } from './nfe-key.ts';
import { isValidTaxId } from './tax-id.ts';

type Element = {name:string;value:string;children:Element[];id?:string;number?:string};
function check(ok:unknown,message:string):asserts ok {if(!ok)throw new Error(message)}
function tree(xml:string) {
  check(!/<!DOCTYPE|<!ENTITY/i.test(xml),'Documentos com DTD ou entidades externas não são aceitos.');
  const root:Element={name:'',value:'',children:[]};
  const stack=[root];
  let count=0;
  const parser=new SaxesParser({xmlns:true});
  parser.on('error',()=>{throw new Error('XML inválido. Confira o arquivo original da NF-e.')});
  parser.on('doctype',()=>{throw new Error('DTD não permitido.')});
  parser.on('opentag',tag=>{
    check(stack.length<48&&++count<50000,'XML complexo demais para a leitura.');
    const el:Element={name:tag.local,value:'',children:[],id:tag.attributes.Id?.value,number:tag.attributes.nItem?.value};
    stack[stack.length-1].children.push(el);stack.push(el);
  });
  const text=(s:string)=>{stack[stack.length-1].value+=s};
  parser.on('text',text);parser.on('cdata',text);
  parser.on('closetag',()=>{stack.pop()});
  parser.write(xml).close();
  return root.children[0];
}
function child(parent:Element|undefined,name:string) {
  const matches=parent?.children.filter(el=>el.name===name)??[];
  check(matches.length<=1,`Campo duplicado no XML · ${name}.`);
  return matches[0];
}
function field(parent:Element|undefined,name:string) {
  const el=child(parent,name);
  check(!el?.children.length,`Formato inválido no campo ${name}.`);
  return el?.value.trim()??'';
}
function amount(parent:Element|undefined,name:string,required=false) {
  const value=field(parent,name);
  if(!value&&!required)return 0;
  check(/^\d{1,10}(?:\.\d{1,2})?$/.test(value),`Valor inválido em ${name}.`);
  const [int,frac='']=value.split('.');
  return Number(int+frac.padEnd(2,'0'));
}
function tax(group:Element|undefined,name:string) {
  return group?.children.reduce((sum,item)=>sum+amount(item,name),0)??0;
}
function fixed(value:string,places:number){
  const [int,frac='']=value.split('.');
  return BigInt(int+frac.padEnd(places,'0'));
}
function line(detail:Element) {
  const prod=child(detail,'prod'),taxes=child(detail,'imposto');
  const number=Number(detail.number), supplier_code=field(prod,'cProd'),name=field(prod,'xProd'),unit=field(prod,'uCom');
  const gtin=field(prod,'cEAN'),barcode=gtin==='SEM GTIN'?'':gtin,ncm=field(prod,'NCM');
  const quantity=field(prod,'qCom'),unit_cost_raw=field(prod,'vUnCom'),total_cents=amount(prod,'vProd',true);
  check(/^\d{1,3}$/.test(detail.number??'')&&number>0&&number<=990&&name.length>=2&&name.length<=160&&supplier_code&&
    supplier_code.length<=60&&unit&&unit.length<=12&&(!barcode||/^\d{8,14}$/.test(barcode))&&(!ncm||/^\d{8}$/.test(ncm))&&
    /^\d{1,8}(?:\.\d{1,4})?$/.test(quantity)&&/^\d{1,10}(?:\.\d{1,10})?$/.test(unit_cost_raw),`Confira os dados do item ${number}.`);
  const q=fixed(quantity,4),cost=fixed(unit_cost_raw,10);
  const unit_cost_cents=Number((cost+BigInt(50000000))/BigInt(100000000));
  const subtotal=Number((q*cost+BigInt(500000000000))/BigInt(1000000000000));
  check(q>0&&unit_cost_cents>0&&total_cents>0&&Math.abs(subtotal-total_cents)<=2,`Quantidade, custo ou total divergente no item ${number}.`);
  return {number,supplier_code,name,unit,barcode,ncm,quantity,unit_cost_raw,unit_cost_cents,total_cents,
    icms_cents:tax(child(taxes,'ICMS'),'vICMS'),ipi_cents:tax(child(taxes,'IPI'),'vIPI'),
    pis_cents:tax(child(taxes,'PIS'),'vPIS'),cofins_cents:tax(child(taxes,'COFINS'),'vCOFINS')};
}

export async function parseNfeXml(bytes:Uint8Array){
  check(bytes.byteLength>=100&&bytes.byteLength<=1048576,'O XML deve ter entre 100 bytes e 1 MB.');
  const xml=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const root=tree(xml);
  const nfe=root?.name==='nfeProc'?child(root,'NFe'):root;
  check(nfe?.name==='NFe','Selecione um XML de NF-e ou nfeProc.');
  const info=child(nfe,'infNFe');
  check(info&&/^NFe\d{44}$/.test(info.id??''),'Bloco infNFe ou chave de acesso inválida.');
  const access_key=String(info.id).slice(3), key=readNfeKey(access_key);
  const ide=child(info,'ide'),emit=child(info,'emit'),dest=child(info,'dest');
  const supplier_name=field(emit,'xNome'),supplier_tax_id=field(emit,'CNPJ');
  const recipient_tax_id=field(dest,'CNPJ')+field(dest,'CPF');
  const invoice_number=field(ide,'nNF'),issued_at=field(ide,'dhEmi')||field(ide,'dEmi');
  check(supplier_name.length>=2&&supplier_name.length<=160&&/^\d{14}$/.test(supplier_tax_id)&&isValidTaxId(supplier_tax_id),'Confira o nome e o CNPJ do fornecedor.');
  check(/^(?:\d{11}|\d{14})$/.test(recipient_tax_id)&&isValidTaxId(recipient_tax_id),'Confira o CNPJ ou CPF do destinatário.');
  check(key.model==='55'&&field(ide,'mod')==='55'&&key.issuer===supplier_tax_id&&/^\d{1,9}$/.test(invoice_number)&&
    Number(invoice_number)===key.number&&Number(field(ide,'serie'))===key.series&&
    z.iso.date().safeParse(issued_at.slice(0,10)).success&&issued_at.slice(2,7).replace('-','')===access_key.slice(2,6),
    'A chave deve corresponder à NF-e modelo 55, ao fornecedor, série, número e mês de emissão.');
  const lines=info.children.filter(el=>el.name==='det');
  check(lines.length>=1&&lines.length<=150,'A NF-e deve conter de 1 a 150 itens.');
  const items=lines.map(line);
  check(new Set(items.map(item=>item.number)).size===items.length,'Numeração repetida de item na NF-e.');
  const total=child(child(info,'total'),'ICMSTot');
  const product_total_cents=amount(total,'vProd',true),invoice_total_cents=amount(total,'vNF',true);
  check(invoice_total_cents>0&&items.reduce((t,a)=>t+a.total_cents,0)===product_total_cents,'O valor da nota ou a soma dos produtos está incorreto.');
  const installments=(child(info,'cobr')?.children??[]).filter(tag=>tag.name==='dup').map(dup=>{
    const number=field(dup,'nDup'),due_on=field(dup,'dVenc'),amount_cents=amount(dup,'vDup',true);
    check(number.length>0&&number.length<=20&&z.iso.date().safeParse(due_on).success&&amount_cents>0,'Confira as duplicatas e os vencimentos.');
    return {number,due_on,amount_cents};
  });
  check(installments.length<=120&&new Set(installments.map(i=>i.number)).size===installments.length,'A nota tem duplicatas repetidas ou excede 120 parcelas.');
  const invoice_details={
    freight_cents:amount(total,'vFrete'),insurance_cents:amount(total,'vSeg'),discount_cents:amount(total,'vDesc'),
    other_cents:amount(total,'vOutro'),ipi_cents:amount(total,'vIPI'),st_cents:amount(total,'vST'),
    fcp_st_cents:amount(total,'vFCPST'),import_tax_cents:amount(total,'vII'),returned_ipi_cents:amount(total,'vIPIDevol'),installments
  };
  const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(xml))),n=>n.toString(16).padStart(2,'0')).join('');
  return {xml,sha256,environment:field(ide,'tpAmb'),document:{access_key,supplier_name,supplier_tax_id,recipient_tax_id,
    invoice_number,issued_at,invoice_total_cents,product_total_cents,invoice_details,items,note:'Leitura estrutural. Sem consulta fiscal.'}};
}
