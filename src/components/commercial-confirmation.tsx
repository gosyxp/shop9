const orderLabels: Record<string,string> = {
  pending: 'Pendente', confirmed: 'Confirmado', picking: 'Em separação', ready: 'Pronto',
  delivered: 'Entregue', cancelled: 'Cancelado', converted: 'Convertido em venda',
};
export function orderStatus(status: string) {
  return orderLabels[status] ?? status;
}

export type CommercialDetail = {
  id: string;
  company_id: string;
  branch_id: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  status: string;
  document_number: number;
  customer: { name: string; phone: string | null; tax_id: string | null } | null;
  seller_id: string | null;
  source_quote_id: string | null;
  sale_id: string | null;
  valid_until: string | null;
  delivery_due: string | null;
  delivery_terms: string;
  payment_terms: string;
  notes: string;
  discount_cents: number;
  surcharge_cents: number;
  shipping_cents: number;
  total_cents: number;
  lines: {
    id: string; product_name: string; quantity: number; unit: string;
    unit_price_cents: number; discount_cents: number; total_cents: number;
  }[];
};

export function ConfirmationFields({ doc }: { doc: CommercialDetail }) {
  return <>
    <input type="hidden" name="company_id" value={doc.company_id}/>
    <input type="hidden" name="branch_id" value={doc.branch_id}/>
    <input type="hidden" name="document_id" value={doc.id}/>
    <input type="hidden" name="expected_updated_at" value={doc.updated_at}/>
  </>;
}

const messages = {
  changed: 'O documento mudou em outra sessão. A operação foi interrompida. Confira o cliente, os itens e o total atualizados antes de continuar.',
  order: 'Este orçamento já gerou um pedido. Abra o pedido e confira os dados antes de vender.',
  prices: 'O preço ou a unidade de um produto mudou. Revise a proposta antes de vender.',
  stock: 'Estoque insuficiente para concluir a venda. Confira as quantidades dos produtos.',
  session: 'O caixa selecionado está indisponível. Abra um caixa autorizado antes de vender.',
  date: 'Confira a aprovação, a validade do orçamento e o prazo de entrega.',
  unavailable: 'Não foi possível concluir a operação. Confira a situação do documento e tente novamente.',
};

export function CommercialNotice({ code }: { code?: string }) {
  if (!code || !Object.hasOwn(messages, code)) return null;
  return <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-950 print:hidden">
    {messages[code as keyof typeof messages]}
  </p>;
}
