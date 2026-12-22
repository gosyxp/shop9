'use server';
import {z} from 'zod';
import {getScope} from '@/lib/scope';
import {revalidatePath} from 'next/cache';
import {parseMoney} from '@/lib/money';

const cell=z.object({color:z.string().trim().min(1).max(30),size:z.string().trim().min(1).max(24),
  sku:z.string().trim().regex(/^[a-z0-9_-][a-z0-9._/-]{0,79}$/i),barcode:z.string().trim().max(80),
  opening:z.number().nonnegative().max(999999)});
const batch=z.object({action:z.literal('variants'),key:z.uuid(),cells:z.array(cell).min(1).max(80)});
export type VariantBatch=z.infer<typeof batch>;
const rule=z.object({action:z.literal('pricing'),minimum:z.number().positive().max(999999).nullable(),cents:z.int().positive().nullable(),
  group:z.string().trim().max(64),plu:z.union([z.string().regex(/^\d{5}$/),z.literal('')])});
export type CatalogState={error?:string;success?:string};
export async function saveCatalog(company:string,branch:string,item:string,command:VariantBatch|FormData):Promise<CatalogState>{
  let input:unknown=command;
  if(command instanceof FormData){
    const value=(name:string)=>String(command.get(name)??'').trim();
    const price=value('price'),min=value('minimum');
    const cents=price?parseMoney(price):null;
    if((price&&!cents)||(min&&!cents))return {error:'Informe um preço de atacado válido para ativar a regra.'};
    if(min&&!/^\d{1,6}(?:[,.]\d{1,4})?$/.test(min))return {error:'Use uma quantidade positiva com até quatro casas decimais.'};
    input={action:'pricing',group:value('group'),plu:value('plu'),minimum:min?Number(min.replace(',','.')):null,cents};
  }
  const parsed=z.discriminatedUnion('action',[batch,rule]).safeParse(input);
  if(!parsed.success||!z.uuid().safeParse(item).success)return {error:'Confira os códigos, preços e quantidades antes de salvar.'};
  const {supabase,membership}=await getScope(company,branch);
  if(!['owner','admin','manager'].includes(membership.role))return {error:'O catálogo exige acesso de gestão.'};
  const {error,data}=await supabase.rpc('configure_catalog_item',{p_company_id:company,p_branch_id:branch,p_product_id:item,p_data:parsed.data});
  if(error){
    if(error.message.includes('duplicate')||error.code==='23505')return {error:'Cor, tamanho ou código já cadastrado. Revise as combinações. Nenhuma alteração foi salva.'};
    if(error.message.includes('catalog rules'))return {error:'Confira a unidade, a quantidade e o preço de atacado. O valor precisa ser positivo e até o preço de venda.'};
    return {error:'Não foi possível aplicar o cadastro. Confira o produto, o estoque e as permissões.'};
  }
  const base=`/app/${company}/${branch}`;
  for(const page of ['/products','/products/catalog','/products/'+item,'/pos','/stock'])revalidatePath(base+page);
  return {success:parsed.data.action==='pricing'?'Regras salvas.':`${data} variação(ões) cadastrada(s) com saldo próprio.`};
}
