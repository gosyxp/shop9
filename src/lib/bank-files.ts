import {z} from 'zod';

export type StatementLine={date:string;amount:number;reference:string;description:string};
export type Transaction={id:string;account_id:string;day:string;delta_cents:number;description:string};
export type Slip={id:string;entry_id:string;reference:string;amount_cents:number;due_at:string;status:string};
const clean=(s:string)=>s.trim().replace(/^"(.*)"$/,'$1').trim();
function parseAmount(raw:string){
  const n=clean(raw).replace(/^R\$\s*/,'');
  const text=n.includes(',')&&/^[+-]?\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(n)?n.replaceAll('.',''):n;
  if(!/^[+-]?\d{1,12}(?:[.,]\d{1,2})?$/.test(text))throw Error('Valor inválido no extrato.');
  const [whole,frac='']=text.replace(/^[+-]/,'').split(/[.,]/);
  const cents=Number(whole+frac.padEnd(2,'0'))*(text[0]==='-'?-1:1);
  if(!Number.isSafeInteger(cents)||!cents)throw Error('O extrato contém valor nulo ou fora do limite.');
  return cents;
}
function parseDate(s:string) {
  const text=clean(s);
  const date=/^\d{8}(?:\d{6}(?:\.\d+)?(?:\[[^\]]{1,32}\])?)?$/.test(text)?text.slice(0,4)+'-'+text.slice(4,6)+'-'+text.slice(6,8):
    text.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/,'$3-$2-$1');
  if(!z.iso.date().safeParse(date).success)throw Error('Data de lançamento inválida.');
  return date;
}

export function parseStatement(text:string) {
  if(text.length>1048576||/<!DOCTYPE|<!ENTITY|\0/i.test(text))throw Error('Extrato inválido ou maior que 1 MB.');
  const lines:StatementLine[]=[], seen=new Set<string>();
  function add(day:string,amount:string,raw:string,memo:string) {
    const key=clean(raw),id=key.length<4?'ID-'+key:key;
    if(!key||id.length>115||/[\u0000-\u001f]/.test(id)||seen.has(id))throw Error('Cada movimento precisa de uma referência única no arquivo.');
    seen.add(id);
    lines.push({date:parseDate(day),amount:parseAmount(amount),reference:id,description:clean(memo).slice(0,160)});
    if(lines.length>250)throw Error('Importe até 250 movimentos por arquivo.');
  }
  if(/<OFX\s*>/i.test(text)) {
    if((text.match(/<(?:BANK|CC)ACCTFROM\s*>/gi)??[]).length>1||(text.match(/<OFX\s*>/gi)??[]).length>1)throw Error('Separe o arquivo por conta bancária.');
    const blocks=text.split(/<STMTTRN\s*>/i).slice(1);
    for(const block of blocks){
      const entry=block.split(/<\/STMTTRN\s*>/i)[0];
      const tag=(name:string)=>new RegExp('<'+name+'>\\s*([^<\\n\\r]+)','i').exec(entry)?.[1]?.trim()??'';
      add(tag('DTPOSTED'),tag('TRNAMT'),tag('FITID'),tag('MEMO')||tag('NAME'));
    }
  }else{
    const records=text.replace(/^\uFEFF/,'').split(/\r?\n/).filter(r=>r.trim());
    if(!/^data;valor;refer[eê]ncia;descri[cç][aã]o$/i.test(records.shift()?.trim()??''))throw Error('Use OFX ou CSV com data;valor;referência;descrição.');
    records.forEach((r,i)=>{
      const parts=r.split(';');
      if(parts.length<4)throw Error(`Confira a linha ${i+2} do extrato.`);
      add(parts[0],parts[1],parts[2],parts.slice(3).join(';'));
    });
  }
  if(!lines.length)throw Error('O arquivo não contém movimentações.');
  return lines;
}
export function matchCandidates(lines:StatementLine[],bank:Transaction[]) {
  const candidates=lines.map(line=>bank.filter(tx=>Number(tx.delta_cents)===line.amount&&Math.abs(Date.parse(tx.day)-Date.parse(line.date))<=5*86400000));
  const usage=new Map<string,number>();
  for(const matches of candidates)for(const tx of matches)usage.set(tx.id,(usage.get(tx.id)??0)+1);
  return candidates.map((matches,i)=>({matches,selected:matches.length===1&&matches[0].day===lines[i].date&&usage.get(matches[0].id)===1?matches[0].id:''}));
}

// A non-bank training layout. It has no real account, numeric barcode or payable line.
export function demoBatch(slips:Slip[],kind:'ENVIO'|'RETORNO') {
  if(!slips.length||slips.length>250)throw Error('Selecione de 1 a 250 boletos.');
  const rows=['TRCONTROL TESTE '+kind+' SEM VALOR BANCARIO',
    ...slips.map(s=>[s.reference,s.due_at,String(s.amount_cents),kind==='ENVIO'?'EMITIDO':'LIQUIDADO'].join('|')),
    'TOTAL|'+slips.length+'|'+slips.reduce((n,s)=>n+Number(s.amount_cents),0)];
  return rows.map(s=>s.padEnd(400,' ')).join('\r\n')+'\r\n';
}
export function readDemoBatch(raw:string,open:Slip[]) {
  const rows=raw.split(/\r?\n/);if(rows.at(-1)==='')rows.pop();
  if(rows.length<3||rows.length>252||rows.some(r=>r.length!==400)||rows.shift()?.trim()!=='TRCONTROL TESTE RETORNO SEM VALOR BANCARIO')
    throw Error('Selecione o retorno de demonstração gerado nesta tela.');
  const trailer=rows.pop()?.trim(), seen=new Set();
  const slips=rows.map(r=>{
    const [ref,due,amount,status,...extra]=r.trim().split('|');
    const found=open.find(s=>s.reference===ref&&s.status==='issued');
    if(extra.length||!found||seen.has(ref)||found.due_at!==due||String(found.amount_cents)!==amount||status!=='LIQUIDADO')
      throw Error('O retorno tem referência repetida, divergente ou já liquidada.');
    seen.add(ref);return found;
  });
  if(trailer!=='TOTAL|'+slips.length+'|'+slips.reduce((t,s)=>t+Number(s.amount_cents),0))throw Error('O total do retorno diverge dos itens.');
  return slips;
}
