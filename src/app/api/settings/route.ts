import { fail, ok, requireAdmin } from '@/lib/http';
import { getSettingsData } from '@/modules/settings/settings-service';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const admin = await requireAdmin();
    const url = new URL(req.url);
    const month = url.searchParams.get('month');
    const rawPage = Number(url.searchParams.get('auditPage') || 1);
    const auditPage = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const data = await getSettingsData(month, Date.now(), auditPage);
    return ok({ ...data, currentUserId: admin.id });
  } catch (err) {
    return fail(err);
  }
}
