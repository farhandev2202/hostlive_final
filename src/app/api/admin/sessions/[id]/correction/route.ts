import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { badRequest } from '@/lib/db';
import { applyCorrection, previewCorrection } from '@/modules/live/correction-service';

const patchSchema = z
  .object({
    actualStartMs: z.number().int().positive().optional(),
    actualEndMs: z.number().int().positive().nullable().optional(),
    hostId: z.string().min(1).max(40).optional(),
    studioId: z.string().min(1).max(40).optional(),
    type: z.enum(['per_session', 'fulltime']).optional(),
    slotStartMinute: z.number().int().min(0).max(1439).nullable().optional(),
    viewers: z.number().int().min(0).nullable().optional(),
    status: z.enum(['running', 'awaiting_viewers', 'done']).optional(),
  })
  .strict();

const schema = z.object({
  patch: patchSchema,
  reason: z.string().max(500).default(''),
  expectedVersion: z.number().int().positive(),
  preview: z.boolean().default(false),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await ctx.params;
    const sessionId = Number(id);
    if (!Number.isInteger(sessionId) || sessionId <= 0) throw badRequest('INVALID_ID', 'ID sesi tidak valid.');
    const body = await readJson(req, schema);
    if (body.preview) {
      return ok(await previewCorrection(sessionId, body.patch, Date.now()));
    }
    return ok(await applyCorrection(admin, sessionId, body.patch, body.reason, body.expectedVersion, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
