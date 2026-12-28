import { z } from 'zod';
import { badRequest } from '@/lib/db';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { deleteSupplierSample, updateSupplierSample } from '@/modules/suppliers/supplier-service';

const schema = z.object({
  name: z.string().trim().min(1).max(160),
  bookValue: z.number().int().safe().min(0),
  ownership: z.enum(['owned', 'supplier_rental']),
});

function parseId(value: string, label: string) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw badRequest('INVALID_ID', `ID ${label} tidak valid.`);
  return id;
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string; sampleId: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id, sampleId } = await ctx.params;
    const body = await readJson(req, schema);
    return ok(await updateSupplierSample(admin, parseId(id, 'supplier'), parseId(sampleId, 'sample'), body, Date.now()));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string; sampleId: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id, sampleId } = await ctx.params;
    return ok(await deleteSupplierSample(admin, parseId(id, 'supplier'), parseId(sampleId, 'sample'), Date.now()));
  } catch (err) {
    return fail(err);
  }
}
