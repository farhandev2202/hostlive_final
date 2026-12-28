import { z } from 'zod';
import { fail, ok, readJson, requireUser } from '@/lib/http';
import { submitViewers } from '@/modules/live/live-service';

const schema = z.object({
  sessionId: z.coerce.number().int().positive(),
  viewers: z.coerce.number().int().min(0),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = await readJson(req, schema);
    return ok(await submitViewers(user, body.sessionId, body.viewers, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
