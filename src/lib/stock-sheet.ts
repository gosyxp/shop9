import {parseMoney} from './money.ts';
import {parseQuantity} from './desk.ts';
import {worksheetDate} from './sheet-date.ts';

export const columns={
  name:'Nome',sku:'SKU',barcode:'Código de barras',unit:'Unidade',price:'Preço de venda',
  cost:'Custo de aquisição',qty:'Saldo inicial',minimum:'Estoque mínimo',maximum:'Estoque máximo',
  aisle:'Corredor',shelf:'Prateleira',slot:'Posição',lot:'Lote',expires:'Validade',
};
export type CatalogColumn=keyof typeof columns;
export const fields=Object.keys(columns) as CatalogColumn[];
export type Mapping=Record<CatalogColumn,number>;
const normalize=(name:string)=>name.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const aliases:Partial<Record<CatalogColumn,string[]>>={
  name:['produto','nomeproduto'],barcode:['codigobarras','ean','gtin'],unit:['un','unid'],
  price:['precovenda','preco'],cost:['custo','custoaquisicao','custounitario'],
  minimum:['minimo'],maximum:['maximo'],qty:['estoqueinicial'],expires:['datadevalidade'],
};
export function guessMapping(headers:string[]):Mapping{
  const names=headers.map(normalize);
  return Object.fromEntries(fields.map(field=>{
    const labels=[normalize(columns[field]),...(aliases[field]||[])];
    return [field,names.findIndex(n=>labels.includes(n))];
  })) as Mapping;
}

export function parseCsv(text:string){
  const result:string[][]=[];let row:string[]=[];let cell='';let quoted=false;
  const first=text.split(/\r?\n/,1)[0];const delimiter=(first.match(/;/g)?.length??0)>(first.match(/,/g)?.length??0)?';':',';
  const flush=()=>{
    row.push(cell);if(row.some(value=>value.trim()))result.push(row);
    if(result.length>5001)throw Error('Use no máximo 5.000 produtos por planilha.');
    row=[];cell='';
  };
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(char==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
    else if(char===delimiter&&!quoted){row.push(cell);cell='';if(row.length>=64)throw Error('Use até 64 colunas.')}
    else if((char==='\n'||char==='\r')&&!quoted){if(char==='\r'&&text[i+1]==='\n')i++;flush()}
    else cell+=char;
  }
  if(quoted)throw Error('CSV contém aspas não fechadas.');
  flush();
  return result;
}

export function catalogReview(rows:string[][],mapping:Mapping,date1904:boolean){
  const issues:string[]=[],duplicates=new Set<string>();
  const selected=Object.values(mapping).filter(i=>i>=0);
  if(mapping.name<0||mapping.price<0)issues.push('Selecione as colunas de nome e preço de venda.');
  if(new Set(selected).size!==selected.length)issues.push('Use cada coluna da planilha uma única vez.');
  const products=rows.slice(1).map((row,i)=>{
    const read=(key:CatalogColumn)=>row[mapping[key]]?.trim()??'';
    const name=read('name'),sku=read('sku'),barcode=read('barcode'),unit=read('unit')||'UN';
    const price=parseMoney(read('price')),cost=read('cost')?parseMoney(read('cost')):null;
    const qty=parseQuantity(read('qty')||'0',true),minimum=parseQuantity(read('minimum')||'0',true);
    const maximum=read('maximum')?parseQuantity(read('maximum'),true):null;
    const lot=read('lot'),expires=read('expires')?worksheetDate(read('expires'),date1904):null;
    const aisle=read('aisle'),shelf=read('shelf'),slot=read('slot');
    const issue=(msg:string)=>issues.push('Linha '+(i+2)+' · '+msg);
    if(name.length<2||name.length>200)issue('Use de 2 a 200 caracteres no nome.');
    if(sku.length>80||barcode.length>80||unit.length>12)issue('Confira o tamanho do SKU, código de barras e unidade.');
    if(price==null||(read('cost')&&cost==null))issue('Dê o preço e o custo em reais com até duas casas decimais.');
    if(qty==null||minimum==null||read('maximum')&&maximum==null||maximum!=null&&minimum!=null&&maximum<minimum)
      issue('Confira o saldo inicial, o mínimo e o máximo. Até quatro casas decimais.');
    if(qty!=null&&cost!=null&&qty*cost>9999999999999)issue('Valor inicial acima do limite.');
    if([aisle,shelf,slot].some(v=>v.length>40))issue('Cada parte da localização aceita até 40 caracteres.');
    if((read('expires')||lot)&&(!qty||!lot||lot.length>64||!expires||!/^\d{4}-\d{2}-\d{2}$/.test(expires)||
      expires<'1900-01-01'||expires>'2200-12-31'||!Number.isFinite(Date.parse(expires))||
      new Date(expires).toISOString().slice(0,10)!==expires))issue('Lote e validade exigem saldo inicial positivo e uma data válida.');
    for(const key of ['sku','barcode'] as const){
      const value=read(key);if(!value)continue;
      const marker=key+':'+value;
      if(duplicates.has(marker))issue(columns[key]+' repetido no arquivo.');
      duplicates.add(marker);
    }
    return {name,sku,barcode,unit,price,cost,qty,minimum,maximum,aisle,shelf,slot,lot,expires};
  });
  return {products,issues};
}
