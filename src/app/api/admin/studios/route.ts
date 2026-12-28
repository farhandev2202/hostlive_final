import { fail, ok, requireAdmin } from '@/lib/http';
import { getAdminMonitoring } from '@/modules/live/live-service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await requireAdmin();
    return ok(await getAdminMonitoring(user, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
