import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { badRequest } from '@/lib/db';
import { updateStudio } from '@/modules/settings/settings-service';

const schema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  openMinute: z.number().int().min(0).max(1440).optional(),
  closeMinute: z.number().int().min(0).max(1440).optional(),
  perSessionMinutes: z.number().int().min(15).max(240).optional(),
  earlyToleranceMin: z.number().int().min(0).max(240).optional(),
  lateToleranceMin: z.number().int().min(0).max(240).optional(),
  allowPerSession: z.boolean().optional(),
  allowFulltime: z.boolean().optional(),
  active: z.boolean().optional(),
  hostIds: z.array(z.string().min(1).max(40)).max(50).optional(),
});

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await ctx.params;
    if (!id || id.length > 40) throw badRequest('INVALID_ID', 'ID studio tidak valid.');
    const body = await readJson(req, schema);
    if (Object.keys(body).length === 0) throw badRequest('EMPTY_UPDATE', 'Tidak ada perubahan yang dikirim.');
    return ok(await updateStudio(admin, id, body, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
