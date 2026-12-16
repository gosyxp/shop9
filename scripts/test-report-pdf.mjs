import { writeFile, mkdir } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { generateReportPdf } from '../src/lib/report-pdf.ts';

const dir='output/pdf';
await mkdir(dir,{recursive:true});
const common={companyName:'Padaria Pão da Casa',companyDetails:['Matriz · CNPJ sintético'],
  metrics:[{label:'Produtos ativos',value:'120'},{label:'Sem estoque',value:'8'},{label:'Críticos',value:'12'}],
  note:'Dados sintéticos para verificação do relatório gerencial não fiscal.',
  columns:[{label:'Produto',width:215},{label:'SKU',width:70},{label:'Saldo',width:80,align:'right'},
    {label:'Mínimo',width:75,align:'right'},{label:'Estado',width:75.28}]};
for(const [file,count] of [['relatorio-estoque-r23-demo.pdf',4],['relatorio-estoque-r23-paginado.pdf',120]]){
  const bytes=await generateReportPdf({...common,title:'Relatório de estoque',subtitle:'Posição sintética · 14/12/2026',
    rows:Array.from({length:count},(_,index)=>[`Produto de demonstração ${index+1}`,
      `SKU${String(index+1).padStart(4,'0')}`,'12,500 UN','5,000','Regular'])});
  const pdf=await PDFDocument.load(bytes);
  const pages=pdf.getPages();
  if(!pages.length||pages.some(page=>Math.abs(page.getSize().width-595.28)>1||Math.abs(page.getSize().height-841.89)>1))
    throw new Error('Relatório fora do formato A4.');
  if(count===120&&pages.length<2)throw new Error('Paginação ausente.');
  await writeFile(`${dir}/${file}`,bytes);
  process.stdout.write(`${file}: ${pages.length} página(s) A4\n`);
}
const salesBytes=await generateReportPdf({title:'Relatório de vendas',subtitle:'Período sintético: 01/12/2026 a 14/12/2026',
  companyName:common.companyName,companyDetails:common.companyDetails,
  columns:[{label:'Data',width:205},{label:'Vendas',width:110,align:'right'},
    {label:'Receita líquida',width:200.28,align:'right'}],
  rows:[['12/12/2026','3','R$ 84,90'],['13/12/2026','5','R$ 151,00']],
  metrics:[{label:'Vendas',value:'8'},{label:'Receita líquida',value:'R$ 235,90'},
    {label:'Ticket médio',value:'R$ 29,49'}],
  note:'Valores sintéticos após devoluções. Relatório gerencial não fiscal.'});
const salesPdf=await PDFDocument.load(salesBytes);
if(salesPdf.getPageCount()!==1)throw new Error('Relatório de vendas não gerou A4 simples.');
await writeFile(`${dir}/relatorio-vendas-r23-demo.pdf`,salesBytes);
process.stdout.write('relatorio-vendas-r23-demo.pdf: 1 página A4\n');
