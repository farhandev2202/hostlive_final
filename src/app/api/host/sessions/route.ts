import { fail, ok, requireUser } from '@/lib/http';
import { getHostSessions } from '@/modules/live/host-history-service';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const query = new URL(req.url).searchParams;
    const summary = query.get('mode') === 'performa' || query.get('all') === '1';
    const page = summary ? 0 : Math.max(1, Math.min(10000, Number(query.get('page') || 1) || 1));
    const data = await getHostSessions(user, Date.now(), page);
    return ok(data);
  } catch (err) {
    return fail(err);
  }
}
