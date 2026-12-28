import { z } from 'zod';
import { badRequest } from '@/lib/db';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { deleteSupplier, updateSupplier } from '@/modules/suppliers/supplier-service';

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(3).max(30),
  address: z.string().trim().min(1).max(500),
});

function parseId(value: string, label: string) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw badRequest('INVALID_ID', `ID ${label} tidak valid.`);
  return id;
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    return ok(await updateSupplier(admin, parseId(id, 'supplier'), body, Date.now()));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await ctx.params;
    return ok(await deleteSupplier(admin, parseId(id, 'supplier'), Date.now()));
  } catch (err) {
    return fail(err);
  }
}
