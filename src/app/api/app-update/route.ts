import { ok, requireAdmin, fail } from '@/lib/http';
import { getAppUpdateInfo } from '@/lib/app-update';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const force = new URL(req.url).searchParams.get('refresh') === '1';
    return ok(await getAppUpdateInfo(force));
  } catch (err) {
    return fail(err);
  }
}
