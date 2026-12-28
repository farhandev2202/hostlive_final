import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { verifyAllValid } from '@/modules/reports/report-service';

const schema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req, schema);
    return ok(await verifyAllValid(admin, body.month, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
