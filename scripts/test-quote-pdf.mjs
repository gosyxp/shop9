import assert from 'node:assert/strict';
import { mkdir,writeFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { generateQuotePdf } from '../src/lib/quote-pdf.ts';

const logo=await sharp({create:{width:260,height:80,channels:4,background:'#0d66b9'}}).png().toBuffer();
const fixture={
  number:'DEMO-22',issuedAt:'2026-12-13T10:00:00-03:00',validUntil:'2026-12-28',status:'draft',
  company:{tradeName:'EMPRESA DEMONSTRAÇÃO',legalName:'Empresa Demonstração Ltda',taxId:'00.000.000/0001-00',
    address:'Rua Exemplo, 123 · Centro · São Paulo / SP · CEP 00000-000',phone:'(11) 3000-0000',
    whatsapp:'(11) 90000-0000',email:'contato@exemplo.test'},
  customer:{name:'Cliente Fictício da Demonstração',taxId:'000.000.000-00',phone:'(11) 90000-0001'},
  seller:'001 · Vendedor Demo',
  paymentTerms:'50% na aprovação e 50% na entrega.',deliveryTerms:'Retirada na loja em até 5 dias úteis.',
  notes:'Valores e disponibilidade sujeitos à confirmação. Esta é uma proposta de demonstração.',
  thankYou:'Agradecemos pela preferência.',logoPng:new Uint8Array(logo),
  discountCents:0,surchargeCents:0,shippingCents:0,
};
const line=(index)=>({name:`Produto fictício de demonstração ${String(index).padStart(3,'0')} com descrição comercial clara`,
  quantity:2,unit:'UN',unitPriceCents:1250,discountCents:0,totalCents:2500});
const dir='output/pdf';await mkdir(dir,{recursive:true});
for(const [name,count,kind] of [['orcamento-r22-demo',8,'quote'],['orcamento-r22-paginado',90,'quote'],['pedido-r23-demo',8,'order'],['comprovante-r23-demo',4,'sale']]){
  const bytes=await generateQuotePdf({...fixture,kind,lines:Array.from({length:count},(_,index)=>line(index+1)),
    subtotalCents:count*2500,totalCents:count*2500,validUntil:kind==='sale'?'':'2026-12-28',
    paymentTerms:kind==='sale'?'Dinheiro: R$ 100,00':fixture.paymentTerms,
    deliveryTerms:kind==='sale'?'':fixture.deliveryTerms});
  const document=await PDFDocument.load(bytes);
  assert.ok(document.getPages().length>=(count===90?3:1));
  assert.ok(document.getPages().every(page=>Math.round(page.getWidth())===595&&Math.round(page.getHeight())===842));
  assert.ok(document.getTitle()?.startsWith(kind==='order'?'Pedido':kind==='sale'?'Comprovante de venda':'Orçamento'));
  await writeFile(`${dir}/${name}.pdf`,bytes);
  console.log(`${name}: ${document.getPages().length} página(s), ${bytes.length} bytes`);
}
const photo=await sharp({create:{width:80,height:54,channels:3,background:'#36a8f4'}}).png().toBuffer();
const withPhotos=await generateQuotePdf({...fixture,kind:'quote',number:'DEMO-FOTOS',
  lines:Array.from({length:4},(_,index)=>({...line(index+1),photoPng:new Uint8Array(photo)})),
  subtotalCents:10000,totalCents:10000});
const photoDocument=await PDFDocument.load(withPhotos);
assert.ok(photoDocument.getPageCount()>=1);
assert.ok(withPhotos.length>0);
await writeFile(`${dir}/orcamento-r24-com-fotos-demo.pdf`,withPhotos);
console.log(`orcamento-r24-com-fotos-demo: ${photoDocument.getPageCount()} página(s), ${withPhotos.length} bytes`);
