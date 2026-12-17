import assert from 'node:assert/strict';
import { mkdir,writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { generateThermalReceipt } from '../src/lib/thermal-receipt.ts';

const logoPng=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><rect x="5" y="5" width="190" height="50" rx="20" stroke="black" stroke-width="5" fill="none"/><path d="M40 40 Q100 -10 160 40" fill="none" stroke="black" stroke-width="8"/></svg>')).png().toBuffer();
for(const paper of [58,80]){
  for(const count of [2,100]){
    const data={
      number:'A31F002C',kind:'sale',status:'completed',issuedAt:'2026-12-17T17:30:00Z',
      company:{tradeName:'Padaria Exemplo',legalName:'Padaria Exemplo Ltda',taxId:'00.000.000/0001-00',
        address:'Av. das Flores, 101 · São Paulo / SP',phone:'(11) 3000-0000',whatsapp:'',email:'loja@example.test'},
      customer:{name:'Consumidor não identificado'},seller:'001 · Maria',logoPng,
      lines:Array.from({length:count},(_,i)=>({
        name:i===0?'Pão de queijo':i===1?'Pão artesanal com fermentação natural e azeite':`Item${i} ${'W'.repeat(150)}`,
        quantity:1.005,unit:'KG',unitPriceCents:100,discountCents:i===0?1:0,totalCents:i===0?100:101,
      })),
      subtotalCents:101*count-1,discountCents:10,surchargeCents:5,totalCents:101*count-6,
      paymentTerms:'Dinheiro: '+new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format((101*count-6)/100),
      notes:'',thankYou:'Obrigado pela preferência!',
    };
    const bytes=await generateThermalReceipt(data,paper);
    const doc=await PDFDocument.load(bytes);
    const pages=doc.getPages();
    assert.ok(count===2?pages.length===1:pages.length>1);
    const streams=pages.map(page=>{
      assert.ok(Math.abs(page.getWidth()*25.4/72-paper)<1e-6);
      assert.ok(page.getHeight()*25.4/72<=260.001);
      return inflateSync(doc.context.lookup(page.node.Contents().get(0)).getContents()).toString('latin1');
    });
    const text=streams.map(stream=>Array.from(stream.matchAll(/<([A-Fa-f0-9]+)> Tj/g),
      match=>Buffer.from(match[1],'hex').toString('latin1')).join('\n'));
    for(const [i,page] of text.entries()){
      assert.ok(page.includes('DOCUMENTO NÃO FISCAL'));
      assert.ok(page.includes(`Página ${i+1} de ${pages.length}`));
    }
    const entire=text.join('\n');
    assert.ok(entire.includes('Padaria Exemplo'));
    assert.ok(entire.includes('1,005 KG x R$ 1,00'));
    assert.ok(entire.includes('TOTAL'));
    assert.ok(entire.includes(count===2?'R$ 1,96':'R$ 100,94'));
    assert.equal((entire.match(/W/g)??[]).length,Math.max(0,count-2)*150);
    for(let i=2;i<count;i++)assert.ok(entire.includes(`${i+1}. Item${i}\n`));
    assert.match(streams[0],/\/Image-[0-9]+ Do/);
    if(process.argv.includes('--preview')){
      await mkdir('tmp/pdfs',{recursive:true});
      await writeFile(`tmp/pdfs/termico-${paper}-${count}.pdf`,bytes);
    }
    console.log(`OK: ${paper} mm, ${count} produtos, ${pages.length} página(s).`);
  }
}
