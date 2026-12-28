import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { badRequest } from '@/lib/db';
import { deleteUser, updateUser } from '@/modules/settings/settings-service';

const schema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  username: z.string().trim().min(3).max(32).optional(),
  role: z.enum(['host', 'admin']).optional(),
  active: z.boolean().optional(),
  password: z.string().max(100).optional(),
  studioIds: z.array(z.string().min(1).max(40)).max(50).optional(),
});

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await ctx.params;
    if (!id || id.length > 40) throw badRequest('INVALID_ID', 'ID pengguna tidak valid.');
    const body = await readJson(req, schema);
    if (Object.keys(body).length === 0) throw badRequest('EMPTY_UPDATE', 'Tidak ada perubahan yang dikirim.');
    return ok(await updateUser(admin, id, body, Date.now()));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await ctx.params;
    if (!id || id.length > 40) throw badRequest('INVALID_ID', 'ID pengguna tidak valid.');
    return ok(await deleteUser(admin, id, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
