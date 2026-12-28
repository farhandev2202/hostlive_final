import { fail, ok, requireUser } from '@/lib/http';
import { getHostHome } from '@/modules/live/live-service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await requireUser();
    const data = await getHostHome(user, Date.now());
    return ok(data);
  } catch (err) {
    return fail(err);
  }
}
