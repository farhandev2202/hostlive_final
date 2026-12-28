import { fail, ok, requireAdmin } from '@/lib/http';
import { currentWibMonth } from '@/lib/period';
import { getAdminMonitoring, getAdminPeriodStats, getReviews } from '@/modules/live/live-service';
import { listImports } from '@/modules/imports/import-service';

export const dynamic = 'force-dynamic';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function GET(req: Request) {
  try {
    const user = await requireAdmin();
    const url = new URL(req.url);
    const monthParam = url.searchParams.get('month');
    const month = monthParam && MONTH_RE.test(monthParam) ? monthParam : currentWibMonth();
    const now = Date.now();
    const [monitoring, reviews, period, imports] = await Promise.all([
      getAdminMonitoring(user, now),
      getReviews(now),
      getAdminPeriodStats(month),
      listImports(50, month),
    ]);
    const lastImportByStudio: Record<string, (typeof imports)[number] | null> = {};
    for (const s of monitoring.studios) {
      lastImportByStudio[s.id] = imports.find((i) => i.studioId === s.id && i.status !== 'noop') ?? imports.find((i) => i.studioId === s.id) ?? null;
    }
    const zero = { sessionsDone: 0, gmv: 0, orders: 0, tmsOrders: 0, tmsGmv: 0, unlinkedCount: 0, unlinkedGmv: 0 };
    return ok({
      serverNow: now,
      month,
      studios: monitoring.studios.map((s) => ({ ...s, period: period.byStudio[s.id] ?? zero })),
      period: period.totals,
      decisionCount: reviews.decisionCount,
      pendingCount: reviews.pendingCount,
      reviewGroups: reviews.unlinkedGroups.slice(0, 5),
      lastImportByStudio,
    });
  } catch (err) {
    return fail(err);
  }
}
