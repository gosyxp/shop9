type Failure = { message: string; code?: string };
type Result<T = unknown> = { data: T; error: Failure | null; count?: number | null };
const identifier = (value: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error('Identificador inválido.');
  return value;
};
const failure = (cause: unknown): Result<null> => ({ data: null, error: {
  message: cause instanceof Error ? cause.message : 'Falha no servidor local',
  code: (cause as { code?: string })?.code,
} });

type Row = Record<string, unknown>;
type Query = (sql: string, params: unknown[]) => Promise<{ rows: Row[] }>;
type WithIdentity = <T>(work: (query: Query) => Promise<T>) => Promise<T>;

type Filter = { column: string; operator: '=' | '<>' | '<' | '<=' | '>' | '>=' | 'ilike'; value: unknown };
class LocalQuery {
  private fields = '*'; private head = false; private counted = false;
  private filters: Filter[] = []; private includes: { column: string; values: unknown[] }[] = [];
  private disjunction: { column: string; value: string }[] = [];
  private sort: { column: string; ascending: boolean }[] = [];
  private max?: number;
  private offset = 0;
  private table: string;
  private run: WithIdentity;
  private mode: 'select' | 'update' = 'select'; private patch?: Record<string, unknown>;
  constructor(table: string, run: WithIdentity) { this.table = identifier(table); this.run = run; }
  select(fields: string, options?: { count?: string; head?: boolean }) { this.fields = fields; this.head = Boolean(options?.head); this.counted = options?.count === 'exact'; return this; }
  update(value: Record<string, unknown>) { this.mode = 'update'; this.patch = value; return this; }
  eq(column: string, value: unknown) { this.filters.push({ column: identifier(column), operator: '=', value }); return this; }
  neq(column: string, value: unknown) { this.filters.push({ column: identifier(column), operator: '<>', value }); return this; }
  gte(column: string, value: unknown) { this.filters.push({ column: identifier(column), operator: '>=', value }); return this; }
  lt(column: string, value: unknown) { this.filters.push({ column: identifier(column), operator: '<', value }); return this; }
  in(column: string, values: unknown[]) { this.includes.push({ column: identifier(column), values }); return this; }
  or(value: string) { this.disjunction = value.split(',').map(part => { const match = /^([a-z_]+)\.eq\.(.+)$/.exec(part); if (!match) throw new Error('Filtro inválido.'); return { column: identifier(match[1]), value: match[2] }; }); return this; }
  order(column: string, options?: { ascending?: boolean }) { this.sort.push({ column: identifier(column), ascending: options?.ascending !== false }); return this; }
  limit(value: number) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('Limite inválido.');
    this.max = Math.min(value, 1000);
    return this;
  }
  range(from: number, to: number) {
    if (!Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(to) || to < from)
      throw new Error('Intervalo inválido.');
    this.offset = from;
    return this.limit(to - from + 1);
  }
  ilike(column: string, value: string) {
    this.filters.push({ column: identifier(column), operator: 'ilike', value });
    return this;
  }
  single() { return this.execute(true, false); }
  maybeSingle() { return this.execute(true, true); }
  then<TResult1 = Result<unknown>, TResult2 = never>(resolve?: ((value: Result<unknown>) => TResult1 | PromiseLike<TResult1>) | null, reject?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null) { return this.execute(false, false).then(resolve, reject); }
  private async execute(single: boolean, optional: boolean): Promise<Result<unknown>> {
    return this.run<Result<unknown>>(async identityQuery => {
      const params: unknown[] = []; const clauses: string[] = [];
      for (const filter of this.filters) { params.push(filter.value); clauses.push(`${filter.column} ${filter.operator} $${params.length}`); }
      for (const group of this.includes) {
        if (!group.values.length) { clauses.push('false'); continue; }
        const terms = group.values.map(value => { params.push(value); return `$${params.length}`; });
        clauses.push(`${group.column} in (${terms.join(',')})`);
      }
      if (this.disjunction.length) {
        const terms = this.disjunction.map(item => { params.push(item.value); return `${item.column}=$${params.length}`; });
        clauses.push(`(${terms.join(' or ')})`);
      }
      const where = clauses.length ? ` where ${clauses.join(' and ')}` : '';
      if (this.mode === 'update') {
        const changes = Object.entries(this.patch ?? {}).map(([column, value]) => { params.push(value); return `${identifier(column)}=$${params.length}`; });
        if (!changes.length) throw new Error('Nenhuma alteração informada.');
        await identityQuery(`update public.${this.table} set ${changes.join(',')} ${where}`, params);
        return { data: null, error: null };
      }
      const embed = [...this.fields.matchAll(/(?:(\w+):)?(\w+)\(([^)]*)\)/g)];
      const baseFields = this.fields.replace(/(?:\w+:)?\w+\([^)]*\),?/g, '').split(',').map(value => value.trim()).filter(Boolean);
      const columns = baseFields.includes('*') ? '*' : baseFields.map(identifier).join(',') || 'id';
      const countResult = this.counted ? await identityQuery(`select count(*)::int as total from public.${this.table}${where}`, params) : null;
      const count = countResult ? Number(countResult.rows[0].total) : null;
      if (this.head && this.counted) return { data: null, error: null, count };
      const order = this.sort.length
        ? ' order by ' + this.sort.map(item => item.column + (item.ascending ? ' asc' : ' desc')).join(',')
        : '';
      const limit = this.max === undefined ? '' : ` limit ${this.max} offset ${this.offset}`;
      const result = await identityQuery(`select ${columns} from public.${this.table}${where}${order}${limit}`, params);
      const data = result.rows as Record<string, unknown>[];
      for (const relation of embed) {
        const alias = relation[1] || relation[2]; const table = relation[2];
        const fields = relation[3].split(',').map(identifier);
        const fk = table === 'companies' ? 'company_id' : table === 'stock_locations' ? 'location_id' : table === 'products' ? 'product_id' : undefined;
        if (!fk) throw new Error(`Relação local não suportada: ${table}`);
        // Load each relationship in one query, including the IDs needed for joining.
        const ids = [...new Set(data.map(row => row[fk]).filter(Boolean))];
        const related = ids.length
          ? await identityQuery(`select ${[...new Set(['id', ...fields])].join(',')} from public.${identifier(table)} where id in (${ids.map((_, index) => '$' + (index + 1)).join(',')})`, ids)
          : { rows: [] };
        const byId = new Map(related.rows.map(item => [item.id, Object.fromEntries(fields.map(key => [key, item[key]]))]));
        for (const row of data) row[alias] = byId.get(row[fk]) ?? null;
      }
      if (single) return data.length ? { data: data[0], error: null } : optional ? { data: null, error: null } : { data: null, error: { message: 'Nenhum registro', code: 'PGRST116' } };
      return { data, error: null, count };
    }).catch(failure);
  }
}

