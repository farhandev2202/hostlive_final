import { fail, ok, requireAdmin } from '@/lib/http';
import { currentWibMonth } from '@/lib/period';
import { getFinanceOrders } from '@/modules/finance/finance-service';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const month = url.searchParams.get('month') || currentWibMonth();
    const studio = url.searchParams.get('studio') || 'all';
    const status = url.searchParams.get('status') || 'all';
    const q = (url.searchParams.get('q') || '').slice(0, 120);
    const page = Math.max(1, Math.min(10000, Number(url.searchParams.get('page') || 1) || 1));
    return ok(await getFinanceOrders(month, {
      studioId: studio === 'all' ? null : studio,
      statusClass: status === 'all' ? null : status,
      q,
      page,
    }, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
