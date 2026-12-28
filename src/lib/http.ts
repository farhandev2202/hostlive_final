import { NextResponse } from 'next/server';
import { ZodError, type ZodType } from 'zod';
import { AppError, badRequest } from '@/lib/db';
import { getCurrentUser, type SessionUser } from '@/lib/auth';

const NO_STORE = { 'Cache-Control': 'no-store' };

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ ok: true, data }, { status, headers: NO_STORE });
}

export function fail(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json(
      { ok: false, error: { code: err.code, message: err.message, details: err.details } },
      { status: err.status, headers: NO_STORE },
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      { ok: false, error: { code: 'VALIDATION', message: 'Data yang dikirim tidak valid.', details: err.issues } },
      { status: 400, headers: NO_STORE },
    );
  }
  console.error('[api] unexpected error', err instanceof Error ? err.message : err);
  return NextResponse.json(
    { ok: false, error: { code: 'INTERNAL', message: 'Terjadi kesalahan pada server. Coba lagi.' } },
    { status: 500, headers: NO_STORE },
  );
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sesi berakhir. Silakan masuk kembali.');
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== 'admin') throw new AppError(403, 'FORBIDDEN', 'Halaman ini hanya untuk admin.');
  return user;
}

export async function readJson<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw badRequest('BAD_JSON', 'Body permintaan bukan JSON yang valid.');
  }
  return schema.parse(body);
}

export function getIdempotencyKey(req: Request, bodyKey?: string): string | null {
  const header = req.headers.get('idempotency-key');
  return header?.trim() || bodyKey?.trim() || null;
}
