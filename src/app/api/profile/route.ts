import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { dbExecute, dbQuery, getPool, AppError } from '@/lib/db';
import { hashToken, SESSION_COOKIE } from '@/lib/auth';
import { fail, ok, readJson, requireUser } from '@/lib/http';

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('name'), name: z.string().trim().min(2).max(60) }),
  z.object({ action: z.literal('password'), currentPassword: z.string().min(1), newPassword: z.string().min(8).max(128) }),
]);

export async function PATCH(req: Request) {
  try {
    const user = await requireUser();
    const input = await readJson(req, schema);
    if (input.action === 'name') {
      const initials = input.name.split(/\s+/).slice(0, 2).map(part => part[0].toUpperCase()).join('');
      await dbExecute(getPool(), 'UPDATE users SET name = ?, initials = ? WHERE id = ?', [input.name, initials, user.id]);
      return ok({ name: input.name, initials });
    }
    const rows = await dbQuery<{ password_hash: string }>(getPool(), 'SELECT password_hash FROM users WHERE id = ?', [user.id]);
    if (!rows[0] || !await bcrypt.compare(input.currentPassword, rows[0].password_hash)) throw new AppError(400, 'WRONG_PASSWORD', 'Kata sandi saat ini salah.');
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Sesi berakhir.');
    await dbExecute(getPool(), 'UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(input.newPassword, 12), user.id]);
    await dbExecute(getPool(), 'DELETE FROM auth_sessions WHERE user_id = ? AND token_hash <> ?', [user.id, hashToken(token)]);
    return ok({ passwordChanged: true });
  } catch (err) { return fail(err); }
}
