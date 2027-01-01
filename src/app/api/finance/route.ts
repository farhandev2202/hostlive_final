import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { currentWibMonth } from '@/lib/period';
import { applyFinanceAction, financeActionSchema, getFinancePage } from '@/modules/finance/finance-service';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const month = url.searchParams.get('month') || currentWibMonth();
    return ok(await getFinancePage(month, Date.now()));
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
