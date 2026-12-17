import 'server-only';
import { localIdentityQuery } from '@/lib/local-postgres';
import { localSignIn, localSignOut, localUser } from '@/lib/local-auth';

import { databaseApi } from '@/lib/database-api';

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
export function createLocalClient() {
  return {
    auth: {
      getUser: async () => ({ data: { user: await localUser() }, error: null }),
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => ({ error: await localSignIn(email, password) ? null : { message: 'Credenciais inválidas.' } }),
      signOut: async () => { await localSignOut(); return { error: null }; },
    },
    ...databaseApi(work => work(identityQuery)),
  };
}
