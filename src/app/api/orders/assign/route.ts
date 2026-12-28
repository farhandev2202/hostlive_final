import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { assignOrderManual } from '@/modules/live/correction-service';

const schema = z.object({
  orderId: z.string().min(1).max(64),
  skuId: z.string().min(1).max(64),
  sessionId: z.coerce.number().int().positive(),
  reason: z.string().min(1).max(500),
});

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req, schema);
    return ok(await assignOrderManual(admin, body, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
