import 'server-only';
import { localIdentityQuery } from '@/lib/local-postgres';
import { localSignIn, localSignOut, localUser } from '@/lib/local-auth';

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
async function identityQuery(sql: string, params: unknown[] = []) {
  const user = await localUser();
  if (!user) throw new Error('Sessão local expirada. Entre novamente.');
  const result = await localIdentityQuery(user.id, sql, params.map(value => value && typeof value === 'object' && !(value instanceof Date) ? JSON.stringify(value) : value));
  const rows = result.rows.map((row:Record<string,unknown>) => Object.fromEntries(Object.entries(row).map(([key,value]) => {
    if (!(value instanceof Date)) return [key,value];
    const field=result.fields.find((field:{name:string;dataTypeID:number})=>field.name===key);
    return [key,field?.dataTypeID===1082?value.toISOString().slice(0,10):value.toISOString()];
  })));
  return {...result,rows};
}
type Filter = { column: string; operator: '=' | '<>' | '<' | '<=' | '>' | '>='; value: unknown };
class LocalQuery {
  private fields = '*'; private head = false; private counted = false;
  private filters: Filter[] = []; private includes: { column: string; values: unknown[] }[] = [];
  private disjunction: { column: string; value: string }[] = [];
  private sort?: { column: string; ascending: boolean }; private max?: number;
  private mode: 'select' | 'update' = 'select'; private patch?: Record<string, unknown>;
  constructor(private table: string) { identifier(table); }
  select(fields: string, options?: { count?: string; head?: boolean }) { this.fields = fields; this.head = Boolean(options?.head); this.counted = options?.count === 'exact'; return this; }
  update(value: Record<string, unknown>) { this.mode = 'update'; this.patch = value; return this; }
  eq(column: string, value: unknown) { this.filters.push({ column: identifier(column), operator: '=', value }); return this; }
  neq(column: string, value: unknown) { this.filters.push({ column: identifier(column), operator: '<>', value }); return this; }
  gte(column: string, value: unknown) { this.filters.push({ column: identifier(column), operator: '>=', value }); return this; }
  lt(column: string, value: unknown) { this.filters.push({ column: identifier(column), operator: '<', value }); return this; }
  in(column: string, values: unknown[]) { this.includes.push({ column: identifier(column), values }); return this; }
  or(value: string) { this.disjunction = value.split(',').map(part => { const match = /^([a-z_]+)\.eq\.(.+)$/.exec(part); if (!match) throw new Error('Filtro inválido.'); return { column: identifier(match[1]), value: match[2] }; }); return this; }
  order(column: string, options?: { ascending?: boolean }) { this.sort = { column: identifier(column), ascending: options?.ascending !== false }; return this; }
  limit(value: number) { this.max = Math.max(0, Math.min(value, 1000)); return this; }
  single() { return this.execute(true, false); }
  maybeSingle() { return this.execute(true, true); }
  then<TResult1 = Result<unknown>, TResult2 = never>(resolve?: ((value: Result<unknown>) => TResult1 | PromiseLike<TResult1>) | null, reject?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null) { return this.execute(false, false).then(resolve, reject); }
  private async execute(single: boolean, optional: boolean): Promise<Result<unknown>> {
    try {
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
      const order = this.sort ? ` order by ${this.sort.column} ${this.sort.ascending ? 'asc' : 'desc'}` : '';
      const limit = this.max !== undefined ? ` limit ${this.max}` : '';
      const result = await identityQuery(`select ${columns} from public.${this.table}${where}${order}${limit}`, params);
      const data = result.rows as Record<string, unknown>[];
      for (const row of data) for (const relation of embed) {
        const alias = relation[1] || relation[2]; const table = relation[2];
        const fields = relation[3].split(',').map(identifier);
        const fk = table === 'companies' ? 'company_id' : table === 'stock_locations' ? 'location_id' : table === 'products' ? 'product_id' : undefined;
        if (!fk) throw new Error(`Relação local não suportada: ${table}`);
        if (!row[fk]) { row[alias] = null; continue; }
        const related = await identityQuery(`select ${fields.join(',')} from public.${identifier(table)} where id=$1 limit 1`, [row[fk]]);
        row[alias] = related.rows[0] ?? null;
      }
      if (single) return data.length ? { data: data[0], error: null } : optional ? { data: null, error: null } : { data: null, error: { message: 'Nenhum registro', code: 'PGRST116' } };
      return { data, error: null, count };
    } catch (cause) { console.error('Consulta local:', this.table, cause instanceof Error ? cause.message : 'Falha'); return failure(cause); }
  }
}
const tableFunctions = new Set(['search_products', 'search_customers', 'stock_dashboard', 'stock_replenishment', 'dashboard_period', 'import_products', 'unreconciled_bank_transactions', 'salesperson_options', 'salesperson_performance', 'quote_customer_summary', 'company_logo_data']);
export function createLocalClient() {
  return {
    auth: {
      getUser: async () => ({ data: { user: await localUser() }, error: null }),
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => ({ error: await localSignIn(email, password) ? null : { message: 'Credenciais inválidas.' } }),
      signOut: async () => { await localSignOut(); return { error: null }; },
    },
    from: (table: string) => new LocalQuery(table),
    rpc: (name: string, args: Record<string, unknown>) => {
      const promise: Promise<Result<unknown>> = (async () => {
        const columns = Object.keys(args); const values = Object.values(args);
        const signature = columns.map((column, index) => `${identifier(column)} => $${index + 1}`).join(',');
        const table = tableFunctions.has(name);
        const sql = table ? `select * from public.${identifier(name)}(${signature})` : `select public.${identifier(name)}(${signature}) as value`;
        const result = await identityQuery(sql, values);
        return { data: table ? result.rows : result.rows[0]?.value ?? null, error: null };
      })().catch(failure);
      return Object.assign(promise, { single: async () => { const result = await promise; return result.error ? result : { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data }; } });
    },
  };
}
