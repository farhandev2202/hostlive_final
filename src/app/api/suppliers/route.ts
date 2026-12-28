import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { createSupplier, getSuppliersPage } from '@/modules/suppliers/supplier-service';

export const dynamic = 'force-dynamic';

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(3).max(30),
  address: z.string().trim().min(1).max(500),
});

export async function GET() {
  try {
    await requireAdmin();
    return ok(await getSuppliersPage());
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req, schema);
    return ok(await createSupplier(admin, body, Date.now()), 201);
  } catch (err) {
    return fail(err);
  }
}
