import {z} from 'zod';
import {lineAmountCents} from './money.ts';

const line=z.object({sku:z.string().trim().min(1).max(80),price:z.int().positive().max(99999999999),
  quantity:z.number().positive().max(999999).refine(n=>Number(n.toFixed(4))===n)}).strict();
export const channelSchema=z.object({
  channel:z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,49}$/),
  reference:z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/),
  due:z.iso.date(),shipping:z.int().min(0).max(99999999),
  delivery:z.string().trim().max(240),items:z.array(line).min(1).max(100),
}).strict().refine(o=>new Set(o.items.map(i=>i.sku)).size===o.items.length&&orderAmount(o.items,o.shipping)!==null);
export type ChannelOrder=z.infer<typeof channelSchema>;
export type CatalogSku={id:string;sku:string;barcode:string|null;name:string;unit:string;size:string|null;color:string|null;
  price:number;active:boolean;stock:number};
export function orderAmount(items:{quantity:number;price:number}[],shipping:number){
  let sum=shipping;
  for(const item of items){
    const cents=lineAmountCents(item.quantity,item.price);
    if(cents===null||cents<1||!Number.isSafeInteger(sum+cents))return null;
    sum+=cents;
  }
  return sum;
}

export function catalogLine(p:CatalogSku,raw:string){
  const value=raw.trim().replace(',','.');
  if(!/^\d{1,6}(?:\.\d{1,4})?$/.test(value))return null;
  const quantity=Number(value);
  if(quantity<=0||quantity>999999||!p.active||quantity>p.stock||(p.unit==='UN'&&!Number.isInteger(quantity)))return null;
  const cents=lineAmountCents(quantity,p.price);
  if(cents===null||cents<1)return null;
  return {sku:p.sku,price:p.price,quantity};
}
export function parseChannelOrder(raw:string){
  if(raw.length>120000)throw Error('O arquivo excede o limite de 120 KB.');
  let value:unknown;
  try{value=JSON.parse(raw.replace(/^\uFEFF/,''))}catch{throw Error('O arquivo precisa estar em JSON. Use o modelo para conferir a estrutura.')}
  const document=channelSchema.safeParse(value);
  if(!document.success)throw Error('Confira os campos, os centavos, as datas e os SKUs. Um pedido aceita até 100 itens diferentes.');
  return document.data;
}
export function catalogCsv(items:CatalogSku[]){
  const cell=(value:unknown)=>'"'+(typeof value==='string'&&/^\s*[+=@-]/.test(value)?"'":'')+String(value??'').replaceAll('"','""')+'"';
  const rows=[['sku','barras','produto','cor','tamanho','unidade','preco_centavos','estoque','ativo'],
    ...items.map(p=>[p.sku,p.barcode,p.name,p.color,p.size,p.unit,p.price,p.stock,p.active?'sim':'nao'])];
  return '\ufeff'+rows.map(row=>row.map(cell).join(';')).join('\r\n');
}
