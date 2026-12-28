import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { createUser } from '@/modules/settings/settings-service';

const schema = z.object({
  name: z.string().trim().min(2).max(60),
  username: z.string().trim().min(3).max(32),
  password: z.string().min(8).max(100),
  role: z.enum(['host', 'admin']),
  studioIds: z.array(z.string().min(1).max(40)).max(50).default([]),
});

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req, schema);
    return ok(await createUser(admin, body, Date.now()), 201);
  } catch (err) {
    return fail(err);
  }
}
