import { z } from 'zod';
import { fail, ok, readJson, requireUser } from '@/lib/http';
import { stopSession } from '@/modules/live/live-service';

const schema = z.object({ sessionId: z.coerce.number().int().positive() });

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const { sessionId } = await readJson(req, schema);
    return ok(await stopSession(user, sessionId, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
