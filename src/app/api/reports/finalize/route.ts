import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { finalizeMonth, reopenMonth } from '@/modules/reports/report-service';

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('finalize'), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
  z.object({
    action: z.literal('reopen'),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    reason: z.string().min(1).max(500),
  }),
]);

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req, schema);
    const now = Date.now();
    if (body.action === 'finalize') return ok(await finalizeMonth(admin, body.month, now));
    return ok(await reopenMonth(admin, body.month, body.reason, now));
  } catch (err) {
    return fail(err);
  }
}
