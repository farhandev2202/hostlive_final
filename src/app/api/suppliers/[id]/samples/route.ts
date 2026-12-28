import { z } from 'zod';
import { badRequest } from '@/lib/db';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { createSupplierSample } from '@/modules/suppliers/supplier-service';

const schema = z.object({
  name: z.string().trim().min(1).max(160),
  bookValue: z.number().int().safe().min(0),
  ownership: z.enum(['owned', 'supplier_rental']),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await ctx.params;
    const supplierId = Number(id);
    if (!Number.isSafeInteger(supplierId) || supplierId <= 0) throw badRequest('INVALID_ID', 'ID supplier tidak valid.');
    const body = await readJson(req, schema);
    return ok(await createSupplierSample(admin, supplierId, body, Date.now()), 201);
  } catch (err) {
    return fail(err);
  }
}
