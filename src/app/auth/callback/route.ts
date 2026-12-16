import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSiteUrl } from '@/lib/site-url';

export async function GET(request: NextRequest) {
  if (process.env.TR_CONTROL_MODE === 'local') return NextResponse.redirect(new URL('/login', request.url));
  const code = request.nextUrl.searchParams.get('code');
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL('/reset-password', getSiteUrl()));
  }
  return NextResponse.redirect(new URL('/forgot-password?error=invalid-link', getSiteUrl()));
}
