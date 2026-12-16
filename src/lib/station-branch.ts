import 'server-only';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

export async function stationBranchId(): Promise<string | null> {
  if (process.env.TR_CONTROL_MODE !== 'local' || process.env.TR_CONTROL_LOCAL_HTTPS !== '1') return null;
  const requestHeaders = await headers();
  if (requestHeaders.get('x-forwarded-proto') !== 'https') return null;
  const value = requestHeaders.get('x-tr-control-branch-id');
  if (!value || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) notFound();
  return value;
}
