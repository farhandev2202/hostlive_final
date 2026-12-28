import { fail, ok, requireAdmin } from '@/lib/http';
import { getReviews } from '@/modules/live/live-service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireAdmin();
    return ok(await getReviews(Date.now()));
  } catch (err) {
    return fail(err);
  }
}
