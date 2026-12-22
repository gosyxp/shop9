import type { getScope } from './scope';

type Client = Awaited<ReturnType<typeof getScope>>['supabase'];
type Filter = { companyId: string; branchId: string; page: number; pending: boolean; request?:string };
export const pageSize = 50;
export function pageNumber(value?: string) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n <= 1_000_000 ? n : 1;
}

export function loadPurchasePage(client: Client, {companyId, branchId, page, pending, request}: Filter) {
  const offset = (page-1)*pageSize;
  const query = client.from('purchase_requests')
    .select('id,product_id,quantity,received_quantity,origin,status,selected_quote_id,created_at,products(name,unit)',{count:'exact'})
    .eq('company_id',companyId).eq('branch_id',branchId);
  if (request) query.eq('id',request);
  if (pending) query.in('status',['requested','approved','ordered','partial']);
  return query.order('created_at',{ascending:false}).order('id').range(offset,offset+pageSize-1);
}

export function loadTransferPage(client: Client, {companyId, branchId, page, pending}: Filter) {
  const offset = (page-1)*pageSize;
  const query = client.from('stock_transfers')
    .select('id,from_branch_id,to_branch_id,from_product_id,to_product_id,quantity,status,created_at',{count:'exact'})
    .eq('company_id',companyId).or(`from_branch_id.eq.${branchId},to_branch_id.eq.${branchId}`);
  if (pending) query.in('status',['requested','approved','picked','shipped','received']);
  return query.order('created_at',{ascending:false}).order('id').range(offset,offset+pageSize-1);
}

// Fetch all the related rows for this page only. A global "latest 100" cutoff
// otherwise loses quotes and payments for the oldest open purchases.
export async function purchaseDetails(client: Client, companyId: string, branchId: string, ids: string[]) {
  const read = async (quotes: boolean) => {
    const rows = [];
    const size = 500;
    for (let offset=0; ids.length; offset+=size) {
      const query = quotes
        ? client.from('purchase_quotes').select('id,request_id,supplier_id,unit_cost_cents').order('quoted_at',{ascending:false})
        : client.from('purchase_receipts').select('id,request_id,quantity,amount_cents,received_at').order('received_at',{ascending:false});
      const {data,error} = await query.eq('company_id',companyId).eq('branch_id',branchId)
        .in('request_id', ids).order('id').range(offset,offset+size-1);
      if (error || !data) throw new Error('Não foi possível consultar o histórico da compra.');
      rows.push(...data);
      if (data.length<size) break;
    }
    return rows;
  };
  return Promise.all([read(true),read(false)]);
}
