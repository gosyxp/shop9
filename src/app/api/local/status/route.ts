import { NextResponse } from 'next/server';
import { localPool } from '@/lib/local-postgres';

export const dynamic = 'force-dynamic';
export async function GET() {
  if (process.env.TR_CONTROL_MODE !== 'local') return new NextResponse(null, { status: 404 });
  try {
    await localPool().query('select 1');
    return NextResponse.json({ server: 'available', database: 'available', sync: 'not_configured' },
      { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ server: 'available', database: 'unavailable', sync: 'not_configured' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
