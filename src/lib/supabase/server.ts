import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';

async function createRealClient() {
  const cookieStore = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Configure as variáveis públicas do Supabase.');

  return createServerClient(url, key, {
    cookies: {
      getAll() { return cookieStore.getAll(); },
      setAll(toSet) {
        try { toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); }
        catch { /* Server Components não podem atualizar cookies; proxy.ts renova a sessão. */ }
      },
    },
  });
}

export async function createClient(): Promise<Awaited<ReturnType<typeof createRealClient>>> {
  if (process.env.TR_CONTROL_MODE === 'local') {
    const { createLocalClient } = await import('@/lib/local-client');
    return createLocalClient() as unknown as Awaited<ReturnType<typeof createRealClient>>;
  }
  if ((process.env.NODE_ENV === 'development' && process.env.TR_CONTROL_DEMO === '1') ||
      (process.env.TR_CONTROL_DEMO_PORTABLE === '1' && process.env.HOSTNAME === '127.0.0.1')) {
    const { headers } = await import('next/headers');
    const host = (await headers()).get('host')?.split(':')[0];
    if (!['127.0.0.1','localhost'].includes(host ?? '')) throw new Error('Demonstração disponível somente no computador local.');
    const { createDemoClient } = await import('@/lib/demo-db');
    return createDemoClient() as unknown as Awaited<ReturnType<typeof createRealClient>>;
  }
  return createRealClient();
}
