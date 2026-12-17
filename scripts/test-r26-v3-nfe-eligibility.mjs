import assert from 'node:assert/strict';
import { nfeReceiptBlockReason } from '../src/lib/nfe-receipt-eligibility.ts';

const details={freight_cents:0,insurance_cents:0,discount_cents:0,other_cents:0,ipi_cents:0,
  st_cents:0,fcp_st_cents:0,import_tax_cents:0,returned_ipi_cents:0,installments:[]};
const invoice={invoice_total_cents:100,product_total_cents:100,invoice_details:details};
const lines=[{quantity:1,unit_cost_cents:100,total_cents:100}];
assert.equal(nfeReceiptBlockReason(invoice,lines),null);
const fractional={...invoice,invoice_total_cents:101,product_total_cents:101};
assert.equal(nfeReceiptBlockReason(fractional,[{quantity:'1.0050',unit_cost_cents:100,total_cents:101}]),null);
assert.match(nfeReceiptBlockReason({...invoice,invoice_details:{...details,freight_cents:10,discount_cents:10}},lines),/rateio/);
assert.match(nfeReceiptBlockReason({...invoice,invoice_details:{...details,installments:[{number:'1',due_on:'2027-01-15',amount_cents:100}]}},lines),/duplicatas/);
assert.match(nfeReceiptBlockReason({...invoice,invoice_total_cents:110},lines),/difere/);
assert.match(nfeReceiptBlockReason(invoice,[{quantity:3,unit_cost_cents:33,total_cents:100}]),/arredondado/);
console.log('Elegibilidade XML V3: nota simples permitida; ajustes, duplicatas, totais e arredondamento bloqueados.');
