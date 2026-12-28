import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, dbQuery, getPool, resetPool } from '@/lib/db';
import { setupTestDb, resetAndSeed, USERS, T, insertLiveOrder } from './helpers';
import { applyCorrection, assignOrderManual, createMissedSession } from '@/modules/live/correction-service';
import { getReviews, listMainSessions, startSession, stopSession, submitViewers } from '@/modules/live/live-service';
import { commitImport, previewImport } from '@/modules/imports/import-service';
import { getReportView } from '@/modules/reports/report-view-service';
import { setSessionVerified, verifyAllValid } from '@/modules/reports/report-service';
import { createStudio } from '@/modules/settings/settings-service';
import { getFinanceOrders } from '@/modules/finance/finance-service';
import { makeXlsx, orderRow, TEST_HEADERS } from '../helpers/make-xlsx';

const { u_frisya: FRISYA, u_yuli: YULI, u_risa: RISA } = USERS;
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

describe('fixes for audit findings', () => {
  it('clears verification of the old session when an order moves manually', async () => {
    const a = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    await insertLiveOrder({ orderId: 'M-OLD', studioId: 'st_furniture', timeMs: T(DAY, 8, 30), gmv: 100000 });
    await stopSession(FRISYA, a.id, T(DAY, 9, 0));
    await submitViewers(FRISYA, a.id, 5, T(DAY, 9, 0));
    await assignOrderManual(RISA, { orderId: 'M-OLD', skuId: 's1', sessionId: a.id, reason: 'verifikasi fixture' }, T(DAY, 9, 1));
    await setSessionVerified(RISA, a.id, true, T(DAY, 9, 2));

    const b = await startSession(YULI, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 10, 0));
    await stopSession(YULI, b.id, T(DAY, 11, 0));
    await submitViewers(YULI, b.id, 5, T(DAY, 11, 0));
    await dbExecute(getPool(), 'UPDATE live_sessions SET actual_start_ms = ?, actual_end_ms = ? WHERE id = ?', [T(DAY, 8, 0), T(DAY, 9, 0), b.id]);

    await assignOrderManual(RISA, { orderId: 'M-OLD', skuId: 's1', sessionId: b.id, reason: 'pindah pelaksana' }, T(DAY, 11, 5));
    const rows = await dbQuery<{ verified: number }>(getPool(), 'SELECT verified FROM live_sessions WHERE id = ?', [a.id]);
    expect(Number(rows[0].verified)).toBe(0);
  });

  it('rejects a LIVE order ID that already exists with another SKU', async () => {
    const first = makeImportFile('DUP-L', 'SKU-A');
    await commitImport(RISA, first, 'a.xlsx', 'st_furniture', false, T(DAY, 12, 0));
    const second = makeImportFile('DUP-L', 'SKU-B');
    const preview = await previewImport(second, 'b.xlsx', 'st_furniture', T(DAY, 12, 1));
    expect(preview.blocking).toBe(true);
    expect(preview.issues.some((i) => i.code === 'MULTIPLE_LIVE_SKU')).toBe(true);
    await expect(commitImport(RISA, second, 'b.xlsx', 'st_furniture', false, T(DAY, 12, 2))).rejects.toMatchObject({ code: 'IMPORT_INVALID' });
    const count = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM orders');
    expect(Number(count[0].c)).toBe(1);
  });

  it('excludes TMS from session history order count and GMV', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    await insertLiveOrder({ orderId: 'PAID-H', studioId: 'st_furniture', timeMs: T(DAY, 8, 20), gmv: 100000, statusClass: 'paid' });
    await insertLiveOrder({ orderId: 'TMS-H', studioId: 'st_furniture', timeMs: T(DAY, 8, 30), gmv: 50000, statusClass: 'tms' });
    await stopSession(FRISYA, s.id, T(DAY, 9, 0));
    await submitViewers(FRISYA, s.id, 5, T(DAY, 9, 0));
    const rows = await listMainSessions({ date: DAY }, T(DAY, 9, 5));
    expect(rows.find((r) => r.id === s.id)).toMatchObject({ orderCount: 1, orderGmv: 100000 });
  });

  it('counts a cross-month session in the next month completeness and verifies it', async () => {
    const st = await createStudio(
      RISA,
      {
        name: 'Midnight Report',
        openMinute: 1380,
        closeMinute: 1440,
        perSessionMinutes: 60,
        earlyToleranceMin: 10,
        lateToleranceMin: 15,
        allowPerSession: true,
        allowFulltime: true,
        hostIds: [FRISYA.id],
      },
      T('2026-07-31', 23, 0),
    );
    const s = await startSession(FRISYA, { studioId: st.id, type: 'fulltime' }, T('2026-07-31', 23, 50));
    await stopSession(FRISYA, s.id, T('2026-08-01', 0, 30));
    await submitViewers(FRISYA, s.id, 5, T('2026-08-01', 0, 30));
    const now = T('2026-08-01', 1, 0);
    const before = await getReportView('2026-08', null, null, now);
    expect(before.completeness.unverifiedSessions).toBe(1);
    expect(before.finalBlockers.some((b) => b.includes('belum diverifikasi'))).toBe(true);
    const res = await verifyAllValid(RISA, '2026-08', now);
    expect(res.verifiedCount).toBe(1);
    const after = await getReportView('2026-08', null, null, now + 1000);
    expect(after.completeness.unverifiedSessions).toBe(0);
  });

  it('fills studio_id when a legacy order is assigned manually', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    await stopSession(FRISYA, s.id, T(DAY, 9, 0));
    await submitViewers(FRISYA, s.id, 5, T(DAY, 9, 0));
    await insertLiveOrder({ orderId: 'NULL-ST', studioId: null, timeMs: T(DAY, 8, 30), gmv: 77000 });
    await assignOrderManual(RISA, { orderId: 'NULL-ST', skuId: 's1', sessionId: s.id, reason: 'lengkapi studio' }, T(DAY, 9, 5));
    const rows = await dbQuery<{ studio_id: string | null }>(getPool(), 'SELECT studio_id FROM orders WHERE order_id = ? AND sku_id = ?', ['NULL-ST', 's1']);
    expect(rows[0].studio_id).toBe('st_furniture');
  });

  it('maps a missed session start in the early tolerance window to the next slot', async () => {
    const detail = await createMissedSession(
      RISA,
      {
        studioId: 'st_furniture',
        hostId: FRISYA.id,
        type: 'per_session',
        actualStartMs: T(DAY, 11, 50),
        actualEndMs: T(DAY, 12, 50),
        viewers: 5,
        reason: 'host mulai lebih awal',
      },
      T(DAY, 13, 0),
    );
    expect(detail.session.slotStartMinute).toBe(720);
    expect(detail.session.targetEndMs).toBe(T(DAY, 13, 0));
  });

  it('recomputes the slot when a correction moves start time to another slot on the same day', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'per_session' }, T(DAY, 8, 0));
    await stopSession(FRISYA, s.id, T(DAY, 9, 0));
    const done = await submitViewers(FRISYA, s.id, 5, T(DAY, 9, 0));
    const fixed = await applyCorrection(
      RISA,
      s.id,
      { actualStartMs: T(DAY, 11, 5), actualEndMs: T(DAY, 12, 5) },
      'pindah ke slot 11.00',
      done.version,
      T(DAY, 12, 10),
    );
    expect(fixed.session.slotStartMinute).toBe(660);
    expect(fixed.session.targetEndMs).toBe(T(DAY, 12, 0));
  });

  it('suggests a recent session in reviews even after 3,000 older sessions exist', async () => {
    const recent = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    await stopSession(FRISYA, recent.id, T(DAY, 9, 0));
    await submitViewers(FRISYA, recent.id, 5, T(DAY, 9, 0));
    await insertLiveOrder({ orderId: 'REV-LATE', studioId: 'st_furniture', timeMs: T(DAY, 8, 30), gmv: 12345, statusClass: 'paid' });

    const placeholders: string[] = [];
    const params: (string | number)[] = [];
    for (let i = 0; i < 3000; i += 1) {
      placeholders.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      params.push(
        'st_furniture',
        'u_yuli',
        'fulltime',
        '2026-11-01',
        T('2026-11-01', 0, 0) + i * 1000,
        T('2026-11-01', 0, 0) + i * 1000 + 60000,
        'done',
        1,
        0,
        'live',
        1,
        'u_yuli',
        T('2026-11-01', 0, 0),
        T('2026-11-01', 0, 0),
      );
    }
    await dbExecute(
      getPool(),
      `INSERT INTO live_sessions (studio_id, host_id, type, business_date, actual_start_ms, actual_end_ms, status, viewers, verified, source, version, created_by, created_at, updated_at) VALUES ${placeholders.join(',')}`,
      params,
    );

    const reviews = await getReviews(T(DAY, 10, 0));
    const group = reviews.unlinkedGroups.find((g) => g.gmv === 12345);
    expect(group?.suggestedSessionId).toBe(recent.id);
  });

  it('lists finance orders with SQL filters, pagination and previous-month pending', async () => {
    await insertLiveOrder({ orderId: 'F1', studioId: 'st_furniture', timeMs: T('2026-12-10', 8, 0), gmv: 100000, statusClass: 'paid', totalIncome: 1000, settlementMs: T('2026-12-10', 9, 0), commissionStandard: 1000 });
    await insertLiveOrder({ orderId: 'F2', studioId: 'st_elektronik', timeMs: T('2026-11-20', 8, 0), gmv: 50000, statusClass: 'pending', estCommission: 2000 });
    await insertLiveOrder({ orderId: 'F3', studioId: 'st_furniture', timeMs: T('2026-12-10', 8, 5), gmv: 70000, statusClass: 'paid', totalIncome: 3000, settlementMs: T('2027-01-02', 9, 0), commissionStandard: 3000 });
    await insertLiveOrder({ orderId: 'F4', studioId: 'st_furniture', timeMs: T('2026-12-10', 8, 15), gmv: 60000, statusClass: 'tms' });
    await dbExecute(getPool(), 'UPDATE orders SET import_batch_id = 1');
    const now = T('2026-12-11', 12, 0);
    const all = await getFinanceOrders('2026-12', { studioId: null, statusClass: null, q: '', page: 1, pageSize: 25 }, now);
    expect(all.orderTotal).toBe(3);
    expect(all.orders.map((o) => o.orderId).sort()).toEqual(['F1', 'F2', 'F4']);
    expect(all.orders.find((o) => o.orderId === 'F2')?.carriedFromPreviousMonth).toBe(true);

    const search = await getFinanceOrders('2026-12', { studioId: null, statusClass: null, q: 'f1', page: 1, pageSize: 25 }, now);
    expect(search.orders.map((o) => o.orderId)).toEqual(['F1']);
    const tms = await getFinanceOrders('2026-12', { studioId: 'st_furniture', statusClass: 'tms', q: '', page: 1, pageSize: 25 }, now);
    expect(tms.orders.map((o) => o.orderId)).toEqual(['F4']);
    const page2 = await getFinanceOrders('2026-12', { studioId: null, statusClass: null, q: '', page: 2, pageSize: 2 }, now);
    expect(page2.orderPage).toBe(2);
    expect(page2.orderPages).toBe(2);
    expect(page2.orders).toHaveLength(1);
  });
});

function makeImportFile(orderId: string, skuId: string): Buffer {
  return makeXlsx([TEST_HEADERS, orderRow({ 'ID pesanan': orderId, 'ID SKU': skuId, 'Tanggal pesanan': '10/12/2026 08:30:00' })]);
}
