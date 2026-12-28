import { fail, ok, requireAdmin } from '@/lib/http';
import { currentWibMonth } from '@/lib/period';
import { getReportView } from '@/modules/reports/report-view-service';

export const dynamic = 'force-dynamic';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const monthParam = url.searchParams.get('month');
    const month = monthParam && MONTH_RE.test(monthParam) ? monthParam : currentWibMonth();
    const studioId = url.searchParams.get('studioId') || null;
    const hostId = url.searchParams.get('hostId') || null;
    return ok(await getReportView(month, studioId === 'all' ? null : studioId, hostId === 'all' ? null : hostId, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
