import { fail, ok, requireAdmin } from '@/lib/http';
import { listOrders, type OrderFilter } from '@/modules/imports/import-service';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const filter: OrderFilter = {
      studioId: url.searchParams.get('studioId') || undefined,
      contentType: url.searchParams.get('contentType') || undefined,
      statusClass: url.searchParams.get('statusClass') || undefined,
      attributed: (url.searchParams.get('attributed') as OrderFilter['attributed']) || undefined,
      q: url.searchParams.get('q') || undefined,
      month: url.searchParams.get('month') || undefined,
      page: Number(url.searchParams.get('page') || 1) || 1,
      pageSize: Number(url.searchParams.get('pageSize') || 25) || 25,
    };
    return ok(await listOrders(filter));
  } catch (err) {
    return fail(err);
  }
}
