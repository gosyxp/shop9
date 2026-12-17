import 'server-only';
import { localStation } from '@/lib/local-station';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

export async function stationBranchId(): Promise<string | null> {
  if (process.env.TR_CONTROL_MODE !== 'local') return null;
  const station = localStation(await headers(), process.env);
  if (!station) notFound();
  return station.branch;
}
