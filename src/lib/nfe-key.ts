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
export function sampleInvoice(recipient:string, n:number, today=new Date()) {
  const invoice=String(n).padStart(9,'0');
  if (!/^(?:\d{11}|\d{14})$/.test(recipient)||!/^\d{9}$/.test(invoice)) throw new Error('Cadastro da filial inválido para o exemplo.');
  const dest=recipient.length===11?'CPF':'CNPJ', supplier=syntheticCnpj(9042);
  const iso=(offset:number)=>new Date(today.getTime()+offset*86400000).toISOString().slice(0,10);
  const id='35'+iso(0).slice(2,7).replace('-','')+supplier+'55001'+invoice+'1'+invoice.slice(-8);
  return `<?xml version="1.0" encoding="UTF-8"?>
<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${id}${nfeDigit(id)}" versao="4.00">
<ide><mod>55</mod><serie>1</serie><nNF>${n}</nNF><dhEmi>${iso(0)}T10:00:00-03:00</dhEmi><tpAmb>2</tpAmb></ide>
<emit><CNPJ>${supplier}</CNPJ><xNome>Distribuidora Escola · Demonstração</xNome></emit>
<dest><${dest}>${recipient}</${dest}><xNome>FILIAL DE TESTE SEM VALOR FISCAL</xNome></dest>
<det nItem="1"><prod><cProd>PAD-004</cProd><cEAN>SEM GTIN</cEAN><xProd>Café</xProd><NCM>09012100</NCM><uCom>UN</uCom><qCom>10.0000</qCom><vUnCom>2.50</vUnCom><vProd>25.00</vProd></prod></det>
<det nItem="2"><prod><cProd>PAD-005</cProd><xProd>Leite integral</xProd><NCM>04012010</NCM><uCom>UN</uCom><qCom>12</qCom><vUnCom>3.3333333333</vUnCom><vProd>40.00</vProd></prod></det>
<total><ICMSTot><vProd>65.00</vProd><vFrete>7.50</vFrete><vDesc>2.49</vDesc><vNF>70.01</vNF></ICMSTot></total>
<cobr><dup><nDup>001</nDup><dVenc>${iso(15)}</dVenc><vDup>35.01</vDup></dup>
<dup><nDup>002</nDup><dVenc>${iso(30)}</dVenc><vDup>35.00</vDup></dup></cobr>
<infAdic><infCpl>TR CONTROL DEMONSTRACAO SEM VALOR FISCAL</infCpl></infAdic>
</infNFe></NFe>`;
}