// PostgreSQL set-returning RPCs must preserve every row. test:local-schema checks
// this registry against the migrated database and the calls in src/.
export const tableFunctions = new Set([
  'search_products', 'search_customers', 'stock_dashboard', 'stock_replenishment',
  'stock_stagnant_products', 'stock_report_rows', 'stock_transfer_options', 'dashboard_period', 'import_products',
  'unreconciled_bank_transactions', 'salesperson_options', 'salesperson_performance',
  'quote_customer_summary', 'commercial_customer_summary', 'operator_account_options', 'company_logo_data',
]);

export function databaseApi(run: WithIdentity) {
  return {
    from: (table: string) => new LocalQuery(table, run),
    rpc: (name: string, args: Record<string, unknown> = {}) => {
      const promise: Promise<Result<unknown>> = run(async identityQuery => {
        const signature = Object.keys(args).map((column, index) => `${identifier(column)} => $${index + 1}`).join(',');
        const table = tableFunctions.has(name);
        const call = `public.${identifier(name)}(${signature})`;
        const result = await identityQuery(table ? 'select * from ' + call : 'select ' + call + ' as value', Object.values(args));
        return { data: table ? result.rows : result.rows[0]?.value ?? null, error: null };
      }).catch(failure);
      return Object.assign(promise, {
        single: async () => {
          const result = await promise;
          return result.error || !Array.isArray(result.data) ? result : { ...result, data: result.data[0] ?? null };
        },
      });
    },
  };
}
