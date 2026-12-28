import { z } from 'zod';
import { fail, getIdempotencyKey, ok, readJson, requireUser } from '@/lib/http';
import { continueSession } from '@/modules/live/live-service';

const schema = z.object({
  sessionId: z.coerce.number().int().positive(),
  viewers: z.coerce.number().int().min(0),
  idempotencyKey: z.string().max(120).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = await readJson(req, schema);
    const data = await continueSession(user, body.sessionId, body.viewers, Date.now(), getIdempotencyKey(req, body.idempotencyKey) ?? undefined);
    return ok(data, 201);
  } catch (err) {
    return fail(err);
  }
}
