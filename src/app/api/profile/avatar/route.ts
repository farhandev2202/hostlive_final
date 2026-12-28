import { dbExecute, dbQuery, getPool } from '@/lib/db';
import { fail, ok, requireUser } from '@/lib/http';
import { readPhotoUpload } from '@/lib/upload';

export async function GET() {
  try {
    const user = await requireUser();
    const rows = await dbQuery<{ avatar_mime: string | null; avatar_data: Buffer | null }>(getPool(), 'SELECT avatar_mime, avatar_data FROM users WHERE id = ?', [user.id]);
    if (!rows[0]?.avatar_data || !rows[0].avatar_mime) return new Response(null, { status: 302, headers: { Location: '/design-assets/assets/images/users/dummy-avatar.jpg', 'Cache-Control': 'private, no-store' } });
    return new Response(new Uint8Array(rows[0].avatar_data), { headers: { 'Content-Type': rows[0].avatar_mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (err) { return fail(err); }
}
export async function PUT(req: Request) {
  try {
    const user = await requireUser();
    const { bytes, mime } = await readPhotoUpload(req);
    await dbExecute(getPool(), 'UPDATE users SET avatar_mime = ?, avatar_data = ? WHERE id = ?', [mime, bytes, user.id]);
    return ok({ saved: true });
  } catch (err) { return fail(err); }
}
export async function DELETE() {
  try { const user = await requireUser(); await dbExecute(getPool(), 'UPDATE users SET avatar_mime = NULL, avatar_data = NULL WHERE id = ?', [user.id]); return ok({ deleted: true }); }
  catch (err) { return fail(err); }
}
