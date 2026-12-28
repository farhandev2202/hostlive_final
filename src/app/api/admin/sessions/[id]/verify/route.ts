import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { setSessionVerified } from '@/modules/reports/report-service';

const schema = z.object({ verified: z.boolean() });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    return ok(await setSessionVerified(admin, Number(id), body.verified, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
