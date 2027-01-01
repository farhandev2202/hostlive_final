import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, dbQuery, getPool, resetPool } from '@/lib/db';
import { setupTestDb, resetAndSeed, USERS, T, insertLiveOrder } from './helpers';
import { getAdminPeriodStats, listMainSessions, startSession, stopSession, submitViewers } from '@/modules/live/live-service';
import { applyCorrection, previewCorrection, assignOrderManual } from '@/modules/live/correction-service';
import { finalizeMonth, reopenMonth, verifyAllValid } from '@/modules/reports/report-service';
import { getReportView } from '@/modules/reports/report-view-service';
import { getFinancePage } from '@/modules/finance/finance-service';
import { getHostSessions } from '@/modules/live/host-history-service';

const { u_frisya: FRISYA, u_risa: RISA } = USERS;

async function seedFinanceForClose() {
  const pool = getPool();
  await dbExecute(pool, "INSERT INTO finance_bank_accounts (id, name, bank_name, opening_month, opening_balance, created_at, updated_at) VALUES (1, 'Usaha', 'Bank Uji', '2026-12', 0, 0, 0)");
  await dbExecute(pool, "INSERT INTO finance_bank_reconciliations (month, account_id, statement_balance, confirmed_at, confirmed_by) VALUES ('2026-12', 1, 0, ?, 'u_risa')", [T('2026-12-31', 23, 0)]);
  await dbExecute(pool, "INSERT INTO finance_assets (name, category, ownership, book_value, acquired_at, updated_at, updated_by) VALUES ('Peralatan Uji', 'fixed', 'owned', 0, ?, 0, 'u_risa')", [T('2026-12-01', 0, 0)]);
  for (const studio of ['st_furniture', 'st_elektronik']) {
    await dbExecute(pool, "INSERT INTO finance_commission_openings (studio_id, opening_month, pending_amount, available_amount, transfer_amount, confirmed_at, confirmed_by) VALUES (?, '2026-12', 0, 0, 0, 0, 'u_risa')", [studio]);
  }
}

beforeAll(async () => {
  await setupTestDb();
});
beforeEach(async () => {
  await resetAndSeed();
});
afterAll(async () => {
  await resetPool();
});

