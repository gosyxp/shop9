type InvoiceDetails={freight_cents:number;insurance_cents:number;discount_cents:number;other_cents:number;
  ipi_cents:number;st_cents:number;fcp_st_cents:number;import_tax_cents:number;returned_ipi_cents:number;
  installments:{number:string;due_on:string;amount_cents:number}[]};
type Invoice={invoice_total_cents:number;product_total_cents:number;invoice_details:InvoiceDetails};
type Line={quantity:number|string;unit_cost_cents:number;total_cents:number};

// Same cumulative rounding as receive_nfe_allocated. Lines must be in nItem order.
export function nfeAllocation(invoice:Invoice,lines:Line[]):number[]{
  let basis=BigInt(0),posted=0;
  const total=BigInt(invoice.invoice_total_cents),product=BigInt(invoice.product_total_cents);
  return lines.map(line=>{
    basis+=BigInt(line.total_cents);
    const cumulative=Number((basis*total+product/BigInt(2))/product);
    const amount=cumulative-posted;
    posted=cumulative;
    return amount;
  });
}
export function nfeReceiptBlockReason(invoice:Invoice,lines:Line[]):string|null{
  const d=invoice.invoice_details;
  const adjustments=d.freight_cents+d.insurance_cents-d.discount_cents+d.other_cents+
    d.ipi_cents+d.st_cents+d.fcp_st_cents+d.import_tax_cents+d.returned_ipi_cents;
  if(invoice.product_total_cents<=0||invoice.invoice_total_cents<=0||invoice.product_total_cents+adjustments!==invoice.invoice_total_cents||
    lines.reduce((sum,l)=>sum+Number(l.total_cents),0)!==invoice.product_total_cents)
    return 'O valor da nota difere da soma dos produtos e ajustes. Revise o XML antes de receber.';
  if(d.installments.length&&d.installments.reduce((sum,i)=>sum+i.amount_cents,0)!==invoice.invoice_total_cents)
    return 'As duplicatas não fecham com o valor da nota. Verifique se há adiantamento ou pagamento parcial.';
  if(nfeAllocation(invoice,lines).some(n=>n<=0))return 'O rateio deixou um item sem custo. Confira os valores da nota.';
  return null;
}
