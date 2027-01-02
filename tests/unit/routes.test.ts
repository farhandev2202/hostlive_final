import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  verifyLogin: vi.fn(),
  createAuthSession: vi.fn(),
  destroyAuthSession: vi.fn(),
}));
const db = vi.hoisted(() => ({ dbExecute: vi.fn() }));
const live = vi.hoisted(() => ({ startSession: vi.fn() }));
const imports = vi.hoisted(() => ({ listOrders: vi.fn() }));
const cookiesMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth', () => ({
  SESSION_COOKIE: 'hl_session',
  SESSION_TTL_MS: 7 * 24 * 60 * 60 * 1000,
  ...auth,
}));
vi.mock('@/lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db')>();
  return { ...actual, dbExecute: db.dbExecute };
});
vi.mock('@/modules/live/live-service', () => live);
vi.mock('@/modules/imports/import-service', () => imports);
vi.mock('next/headers', () => ({ cookies: cookiesMock }));

import { GET as getOrders } from '@/app/api/orders/route';
import { POST as startLive } from '@/app/api/live/start/route';
import { POST as login } from '@/app/api/auth/login/route';
import { GET as getMe } from '@/app/api/auth/me/route';
import { POST as logout } from '@/app/api/auth/logout/route';

const ADMIN = { id: 'u_risa', username: 'risa', name: 'Risa', initials: 'R', role: 'admin' as const };
const HOST = { id: 'u_frisya', username: 'frisya', name: 'Frisya', initials: 'F', role: 'host' as const };

function postJson(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/orders (admin-only)', () => {
  it('returns 401 without a session and never calls the service', async () => {
    auth.getCurrentUser.mockResolvedValue(null);
    const res = await getOrders(new Request('http://localhost/api/orders'));
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await res.json()).error.code).toBe('UNAUTHENTICATED');
    expect(imports.listOrders).not.toHaveBeenCalled();
  });

  it('returns 403 for a host session and never calls the service', async () => {
    auth.getCurrentUser.mockResolvedValue(HOST);
    const res = await getOrders(new Request('http://localhost/api/orders'));
    expect(res.status).toBe(403);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await res.json()).error.code).toBe('FORBIDDEN');
    expect(imports.listOrders).not.toHaveBeenCalled();
  });

  it('returns 200 with no-store for an admin session', async () => {
    auth.getCurrentUser.mockResolvedValue(ADMIN);
    imports.listOrders.mockResolvedValue({ items: [{ id: 'o1' }], total: 1 });
    const res = await getOrders(new Request('http://localhost/api/orders?q=kaos&page=2&pageSize=10'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, data: { items: [{ id: 'o1' }], total: 1 } });
    expect(imports.listOrders).toHaveBeenCalledWith(expect.objectContaining({ q: 'kaos', page: 2, pageSize: 10 }));
  });
});

describe('POST /api/live/start (host route)', () => {
  it('returns 401 unauthenticated before parsing the body', async () => {
    auth.getCurrentUser.mockResolvedValue(null);
    const res = await startLive(postJson('/api/live/start', { studioId: 'st_furniture', type: 'per_session' }));
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await res.json()).error.code).toBe('UNAUTHENTICATED');
    expect(live.startSession).not.toHaveBeenCalled();
  });

  it('returns 400 for invalid JSON once authenticated', async () => {
    auth.getCurrentUser.mockResolvedValue(HOST);
    const res = await startLive(postJson('/api/live/start', '{not-json'));
    expect(res.status).toBe(400);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await res.json()).error.code).toBe('BAD_JSON');
    expect(live.startSession).not.toHaveBeenCalled();
  });

  it('returns 400 for a Zod-invalid body once authenticated', async () => {
    auth.getCurrentUser.mockResolvedValue(HOST);
    const res = await startLive(postJson('/api/live/start', { studioId: '', type: 'hourly' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('VALIDATION');
    expect(live.startSession).not.toHaveBeenCalled();
  });

  it('returns 201 for a valid host request', async () => {
    auth.getCurrentUser.mockResolvedValue(HOST);
    live.startSession.mockResolvedValue({ id: 'sess_1' });
    const res = await startLive(postJson('/api/live/start', { studioId: 'st_furniture', type: 'per_session' }));
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, data: { id: 'sess_1' } });
    expect(live.startSession).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u_frisya', role: 'host' }),
      { studioId: 'st_furniture', type: 'per_session' },
      expect.any(Number),
      undefined,
    );
  });
});

describe('POST /api/auth/login', () => {
  it('returns 400 for invalid JSON without touching auth or the database', async () => {
    const res = await login(postJson('/api/auth/login', '{broken'));
    expect(res.status).toBe(400);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await res.json()).error.code).toBe('BAD_JSON');
    expect(auth.verifyLogin).not.toHaveBeenCalled();
    expect(db.dbExecute).not.toHaveBeenCalled();
  });

  it('returns 400 for a Zod-invalid body without touching auth or the database', async () => {
    const res = await login(postJson('/api/auth/login', { username: 'risa' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('VALIDATION');
    expect(auth.verifyLogin).not.toHaveBeenCalled();
    expect(db.dbExecute).not.toHaveBeenCalled();
  });

  it('returns 401 for invalid credentials without setting a cookie', async () => {
    auth.verifyLogin.mockResolvedValue(null);
    db.dbExecute.mockResolvedValue({});
    const res = await login(postJson('/api/auth/login', { username: `route-bad-${Date.now()}`, password: 'salah' }));
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('INVALID_CREDENTIALS');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('sets an HttpOnly SameSite=Lax session cookie on success with no-store', async () => {
    auth.verifyLogin.mockResolvedValue(ADMIN);
    auth.createAuthSession.mockResolvedValue('tok123');
    db.dbExecute.mockResolvedValue({});
    const res = await login(
      postJson('/api/auth/login', { username: 'risa', password: 'benar' }, { 'x-forwarded-proto': 'https' }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('hl_session=tok123');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=604800');
    expect(cookie).toContain('Secure');
    expect((await res.json()).data).toEqual({ user: ADMIN });
  });
});

describe('GET /api/auth/me', () => {
  it('returns the current user with no-store', async () => {
    auth.getCurrentUser.mockResolvedValue(HOST);
    const res = await getMe();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, data: { user: HOST } });
  });

  it('returns user null with no-store when signed out', async () => {
    auth.getCurrentUser.mockResolvedValue(null);
    const res = await getMe();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, data: { user: null } });
  });
});

describe('POST /api/auth/logout', () => {
  it('destroys the session token and clears the cookie with no-store', async () => {
    cookiesMock.mockResolvedValue({ get: (name: string) => (name === 'hl_session' ? { value: 'tok123' } : undefined) });
    auth.destroyAuthSession.mockResolvedValue(undefined);
    const res = await logout();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(auth.destroyAuthSession).toHaveBeenCalledWith('tok123');
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('hl_session=');
    expect(cookie).toContain('Max-Age=0');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Path=/');
    expect(await res.json()).toEqual({ ok: true, data: { loggedOut: true } });
  });

  it('still clears the cookie when destroying the session fails', async () => {
    cookiesMock.mockResolvedValue({ get: () => ({ value: 'tok123' }) });
    auth.destroyAuthSession.mockRejectedValue(new Error('db down'));
    const res = await logout();
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it('skips destroying when there is no cookie', async () => {
    cookiesMock.mockResolvedValue({ get: () => undefined });
    const res = await logout();
    expect(res.status).toBe(200);
    expect(auth.destroyAuthSession).not.toHaveBeenCalled();
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});
