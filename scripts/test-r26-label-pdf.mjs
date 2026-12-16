import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { ean13Bars, generateProductLabelsPdf } from '../src/lib/product-label-pdf.ts';

const valid='4006381333931';
assert.equal(ean13Bars(valid)?.length,95);
assert.equal(ean13Bars('4006381333932'),null);
assert.equal(ean13Bars('036000291452')?.length,95);
assert.equal(ean13Bars('ABC123'),null);
const product={id:'synthetic',name:'Produto Sintético de Demonstração',sku:'R26-1',barcode:valid,sale_price_cents:1299,quantity:22};
const a4=await PDFDocument.load(await generateProductLabelsPdf('Empresa Sintética', [product], 'a4'));
assert.equal(a4.getPageCount(),2,'22 etiquetas A4 devem ocupar duas folhas');
const thermal=await PDFDocument.load(await generateProductLabelsPdf('Empresa Sintética', [{...product,quantity:2}], 'thermal40'));
assert.equal(thermal.getPageCount(),2,'modelo térmico usa uma etiqueta por página');
await assert.rejects(generateProductLabelsPdf('Empresa', [{...product,quantity:241}], 'a4'),/inválida/);
console.log('PDF de etiquetas: EAN-13, checksum, A4 em lote, térmica individual e limites conferidos.');
