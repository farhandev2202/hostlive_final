import { z } from 'zod';
import { fail, getIdempotencyKey, ok, readJson, requireUser } from '@/lib/http';
import { startSession } from '@/modules/live/live-service';

const schema = z.object({
  studioId: z.string().min(1).max(40),
  type: z.enum(['per_session', 'fulltime']),
  idempotencyKey: z.string().max(120).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = await readJson(req, schema);
    const data = await startSession(user, { studioId: body.studioId, type: body.type }, Date.now(), getIdempotencyKey(req, body.idempotencyKey) ?? undefined);
    return ok(data, 201);
  } catch (err) {
    return fail(err);
  }
}
