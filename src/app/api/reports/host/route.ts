import { fail, ok, requireAdmin } from '@/lib/http';
import { AppError } from '@/lib/db';
import { getHostReportDetail } from '@/modules/reports/report-view-service';
import { currentWibMonth } from '@/lib/period';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const hostId = url.searchParams.get('hostId');
    if (!hostId) {
      throw new AppError(400, 'HOST_REQUIRED', 'hostId wajib diisi.');
    }
    const monthParam = url.searchParams.get('month');
    const month = monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : currentWibMonth();
    const studioId = url.searchParams.get('studioId');
    return ok(await getHostReportDetail(month, hostId, studioId && studioId !== 'all' ? studioId : null, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
