import {mkdir,writeFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import path from 'node:path';

const folder=path.resolve('docs/evidence/r203');
await mkdir(folder,{recursive:true});
const summary=`<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">`+
 `<chNFe>${'1'.repeat(44)}</chNFe><CNPJ>11222333000181</CNPJ>`+
 `<xNome>FORNECEDOR SINTETICO TR CONTROL</xNome><IE>123456789</IE>`+
 `<dhEmi>2026-12-13T09:00:00-03:00</dhEmi><tpNF>1</tpNF><vNF>18.90</vNF>`+
 `<observacao>TESTE LOCAL SEM AUTORIZACAO FISCAL</observacao></resNFe>`;
const compressed=gzipSync(Buffer.from(summary,'utf8')).toString('base64');
const response=`<retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">`+
 `<tpAmb>2</tpAmb><verAplic>TR-CONTROL-CONTROLLED-FIXTURE</verAplic>`+
 `<cStat>138</cStat><xMotivo>RESPOSTA SINTETICA CONTROLADA</xMotivo>`+
 `<dhResp>2026-12-13T09:02:00-03:00</dhResp><ultNSU>000000000000001</ultNSU>`+
 `<maxNSU>000000000000001</maxNSU><loteDistDFeInt>`+
 `<docZip NSU="000000000000001" schema="resNFe_v1.01.xsd">${compressed}</docZip>`+
 `</loteDistDFeInt></retDistDFeInt>`;
const file=path.join(folder,'controlled-dfe-response.xml');
await writeFile(file,response,'utf8');
console.log(`Fixture DF-e sintética criada: ${file}`);
