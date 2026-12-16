import {stat,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const root=path.resolve('docs/screenshots/r203-fiscal-supreme');
const evidence=path.resolve('docs/evidence/r203/visual-audit.json');
const screens=['login','dashboard','pdv','produtos','financeiro','estoque','vendedores',
 'orcamentos','pedidos','importacao-xml','central-fiscal','certificados','caixa-dfe','fila-fiscal'];
const sizes=[[1024,768],[1280,720],[1366,768],[1920,1080]];
const files=[];
for(const screen of screens){
 for(const [width,height] of sizes){
  const name=`${screen}-${width}x${height}.jpg`,file=path.join(root,name);
  const [metadata,info]=await Promise.all([sharp(file).metadata(),stat(file)]);
  if(metadata.width!==width||metadata.height!==height||metadata.format!=='jpeg'||info.size<40000)
   throw new Error(`Captura inválida: ${name}`);
  files.push({name,width,height,bytes:info.size});
 }
}
const report={created_at:new Date().toISOString(),source:'capturas autenticadas do navegador local R20.3',
 expected:56,validated:files.length,files};
await mkdir(path.dirname(evidence),{recursive:true});
await writeFile(evidence,JSON.stringify(report,null,2)+'\n','utf8');
console.log(`Capturas R20.3: ${files.length} JPEGs reais com dimensões corretas.`);