describe('reports, verification and finalization', () => {
  it('verifies valid sessions, finalizes the month, locks corrections, and reopens with audit', async () => {
    const day = '2026-12-10';
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'per_session' }, T(day, 8, 0));
    await stopSession(FRISYA, s.id, T(day, 9, 0));
    await submitViewers(FRISYA, s.id, 10, T(day, 9, 0));

    const verified = await verifyAllValid(RISA, '2026-12', T(day, 9, 10));
    expect(verified.verifiedCount).toBe(1);

    const report = await getReportView('2026-12', null, null, T(day, 9, 11));
    expect(report.final.status).toBe('draft');
    expect(report.completeness.unverifiedSessions).toBe(0);
    expect(report.hosts.find((h) => h.hostId === 'u_frisya')?.sessionsDone).toBe(1);

    await seedFinanceForClose();
    const finalized = await finalizeMonth(RISA, '2026-12', T('2027-01-01', 9, 12));
    expect(finalized.final.status).toBe('final');
    expect(finalized.finalBlockers).toHaveLength(0);
    const snapshot = await dbQuery<{ snapshot_json: string | null }>(getPool(), "SELECT snapshot_json FROM monthly_reports WHERE month = '2026-12'");
    expect(snapshot[0]?.snapshot_json).toBeTruthy();

    // U19: correction touching a finalized month is rejected and nothing changes
    const preview = await previewCorrection(s.id, { actualStartMs: T(day, 7, 55) }, T(day, 9, 13));
    expect(preview.valid).toBe(false);
    expect(preview.errors.some((e) => e.code === 'MONTH_FINAL')).toBe(true);
    const versionRows = await (await import('@/lib/db')).dbQuery<{ version: number }>(getPool(), 'SELECT version FROM live_sessions WHERE id = ?', [s.id]);
    await expect(
      applyCorrection(RISA, s.id, { actualStartMs: T(day, 7, 55) }, 'Coba ubah', Number(versionRows[0].version), T(day, 9, 13)),
    ).rejects.toMatchObject({
      code: 'MONTH_FINAL',
    });
    const still = await getReportView('2026-12', null, null, T(day, 9, 14));
    expect(still.hosts.find((h) => h.hostId === 'u_frisya')?.mainMs).toBe(60 * 60000);

    // Reopen requires a reason and restores draft status
    await expect(reopenMonth(RISA, '2026-12', '   ', T(day, 9, 15))).rejects.toMatchObject({ code: 'REASON_REQUIRED' });
    const reopened = await reopenMonth(RISA, '2026-12', 'Koreksi waktu mulai disetujui', T(day, 9, 16));
    expect(reopened.status).toBe('draft');
    const previewAfter = await previewCorrection(s.id, { actualStartMs: T(day, 7, 55) }, T(day, 9, 17));
    expect(previewAfter.valid).toBe(true);
  });


  it('separates TMS from actual GMV per host but keeps TMS as evaluation data', async () => {
    const day = '2026-12-10';
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(day, 8, 0));
    await insertLiveOrder({ orderId: 'PAID-1', studioId: 'st_furniture', timeMs: T(day, 8, 30), gmv: 100000, statusClass: 'paid', totalIncome: 3000, settlementMs: T(day, 9, 30) });
    await insertLiveOrder({ orderId: 'TMS-1', studioId: 'st_furniture', timeMs: T(day, 8, 40), gmv: 60000, statusClass: 'tms' });
    await insertLiveOrder({ orderId: 'TMS-2', studioId: 'st_furniture', timeMs: T(day, 8, 45), gmv: 40000, statusClass: 'tms' });
    await stopSession(FRISYA, s.id, T(day, 9, 0));
    await submitViewers(FRISYA, s.id, 10, T(day, 9, 0));
    await dbExecute(getPool(), 'UPDATE orders SET import_batch_id = 1');

    const report = await getReportView('2026-12', null, null, T(day, 9, 5));
    const host = report.hosts.find((h) => h.hostId === 'u_frisya');
    expect(host).toMatchObject({ gmv: 100000, closing: 1, grossGmv: 200000, tmsGmv: 100000, cancellations: 2 });
    expect(report.indicators).toMatchObject({ totalGmv: 100000, totalClosing: 1 });
    expect(report.completeness).toMatchObject({ unlinkedOrders: 0, unverifiedSessions: 1 });
    expect(report.products.every((p) => p.gmv === 100000)).toBe(true);
    expect(report.canFinalize).toBe(false); // still unverified, not because of TMS
    const verified = await verifyAllValid(RISA, '2026-12', T(day, 9, 6));
    expect(verified.verifiedCount).toBe(1);
    await seedFinanceForClose();
    const finalized = await finalizeMonth(RISA, '2026-12', T('2027-01-01', 9, 7));
    expect(finalized.final.status).toBe('final');

    const hist = await getHostSessions(FRISYA, T(day, 9, 8));
    expect(hist.performance).toMatchObject({ ownGmv: 100000, ownOrders: 1, ownTmsGmv: 100000, ownTmsOrders: 2 });
    const entry = hist.entries.find((e) => e.id === s.id);
    expect(entry).toMatchObject({ ownGmv: 100000, ownOrders: 1, ownTmsGmv: 100000, ownTmsOrders: 2 });

    const finance = (await getFinancePage('2026-12', T(day, 9, 9))) as { commissions: { total: number } };
    const tmsOrders = await dbQuery<{ gmv: number }>(getPool(), "SELECT gmv FROM orders WHERE status_class = 'tms'");
    expect(tmsOrders).toHaveLength(2);
    expect(tmsOrders.reduce((sum, o) => sum + Number(o.gmv), 0)).toBe(100000);
    const paidOrder = await dbQuery<{ total_income: number }>(getPool(), "SELECT total_income FROM orders WHERE order_id = 'PAID-1'");
    expect(paidOrder[0]?.total_income).toBe(3000);
    expect(finance.commissions.total).toBe(3000);
  });

  it('blocks finalization while a session is unverified or still open', async () => {
    const day = '2026-12-10';
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(day, 8, 0));
    const report1 = await getReportView('2026-12', null, null, T(day, 8, 30));
    expect(report1.completeness.runningSessions).toBe(1);
    expect(report1.canFinalize).toBe(false);
    await expect(finalizeMonth(RISA, '2026-12', T('2027-01-01', 8, 31))).rejects.toMatchObject({ code: 'FINALIZE_BLOCKED' });
    await stopSession(FRISYA, s.id, T(day, 9, 0));
    const report2 = await getReportView('2026-12', null, null, T(day, 9, 1));
    expect(report2.completeness.awaitingViewers).toBe(1);
    expect(report2.canFinalize).toBe(false);
    await submitViewers(FRISYA, s.id, 4, T(day, 9, 1));
    const report3 = await getReportView('2026-12', null, null, T(day, 9, 2));
    expect(report3.completeness.unverifiedSessions).toBe(1);
    expect(report3.canFinalize).toBe(false);
    const v = await verifyAllValid(RISA, '2026-12', T(day, 9, 3));
    expect(v.verifiedCount).toBe(1);
    const report4 = await getReportView('2026-12', null, null, T(day, 9, 4));
    expect(report4.canFinalize).toBe(true);
  });


  it('blocks finalization while a manual attribution conflict exists', async () => {
    const day = '2026-12-10';
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(day, 8, 0));
    await insertLiveOrder({ orderId: 'M1', studioId: 'st_furniture', timeMs: T(day, 8, 30), gmv: 100000, statusClass: 'paid' });
    await stopSession(FRISYA, s.id, T(day, 9, 0));
    await submitViewers(FRISYA, s.id, 5, T(day, 9, 0));
    await assignOrderManual(RISA, { orderId: 'M1', skuId: 's1', sessionId: s.id, reason: 'Konfirmasi pelaksana' }, T(day, 9, 5));
    // Move the session start after the manual order -> the manual link becomes a conflict.
    const cur = await dbQuery<{ version: number }>(getPool(), 'SELECT version FROM live_sessions WHERE id = ?', [s.id]);
    const corrected = await applyCorrection(RISA, s.id, { actualStartMs: T(day, 8, 40) }, 'Koreksi waktu mulai', Number(cur[0].version), T(day, 9, 10));
    // Manual attribution is kept as-is and surfaces as a conflict instead of being silently moved.
    expect(corrected.orders.totalGmv).toBe(100000);

    const report = await getReportView('2026-12', null, null, T(day, 9, 15));
    expect(report.finalBlockers.some((b) => b.includes('penetapan manual'))).toBe(true);
    expect(report.canFinalize).toBe(false);
    await verifyAllValid(RISA, '2026-12', T(day, 9, 16));
    await expect(finalizeMonth(RISA, '2026-12', T('2027-01-01', 9, 17))).rejects.toMatchObject({ code: 'FINALIZE_BLOCKED' });
  });


  it('computes monthly period stats and filters session history by month', async () => {
    const day = '2026-12-10';
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(day, 8, 0));
    await insertLiveOrder({ orderId: 'P-OK', studioId: 'st_furniture', timeMs: T(day, 8, 30), gmv: 100000, statusClass: 'paid' });
    await insertLiveOrder({ orderId: 'T-EVAL', studioId: 'st_furniture', timeMs: T(day, 8, 35), gmv: 50000, statusClass: 'tms' });
    await insertLiveOrder({ orderId: 'U-LINK', studioId: 'st_furniture', timeMs: T(day, 7, 0), gmv: 70000, statusClass: 'paid' });
    await stopSession(FRISYA, s.id, T(day, 9, 0));
    await submitViewers(FRISYA, s.id, 5, T(day, 9, 0));

    const dec = await getAdminPeriodStats('2026-12');
    expect(dec.byStudio.st_furniture).toEqual({ sessionsDone: 1, gmv: 100000, orders: 1, tmsOrders: 1, tmsGmv: 50000, unlinkedCount: 1, unlinkedGmv: 70000 });
    expect(dec.totals).toEqual({ sessionsDone: 1, gmv: 100000, orders: 1, tmsOrders: 1, tmsGmv: 50000, unlinkedCount: 1, unlinkedGmv: 70000 });
    const nov = await getAdminPeriodStats('2026-11');
    expect(nov.totals).toEqual({ sessionsDone: 0, gmv: 0, orders: 0, tmsOrders: 0, tmsGmv: 0, unlinkedCount: 0, unlinkedGmv: 0 });

    expect((await listMainSessions({ month: '2026-12' }, T(day, 9, 5))).map((x) => x.id)).toEqual([s.id]);
    expect(await listMainSessions({ month: '2026-11' }, T(day, 9, 5))).toEqual([]);
    expect(await listMainSessions({ month: '2026-12', studioId: 'st_elektronik' }, T(day, 9, 5))).toEqual([]);
  });

  it('verify single session rejects running sessions and month-final locks', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T('2026-12-10', 8, 0));
    const { setSessionVerified } = await import('@/modules/reports/report-service');
    await expect(setSessionVerified(RISA, s.id, true, T('2026-12-10', 8, 10))).rejects.toMatchObject({ code: 'SESSION_NOT_DONE' });
    await getPool().query(`INSERT INTO monthly_reports (month, status) VALUES ('2026-12', 'final')`);
    await expect(setSessionVerified(RISA, s.id, false, T('2026-12-10', 8, 11))).rejects.toMatchObject({ code: 'MONTH_FINAL' });
  });

  it('blocks reopening an older month while a later month is final', async () => {
    await dbExecute(getPool(), "INSERT INTO monthly_reports (month, status) VALUES ('2026-11', 'final'), ('2026-12', 'final')");
    await expect(reopenMonth(RISA, '2026-11', 'koreksi', T('2027-01-02', 9, 0))).rejects.toMatchObject({ code: 'LATER_MONTH_FINAL' });
    expect((await reopenMonth(RISA, '2026-12', 'koreksi', T('2027-01-02', 9, 1))).status).toBe('draft');
  });
});
