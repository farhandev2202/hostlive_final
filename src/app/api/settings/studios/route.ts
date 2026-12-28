import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { createStudio } from '@/modules/settings/settings-service';

const schema = z.object({
  name: z.string().trim().min(2).max(40),
  openMinute: z.number().int().min(0).max(1440),
  closeMinute: z.number().int().min(0).max(1440),
  perSessionMinutes: z.number().int().min(15).max(240),
  earlyToleranceMin: z.number().int().min(0).max(240),
  lateToleranceMin: z.number().int().min(0).max(240),
  allowPerSession: z.boolean(),
  allowFulltime: z.boolean(),
  hostIds: z.array(z.string().min(1).max(40)).max(50).default([]),
});

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req, schema);
    return ok(await createStudio(admin, body, Date.now()), 201);
  } catch (err) {
    return fail(err);
  }
}
