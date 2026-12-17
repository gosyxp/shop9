import { lineAmountCents } from './money.ts';

type InvoiceDetails={freight_cents:number;insurance_cents:number;discount_cents:number;other_cents:number;
  ipi_cents:number;st_cents:number;fcp_st_cents:number;import_tax_cents:number;returned_ipi_cents:number;
  installments:{number:string;due_on:string;amount_cents:number}[]};
type Invoice={invoice_total_cents:number;product_total_cents:number;invoice_details:InvoiceDetails};
type Line={quantity:number|string;unit_cost_cents:number;total_cents:number};

export function nfeReceiptBlockReason(invoice:Invoice,lines:Line[]):string|null{
  const details=invoice.invoice_details;
  if(details.installments.length)return 'Esta nota informa duplicatas. O recebimento aguarda o lançamento exato das parcelas e vencimentos no financeiro.';
  if(Object.entries(details).some(([key,value])=>key!=='installments'&&Number(value)!==0))
    return 'Esta nota contém frete, seguro, desconto, despesas adicionais ou tributos destacados no total. O rateio do custo e da conta a pagar ainda não está configurado.';
  if(Number(invoice.invoice_total_cents)!==Number(invoice.product_total_cents))
    return 'O total da nota difere do total dos produtos. O recebimento aguarda conciliação financeira.';
  if(lines.some(line=>lineAmountCents(line.quantity,line.unit_cost_cents)!==Number(line.total_cents)))
    return 'Há item cujo total não corresponde ao custo unitário arredondado em centavos. O recebimento aguarda cálculo exato.';
  return null;
}
