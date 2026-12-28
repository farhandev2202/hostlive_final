import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { destroyAuthSession, SESSION_COOKIE } from '@/lib/auth';

export async function POST() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    try {
      await destroyAuthSession(token);
    } catch {
      /* clearing the cookie still signs the browser out */
    }
  }
  const res = NextResponse.json({ ok: true, data: { loggedOut: true } }, { headers: { 'Cache-Control': 'no-store' } });
  res.cookies.set(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0 });
  return res;
}
