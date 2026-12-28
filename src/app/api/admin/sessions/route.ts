import { z } from 'zod';
import { fail, ok, readJson, requireAdmin } from '@/lib/http';
import { listMainSessions } from '@/modules/live/live-service';
import { createMissedSession } from '@/modules/live/correction-service';
import { monthRange } from '@/modules/reports/report-service';
import { dbQuery, getPool } from '@/lib/db';

export const dynamic = 'force-dynamic';

const missedSchema = z.object({
  studioId: z.string().min(1).max(40),
  hostId: z.string().min(1).max(40),
  type: z.enum(['per_session', 'fulltime']),
  actualStartMs: z.number().int().positive(),
  actualEndMs: z.number().int().positive(),
  viewers: z.number().int().min(0).nullable().optional(),
  reason: z.string().min(1).max(500),
});

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const date = url.searchParams.get('date') || undefined;
    const studioId = url.searchParams.get('studioId') || undefined;
    const month = url.searchParams.get('month') || undefined;
    const page = Math.max(1, Number(url.searchParams.get('page') || 0) || 1);
    const now = Date.now();
    const conditions = ["type <> 'backup'"];
    const params: string[] = [];
    if (month) {
      const range = monthRange(month);
      conditions.push('business_date >= ? AND business_date < ?');
      params.push(range.startDate, range.endDateExclusive);
    }
    if (date) { conditions.push('business_date = ?'); params.push(date); }
    if (studioId) { conditions.push('studio_id = ?'); params.push(studioId); }
    const count = url.searchParams.has('page') ? Number((await dbQuery<{ total: number }>(getPool(), `SELECT COUNT(*) total FROM live_sessions WHERE ${conditions.join(' AND ')}`, params))[0]?.total ?? 0) : null;
    return ok({ serverNow: now, date: date ?? null, page, total: count, pages: count === null ? null : Math.max(1, Math.ceil(count / 25)), sessions: await listMainSessions({ date, studioId, month, page: url.searchParams.has('page') ? page : undefined }, now) });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    const body = await readJson(req, missedSchema);
    const now = Date.now();
    return ok(await createMissedSession(admin, body, now), 201);
  } catch (err) {
    return fail(err);
  }
}
