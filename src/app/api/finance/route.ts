import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { currentWibMonth } from '@/lib/period';
import { applyFinanceAction, financeActionSchema, getFinancePage } from '@/modules/finance/finance-service';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const month = url.searchParams.get('month') || currentWibMonth();
    const data = await getFinancePage(month, Date.now());
    const studio = url.searchParams.get('studio') || 'all';
    const byStudio = data.orders.filter((o: any) => studio === 'all' || o.studioId === studio);
    const commissionOf = (o: any) => o.totalIncome ?? (o.commissionStandard !== null || o.commissionAds !== null ? (o.commissionStandard ?? 0) + (o.commissionAds ?? 0) : o.estCommissionStandard !== null || o.estCommissionAds !== null || o.estBonus !== null ? (o.estCommissionStandard ?? 0) + (o.estCommissionAds ?? 0) + (o.estBonus ?? 0) : null);
    const commissionGroups = ['pending', 'paid', 'tms', 'review'].map(key => { const rows = byStudio.filter((o: any) => o.statusClass === key); const missing = rows.filter((o: any) => commissionOf(o) === null).length; return { key, count: rows.length, missing, amount: rows.length > 0 && missing === rows.length ? null : rows.reduce((sum: number, o: any) => sum + (commissionOf(o) ?? 0), 0) }; });
    const prior = byStudio.filter((o: any) => o.carriedFromPreviousMonth && o.statusClass === 'pending');
    const priorPending = { count: prior.length, missing: prior.filter((o: any) => commissionOf(o) === null).length, amount: prior.reduce((sum: number, o: any) => sum + (commissionOf(o) ?? 0), 0) };
    return ok({ ...data, orders: [], commissionGroups, priorPending });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req, financeActionSchema);
    return ok(await applyFinanceAction(admin, body, Date.now()));
  } catch (err) {
    return fail(err);
  }
}
