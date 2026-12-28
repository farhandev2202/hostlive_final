import { fail, ok, requireAdmin } from '@/lib/http';
import { listImports } from '@/modules/imports/import-service';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const month = url.searchParams.get('month');
    return ok({ imports: await listImports(100, month), month });
  } catch (err) {
    return fail(err);
  }
}
