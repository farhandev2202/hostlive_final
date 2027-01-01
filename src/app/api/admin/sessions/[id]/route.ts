import { fail, ok, requireAdmin } from '@/lib/http';
import { badRequest } from '@/lib/db';
import { getSessionDetail } from '@/modules/live/live-service';
import { deleteSession } from '@/modules/live/correction-service';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const { id } = await ctx.params;
    const sessionId = Number(id);
    if (!Number.isInteger(sessionId) || sessionId <= 0) throw badRequest('INVALID_ID', 'ID sesi tidak valid.');
    return ok(await getSessionDetail(sessionId, Date.now()));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await ctx.params;
    const sessionId = Number(id);
    if (!Number.isInteger(sessionId) || sessionId <= 0) throw badRequest('INVALID_ID', 'ID sesi tidak valid.');
    return ok(await deleteSession(admin, sessionId, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
