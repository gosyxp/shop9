import Link from 'next/link';

export type ReplenishmentRow = {
  product_id: string;
  product_name: string;
  unit: string;
  on_hand: number;
  minimum_quantity: number;
  maximum_quantity: number | null;
  reorder_point: number | null;
  suggested_quantity: number | null;
};

export function StockReplenishment({ rows, companyId, branchId, canPurchase }: {
  rows: ReplenishmentRow[];
  companyId: string;
  branchId: string;
  canPurchase: boolean;
}) {
  return <section id="reposicao" className="tr-card mt-6 rounded-2xl border border-[#e3e9f1] bg-white p-6">
    <h2 className="font-semibold">Reposição sugerida</h2>
    <p className="mt-2 text-xs text-[#71809a]">Aparece quando o saldo somado às compras em aberto atinge o ponto de reposição ou, se ele não foi definido, o mínimo. A sugestão completa o saldo até o máximo cadastrado. Nenhum pedido é criado automaticamente.</p>
    {canPurchase&&<Link className="mt-2 inline-flex py-2 font-semibold text-[#065bb2]" href={`/app/${companyId}/${branchId}/purchases/coverage`}>Calcular com prazo e giro de vendas</Link>}
    {rows.length ? <div className="mt-4 divide-y divide-[#edf1f6]">{rows.map(row => <div key={row.product_id} className="grid gap-2 py-4 text-sm sm:grid-cols-[minmax(0,2fr)_1fr_1fr] sm:items-center">
      <Link href={`/app/${companyId}/${branchId}/products/${row.product_id}`} className="min-w-0 truncate font-semibold text-[#005DB8]">{row.product_name}</Link>
      <span>Disponível {row.on_hand} {row.unit}</span>
      <span className="flex flex-wrap items-center gap-2"><strong>{row.suggested_quantity == null ? 'Definir estoque máximo' : `Sugerido: ${row.suggested_quantity} ${row.unit}`}</strong>{canPurchase&&row.suggested_quantity!=null&&<Link href={`/app/${companyId}/${branchId}/purchases?product=${row.product_id}&quantity=${row.suggested_quantity}&origin=replenishment`} className="rounded-lg border border-[#bdd3f0] px-3 py-2 text-xs font-semibold text-[#005DB8]">Solicitar compra</Link>}</span>
    </div>)}</div> : <p className="mt-5 text-sm text-[#71809a]">Nenhum produto atingiu o ponto de reposição nesta filial.</p>}
  </section>;
}
