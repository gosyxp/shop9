/** A key identifies a document. It never proves authorization or supplies its items. */
export function nfeDigit(base:string) {
  if (!/^\d{43}$/.test(base)) throw new Error('Base de chave inválida.');
  const remainder = [...base].reverse().reduce((sum,n,i)=>sum+Number(n)*(2+i%8),0)%11;
  return String(remainder<2 ? 0 : 11-remainder);
}
export function readNfeKey(value:string) {
  let candidate=value.trim();
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const params=new URL(candidate).searchParams;
      candidate=(params.get('p')||params.get('chNFe')||params.get('chave')||'').split('|')[0];
    } catch { throw new Error('QR Code inválido.'); }
  }
  const key=candidate.replace(/^NFe/i,'').replace(/[\s.-]/g,'');
  if(!/^\d{44}$/.test(key)) throw new Error('Informe os 44 dígitos da chave de acesso.');
  if(nfeDigit(key.slice(0,43))!==key[43]) throw new Error('Dígito verificador da chave inválido.');
  const model=key.slice(20,22);
  if(!['55','65'].includes(model)||Number(key.slice(4,6))<1||Number(key.slice(4,6))>12) throw new Error('Modelo ou mês de emissão inválido.');
  return {key,model,issuer:key.slice(6,20),series:Number(key.slice(22,25)),number:Number(key.slice(25,34)),month:key.slice(4,6)+'/20'+key.slice(2,4)};
}
export function syntheticCnpj(index:number) {
  const digits=[...('00000000'+String(index).padStart(4,'0'))].map(Number);
  for(let i=12;i<14;i++) {
    const rem=digits.reduce((t,d,j)=>t+d*(2+(i-1-j)%8),0)%11;
    digits.push(rem<2?0:11-rem);
  }
  return digits.join('');
}

// Fixtures contain only these hard-coded codes and descriptions. Never insert
// a product name entered by a visitor into an XML string.
export function invoiceExample(segment:string){
  const products=segment==='grocery'?
    [['0-1','Açúcar cristal','10.0000','2.20',2200,''],['0-2','Sal refinado','12','3.10',3720,'']] as const:
    segment==='electrical'?
    [['2-1','Lâmpada LED 12 W','10.0000','6.20',6200,''],['2-3','Tomada 2P+T 10 A','12','4.10',4920,'']] as const:
    segment==='furniture'?
    [['3-1','Sofá de 2 lugares','1.0000','1099.00',109900,''],['3-2','Cadeira de escritório','2','310.00',62000,'']] as const:
    [['PAD-004','Café','10.0000','2.50',2500,'09012100'],['PAD-005','Leite integral','12','3.3333333333',4000,'']] as const;
  const subtotal=products[0][4]+products[1][4];
  return {products,subtotal,total:subtotal+750-249};
}
export function sampleInvoice(recipient:string,n:number,today=new Date(),segment='bakery') {
  const invoice=String(n).padStart(9,'0');
  if (!/^(?:\d{11}|\d{14})$/.test(recipient)||!/^\d{9}$/.test(invoice)||!Number.isSafeInteger(n)||n<=0)
    throw new Error('Cadastro da filial ou número inválido para o exemplo.');
  const dest=recipient.length===11?'CPF':'CNPJ', supplier=syntheticCnpj(9042);
  const iso=(offset:number)=>new Date(today.getTime()+offset*86400000).toISOString().slice(0,10);
  const id='35'+iso(0).slice(2,7).replace('-','')+supplier+'55001'+invoice+'1'+invoice.slice(-8);
  const {products,subtotal,total}=invoiceExample(segment);
  const decimal=(cents:number)=>(cents/100).toFixed(2);
  const lines=products.map(([sku,name,qty,unit,amt,ncm],i)=>
    `<det nItem="${i+1}"><prod><cProd>${sku}</cProd>${i===0?'<cEAN>SEM GTIN</cEAN>':''}<xProd>${name}</xProd>`+
    (ncm?`<NCM>${ncm}</NCM>`:'')+
    `<uCom>UN</uCom><qCom>${qty}</qCom><vUnCom>${unit}</vUnCom><vProd>${decimal(amt)}</vProd></prod></det>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${id}${nfeDigit(id)}" versao="4.00">
<ide><mod>55</mod><serie>1</serie><nNF>${n}</nNF><dhEmi>${iso(0)}T10:00:00-03:00</dhEmi><tpAmb>2</tpAmb></ide>
<emit><CNPJ>${supplier}</CNPJ><xNome>Distribuidora Escola · Demonstração</xNome></emit>
<dest><${dest}>${recipient}</${dest}><xNome>FILIAL DE TESTE SEM VALOR FISCAL</xNome></dest>
${lines}
<total><ICMSTot><vProd>${decimal(subtotal)}</vProd><vFrete>7.50</vFrete><vDesc>2.49</vDesc><vNF>${decimal(total)}</vNF></ICMSTot></total>
<cobr><dup><nDup>001</nDup><dVenc>${iso(15)}</dVenc><vDup>${decimal(Math.ceil(total/2))}</vDup></dup>
<dup><nDup>002</nDup><dVenc>${iso(30)}</dVenc><vDup>${decimal(Math.floor(total/2))}</vDup></dup></cobr>
<infAdic><infCpl>TR CONTROL DEMONSTRACAO SEM VALOR FISCAL</infCpl></infAdic>
</infNFe></NFe>`;
}
