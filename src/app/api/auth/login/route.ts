import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAuthSession, SESSION_COOKIE, SESSION_TTL_MS, verifyLogin } from '@/lib/auth';
import { fail, readJson } from '@/lib/http';
import { dbExecute, getPool, AppError } from '@/lib/db';
import { clientIpFromHeaders, LOGIN_IP_LIMIT, LOGIN_USER_LIMIT, loginRateLimiter } from '@/lib/login-rate-limit';

const schema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(200),
});

export async function POST(req: Request) {
  try {
    const { username, password } = await readJson(req, schema);
    const key = username.trim().toLowerCase();
    const now = Date.now();
    const userKey = `u:${key}`;
    // Without a trusted proxy every request shares one placeholder IP, so only the username bucket applies.
    const ipKey = process.env.TRUST_PROXY === '1' ? `ip:${clientIpFromHeaders(req.headers, true)}` : null;
    if (loginRateLimiter.isBlocked(userKey, LOGIN_USER_LIMIT, now) || (ipKey !== null && loginRateLimiter.isBlocked(ipKey, LOGIN_IP_LIMIT, now))) {
      throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Terlalu banyak percobaan masuk. Coba lagi beberapa menit lagi.');
    }
    const user = await verifyLogin(username, password);
    if (!user) {
      loginRateLimiter.recordFailure(userKey, now);
      if (ipKey !== null) loginRateLimiter.recordFailure(ipKey, now);
      await dbExecute(getPool(), 'INSERT INTO audit_logs (actor_id, actor_name, action, entity, entity_id, detail_json, created_at) VALUES (NULL, ?, ?, ?, NULL, NULL, ?)', [
        username.slice(0, 60),
        'auth.login_failed',
        'user',
        now,
      ]);
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Username atau kata sandi salah.');
    }
    loginRateLimiter.reset(userKey);
    const token = await createAuthSession(user.id);
    await dbExecute(getPool(), 'INSERT INTO audit_logs (actor_id, actor_name, action, entity, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)', [
      user.id,
      user.name,
      'auth.login',
      'user',
      user.id,
      now,
    ]);
    const res = NextResponse.json({ ok: true, data: { user } }, { headers: { 'Cache-Control': 'no-store' } });
    const https = req.headers.get('x-forwarded-proto') === 'https' || new URL(req.url).protocol === 'https:';
    res.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: https,
      path: '/',
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });
    return res;
  } catch (err) {
    return fail(err);
  }
}
