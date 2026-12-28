import { z } from 'zod';
import { fail, ok, readJson, requireUser } from '@/lib/http';
import { badRequest, forbidden } from '@/lib/db';
import { endBackup, startBackup, stopSession } from '@/modules/live/live-service';

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), sessionId: z.coerce.number().int().positive() }),
  z.object({ action: z.literal('stop'), backupId: z.coerce.number().int().positive() }),
  z.object({
    action: z.literal('admin_end'),
    backupId: z.coerce.number().int().positive(),
    endMs: z.coerce.number().int().positive().nullable().optional(),
    reason: z.string().max(500).optional(),
  }),
]);

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = await readJson(req, schema);
    const now = Date.now();
    if (body.action === 'start') return ok(await startBackup(user, body.sessionId, now), 201);
    if (body.action === 'stop') return ok(await stopSession(user, body.backupId, now));
    if (user.role !== 'admin') throw forbidden('Hanya admin yang dapat mengakhiri backup secara paksa.');
    if (!body.reason?.trim()) throw badRequest('REASON_REQUIRED', 'Alasan wajib diisi.');
    return ok(await endBackup(user, body.backupId, body.endMs ?? null, body.reason, now));
  } catch (err) {
    return fail(err);
  }
}
