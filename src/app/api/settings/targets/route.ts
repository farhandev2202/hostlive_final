import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { saveHostTargets } from '@/modules/settings/settings-service';

const schema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  targets: z
    .array(
      z.object({
        hostId: z.string().min(1).max(40),
        targetGmv: z.number().int().min(0).max(9_000_000_000_000_000).nullable(),
      }),
    )
    .min(1)
    .max(100),
});

export async function PUT(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req, schema);
    return ok(await saveHostTargets(admin, body.month, body.targets, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
