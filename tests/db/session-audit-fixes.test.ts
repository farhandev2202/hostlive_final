import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, dbQuery, getPool, resetPool } from '@/lib/db';
import { setupTestDb, resetAndSeed, USERS, T, insertLiveOrder } from './helpers';
import {
  startSession,
  stopSession,
  submitViewers,
  startBackup,
  endBackup,
  getAdminMonitoring,
  getSessionDetail,
  getReviews,
} from '@/modules/live/live-service';
import { getHostSessions } from '@/modules/live/host-history-service';
import { applyCorrection } from '@/modules/live/correction-service';
import { getReportView } from '@/modules/reports/report-view-service';
import { finalizeMonth } from '@/modules/reports/report-service';

const { u_frisya: FRISYA, u_risa: RISA } = USERS;
const DAY = '2026-12-10';

beforeAll(async () => {
  await setupTestDb();
});
beforeEach(async () => {
  await resetAndSeed();
});
afterAll(async () => {
  await resetPool();
});

describe('session audit fixes', () => {
  it('counts a multi-SKU order once across monitoring, detail, host history, reviews and reports', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    await insertLiveOrder({ orderId: 'MULTI1', skuId: 's1', studioId: 'st_furniture', timeMs: T(DAY, 8, 10), gmv: 100000 });
    await insertLiveOrder({ orderId: 'MULTI1', skuId: 's2', studioId: 'st_furniture', timeMs: T(DAY, 8, 11), gmv: 50000 });

    // While still unlinked, the review group counts the distinct order, not the two SKU lines.
    const reviews = await getReviews(T(DAY, 8, 20));
    const group = reviews.unlinkedGroups.find((g) => g.studioId === 'st_furniture');
    expect(group).toMatchObject({ count: 1, gmv: 150000 });
    expect(group?.message).toContain('1 pesanan');

    await stopSession(FRISYA, main.id, T(DAY, 9, 0));
    await submitViewers(FRISYA, main.id, 5, T(DAY, 9, 0));

    const monitoring = await getAdminMonitoring(RISA, T(DAY, 9, 5));
    const studio = monitoring.studios.find((s) => s.id === 'st_furniture')!;
    expect(studio.today).toMatchObject({ orders: 1, gmv: 150000, tmsOrders: 0, unlinkedCount: 0 });

    const detail = await getSessionDetail(main.id, T(DAY, 9, 5));
    expect(detail.orders).toMatchObject({ totalCount: 1, totalGmv: 150000 });

    const history = await getHostSessions(FRISYA, T(DAY, 9, 5));
    expect(history.entries.find((e) => e.id === main.id)).toMatchObject({ ownOrders: 1, ownGmv: 150000 });

    const view = await getReportView('2026-12', null, null, T(DAY, 9, 5));
    expect(view.indicators.totalClosing).toBe(1);
    expect(view.indicators.totalGmv).toBe(150000);
  });

  it('rejects ending a main session while a child backup is still active', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    const backup = await startBackup(RISA, main.id, T(DAY, 8, 15));

    await expect(
      applyCorrection(
        RISA,
        main.id,
        { actualEndMs: T(DAY, 9, 0), viewers: 10 },
        'Coba selesaikan sesi utama',
        main.version,
        T(DAY, 9, 5),
      ),
    ).rejects.toMatchObject({ code: 'BACKUP_ACTIVE' });

    const rows = await dbQuery<{ status: string; actual_end_ms: number | null; version: number }>(
      getPool(),
      'SELECT status, actual_end_ms, version FROM live_sessions WHERE id IN (?, ?) ORDER BY id',
      [main.id, backup.id],
    );
    expect(rows[0]).toMatchObject({ status: 'running', actual_end_ms: null, version: 1 });
    expect(rows[1]).toMatchObject({ status: 'running', actual_end_ms: null });
  });

  it('blocks report finalization when a backup session is still unfinished', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    await stopSession(FRISYA, main.id, T(DAY, 9, 0));
    await submitViewers(FRISYA, main.id, 10, T(DAY, 9, 0));
    await dbExecute(getPool(), 'UPDATE live_sessions SET verified = 1 WHERE id = ?', [main.id]);
    await dbExecute(
      getPool(),
      `INSERT INTO live_sessions
         (studio_id, host_id, type, parent_session_id, business_date, actual_start_ms, actual_end_ms, status, viewers, verified, source, version, created_by, created_at, updated_at)
       VALUES ('st_furniture', 'u_risa', 'backup', ?, ?, ?, NULL, 'running', NULL, 0, 'live', 1, 'u_risa', 0, 0)`,
      [main.id, DAY, T(DAY, 8, 15)],
    );

    const view = await getReportView('2026-12', null, null, T(DAY, 9, 10));
    expect(view.completeness.openSessions).toBe(0);
    expect(view.finalBlockers).toContain('1 sesi backup belum selesai.');
    expect(view.canFinalize).toBe(false);

    await expect(finalizeMonth(RISA, '2026-12', T('2027-01-01', 2, 0))).rejects.toMatchObject({ code: 'FINALIZE_BLOCKED' });
  });

  it('blocks stopping or admin-ending a backup in a finalized month without changing data', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 10, 0));
    const backup = await startBackup(RISA, main.id, T(DAY, 10, 15));
    await dbExecute(getPool(), "INSERT INTO monthly_reports (month, status) VALUES ('2026-12', 'final')");

    await expect(stopSession(RISA, backup.id, T(DAY, 10, 30))).rejects.toMatchObject({ code: 'MONTH_FINAL' });
    await expect(endBackup(RISA, backup.id, T(DAY, 10, 40), 'lupa dihentikan', T(DAY, 10, 50))).rejects.toMatchObject({
      code: 'MONTH_FINAL',
    });

    const rows = await dbQuery<{ status: string; actual_end_ms: number | null; version: number }>(
      getPool(),
      'SELECT status, actual_end_ms, version FROM live_sessions WHERE id = ?',
      [backup.id],
    );
    expect(rows[0]).toMatchObject({ status: 'running', actual_end_ms: null, version: 1 });
    const corrections = await dbQuery<{ c: number }>(getPool(), "SELECT COUNT(*) AS c FROM session_corrections WHERE action = 'backup_end'");
    expect(Number(corrections[0].c)).toBe(0);
  });
});
