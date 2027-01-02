import { cache } from 'react';
import { cookies } from 'next/headers';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { dbExecute, dbQuery, getPool } from '@/lib/db';

export const SESSION_COOKIE = 'hl_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type SessionUser = {
  id: string;
  username: string;
  name: string;
  initials: string;
  role: 'host' | 'admin';
};

type UserRow = SessionUser & { password_hash: string };

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createAuthSession(userId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  await dbExecute(getPool(), 'DELETE FROM auth_sessions WHERE expires_at <= ?', [now]);
  await dbExecute(getPool(), 'INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', [
    hashToken(token),
    userId,
    now,
    now + SESSION_TTL_MS,
  ]);
  return token;
}

export async function destroyAuthSession(token: string): Promise<void> {
  await dbExecute(getPool(), 'DELETE FROM auth_sessions WHERE token_hash = ?', [hashToken(token)]);
}

const DUMMY_PASSWORD_HASH = '$2b$10$fiuX0K9JaV/AyCCzlaNGx.V4gCwWxW9mMgQLs6UanH.w.dBu081zW';

export async function verifyLogin(username: string, password: string): Promise<SessionUser | null> {
  const rows = await dbQuery<UserRow>(
    getPool(),
    'SELECT id, username, name, initials, role, password_hash FROM users WHERE username = ? AND active = 1 LIMIT 1',
    [username.trim().toLowerCase()],
  );
  const user = rows[0];
  if (!user) {
    // Burn the same bcrypt work for unknown usernames so response timing does not reveal accounts.
    await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
    return null;
  }
  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) return null;
  return { id: user.id, username: user.username, name: user.name, initials: user.initials, role: user.role };
}

/** Deduplicated per-request lookup of the signed-in user. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const rows = await dbQuery<SessionUser>(
    getPool(),
    `SELECT u.id, u.username, u.name, u.initials, u.role
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1 LIMIT 1`,
    [hashToken(token), Date.now()],
  );
  return rows[0] ?? null;
});
