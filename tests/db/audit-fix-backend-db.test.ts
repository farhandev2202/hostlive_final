import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuthSession } from '@/lib/auth';
import { dbQuery, getPool, resetPool } from '@/lib/db';
import { previewCorrection } from '@/modules/live/correction-service';
import { getHostSessions } from '@/modules/live/host-history-service';
import {
  continueSession,
  getAdminMonitoring,
  getAdminPeriodStats,
  getSessionDetail,
  listMainSessions,
  startBackup,
  startSession,
  stopSession,
  submitViewers,
} from '@/modules/live/live-service';
import { getReportView } from '@/modules/reports/report-view-service';
import { updateUser } from '@/modules/settings/settings-service';
import { insertLiveOrder, resetAndSeed, setupTestDb, T, USERS } from './helpers';

const { u_frisya: FRISYA, u_risa: RISA, u_sofa: SOFA } = USERS;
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

describe('backend audit fixes', () => {
  it('counts a multi-SKU order once in history, detail, list, preview, monitoring and period stats', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    await insertLiveOrder({ orderId: 'MS1', skuId: 's1', studioId: 'st_furniture', timeMs: T(DAY, 8, 30), gmv: 100000 });
    await insertLiveOrder({ orderId: 'MS1', skuId: 's2', studioId: 'st_furniture', timeMs: T(DAY, 8, 30), gmv: 50000 });
    await insertLiveOrder({ orderId: 'TM1', skuId: 's1', studioId: 'st_furniture', timeMs: T(DAY, 8, 35), gmv: 30000, statusClass: 'tms' });
    await insertLiveOrder({ orderId: 'TM1', skuId: 's2', studioId: 'st_furniture', timeMs: T(DAY, 8, 35), gmv: 20000, statusClass: 'tms' });
    await stopSession(FRISYA, s.id, T(DAY, 9, 0));
    await submitViewers(FRISYA, s.id, 10, T(DAY, 9, 0));

    const now = T(DAY, 9, 5);
    const hist = await getHostSessions(FRISYA, now);
    expect(hist.entries.find((e) => e.id === s.id)).toMatchObject({
      ownOrders: 1,
      ownGmv: 150000,
      ownTmsOrders: 1,
      ownTmsGmv: 50000,
    });
    expect(hist.performance).toMatchObject({ ownOrders: 1, ownGmv: 150000, ownTmsOrders: 1, ownTmsGmv: 50000 });

    const detail = await getSessionDetail(s.id, now);
    expect(detail.orders).toMatchObject({ totalCount: 1, totalGmv: 150000, tmsCount: 1, tmsGmv: 50000 });
    expect(detail.orders.byHost.find((h) => h.hostId === FRISYA.id)).toMatchObject({ count: 1, gmv: 150000 });

    const list = await listMainSessions({ date: DAY }, now);
    expect(list.find((row) => row.id === s.id)).toMatchObject({ orderCount: 1, orderGmv: 150000 });

    const preview = await previewCorrection(s.id, { actualStartMs: T(DAY, 8, 0) }, now);
    expect(preview.before).toMatchObject({ orders: 1, gmv: 150000 });
    expect(preview.after).toMatchObject({ orders: 1, gmv: 150000 });
    expect(preview.after.byHost.find((h) => h.hostId === FRISYA.id)).toMatchObject({ orders: 1, gmv: 150000 });
    expect(preview.diff).toMatchObject({ orders: 0, gmv: 0 });

    const mon = await getAdminMonitoring(RISA, now);
    expect(mon.studios.find((st) => st.id === 'st_furniture')?.today).toMatchObject({
      orders: 1,
      gmv: 150000,
      tmsOrders: 1,
      tmsGmv: 50000,
      unlinkedCount: 0,
    });

    const period = await getAdminPeriodStats('2026-12');
    expect(period.byStudio.st_furniture).toMatchObject({ orders: 1, gmv: 150000, tmsOrders: 1, tmsGmv: 50000 });
    expect(period.totals).toMatchObject({ orders: 1, gmv: 150000, tmsOrders: 1, tmsGmv: 50000 });

    const report = await getReportView('2026-12', null, null, now);
    expect(report.indicators).toMatchObject({ totalClosing: 1, totalGmv: 150000 });
  });

  it('counts a multi-SKU order once in backup range sums', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 10, 0));
    const backup = await startBackup(RISA, main.id, T(DAY, 10, 15));
    await insertLiveOrder({ orderId: 'BMS1', skuId: 's1', studioId: 'st_furniture', timeMs: T(DAY, 10, 20), gmv: 40000 });
    await insertLiveOrder({ orderId: 'BMS1', skuId: 's2', studioId: 'st_furniture', timeMs: T(DAY, 10, 20), gmv: 60000 });
    await insertLiveOrder({ orderId: 'BTM1', skuId: 's1', studioId: 'st_furniture', timeMs: T(DAY, 10, 25), gmv: 10000, statusClass: 'tms' });
    await insertLiveOrder({ orderId: 'BTM1', skuId: 's2', studioId: 'st_furniture', timeMs: T(DAY, 10, 25), gmv: 5000, statusClass: 'tms' });
    await stopSession(RISA, backup.id, T(DAY, 10, 30));
    await stopSession(FRISYA, main.id, T(DAY, 11, 0));
    await submitViewers(FRISYA, main.id, 20, T(DAY, 11, 0));

    const hist = await getHostSessions(RISA, T(DAY, 11, 5));
    expect(hist.entries.find((e) => e.kind === 'backup' && e.id === backup.id)).toMatchObject({
      ownOrders: 1,
      ownGmv: 100000,
      ownTmsOrders: 1,
      ownTmsGmv: 15000,
    });
    expect(hist.performance).toMatchObject({ ownOrders: 1, ownGmv: 100000, ownTmsOrders: 1, ownTmsGmv: 15000 });
  });

  it('includes null-studio unlinked orders in period totals and monitoring aggregate', async () => {
    await insertLiveOrder({ orderId: 'NULL1', skuId: 's1', studioId: null, timeMs: T(DAY, 10, 0), gmv: 70000 });
    await insertLiveOrder({ orderId: 'NULL1', skuId: 's2', studioId: null, timeMs: T(DAY, 10, 0), gmv: 30000 });
    await insertLiveOrder({ orderId: 'STU1', studioId: 'st_furniture', timeMs: T(DAY, 10, 5), gmv: 20000 });

    const period = await getAdminPeriodStats('2026-12');
    expect(period.totals).toMatchObject({ unlinkedCount: 2, unlinkedGmv: 120000 });
    expect(period.byStudio.st_furniture).toMatchObject({ unlinkedCount: 1, unlinkedGmv: 20000 });

    const now = T(DAY, 11, 0);
    const report = await getReportView('2026-12', null, null, now);
    expect(report.completeness).toMatchObject({
      unlinkedOrders: period.totals.unlinkedCount,
      unlinkedGmv: period.totals.unlinkedGmv,
    });

    const mon = await getAdminMonitoring(RISA, now);
    expect(mon.studios.find((st) => st.id === 'st_furniture')?.today.unlinkedCount).toBe(1);
    expect(mon.unlinkedToday).toEqual({ count: 2, gmv: 120000 });
  });

  it('resolves concurrent same-key startSession calls to one session', async () => {
    const [a, b] = await Promise.all([
      startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 9, 0), 'race-start'),
      startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 9, 0), 'race-start'),
    ]);
    expect(a.id).toBe(b.id);
    const rows = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions');
    expect(Number(rows[0].c)).toBe(1);
  });

  it('resolves concurrent same-key continueSession calls to one continuation', async () => {
    const s = await startSession(SOFA, { studioId: 'st_elektronik', type: 'per_session' }, T(DAY, 12, 7));
    const [a, b] = await Promise.all([
      continueSession(SOFA, s.id, 5, T(DAY, 13, 0), 'race-continue'),
      continueSession(SOFA, s.id, 5, T(DAY, 13, 0), 'race-continue'),
    ]);
    expect(a.ended.id).toBe(s.id);
    expect(a.started.id).toBe(b.started.id);
    const rows = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions');
    expect(Number(rows[0].c)).toBe(2);
  });

  it('revokes auth sessions when archiving a user', async () => {
    await createAuthSession(FRISYA.id);
    await createAuthSession(FRISYA.id);
    const before = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM auth_sessions WHERE user_id = ?', [FRISYA.id]);
    expect(Number(before[0].c)).toBe(2);

    const updated = await updateUser(RISA, FRISYA.id, { active: false }, T(DAY, 9, 0));
    expect(updated).toMatchObject({ active: false, sessionsRevoked: true });

    const after = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM auth_sessions WHERE user_id = ?', [FRISYA.id]);
    expect(Number(after[0].c)).toBe(0);
  });
});
