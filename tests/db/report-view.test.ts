import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetPool } from '@/lib/db';
import { setupTestDb, resetAndSeed, USERS, T, insertLiveOrder } from './helpers';
import { startSession, stopSession, submitViewers, startBackup } from '@/modules/live/live-service';
import { saveHostTargets } from '@/modules/settings/settings-service';
import { getHostReportDetail, getReportView } from '@/modules/reports/report-view-service';

const { u_frisya: FRISYA, u_risa: RISA } = USERS;
const DAY = '2026-12-10';
const NOW = T('2026-12-11', 9, 0);

beforeAll(async () => {
  await setupTestDb();
});
beforeEach(async () => {
  await resetAndSeed();
});
afterAll(async () => {
  await resetPool();
});

async function seedScenario() {
  await saveHostTargets(
    RISA,
    '2026-12',
    [
      { hostId: 'u_frisya', targetGmv: 500000 },
      { hostId: 'u_risa', targetGmv: 200000 },
    ],
    T(DAY, 7, 0),
  );
  const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
  const backup = await startBackup(RISA, main.id, T(DAY, 8, 25));
  await stopSession(RISA, backup.id, T(DAY, 8, 35));
  await insertLiveOrder({ orderId: 'UNL', studioId: 'st_furniture', timeMs: T(DAY, 7, 50), gmv: 30000 });
  await insertLiveOrder({ orderId: 'FRI', studioId: 'st_furniture', timeMs: T(DAY, 8, 10), gmv: 100000 });
  await insertLiveOrder({ orderId: 'RIS', studioId: 'st_furniture', timeMs: T(DAY, 8, 30), gmv: 50000 });
  await insertLiveOrder({ orderId: 'TMS', studioId: 'st_furniture', timeMs: T(DAY, 8, 40), gmv: 20000, statusClass: 'tms' });
  await stopSession(FRISYA, main.id, T(DAY, 9, 0));
  await submitViewers(FRISYA, main.id, 30, T(DAY, 9, 0));
  return main.id;
}

describe('report page data (view + host detail)', () => {
  it('builds indicators, host rows, studio rows, daily recap, heatmap, products/shops and completeness', async () => {
    await seedScenario();
    const view = await getReportView('2026-12', null, null, NOW);

    // 30000 unlinked + 100000 Frisya + 50000 Risa; TMS excluded.
    expect(view.indicators).toMatchObject({ totalGmv: 180000, totalClosing: 3, durationMs: 50 * 60000 });
    expect(view.indicators.gmvPerHour).toBeCloseTo(216000, 0);

    const frisya = view.hosts.find((h) => h.hostId === 'u_frisya')!;
    expect(frisya).toMatchObject({
      sessionsDone: 1,
      fulltimeSessions: 1,
      perSessionSessions: 0,
      mainMs: 50 * 60000,
      backupMs: 0,
      totalMs: 50 * 60000,
      viewers: 30,
      closing: 1,
      gmv: 100000,
      tmsGmv: 20000,
      grossGmv: 120000,
      cancellations: 1,
      targetGmv: 500000,
      achievementPct: 20,
    });
    const risa = view.hosts.find((h) => h.hostId === 'u_risa')!;
    expect(risa).toMatchObject({ mainMs: 0, backupMs: 10 * 60000, totalMs: 10 * 60000, closing: 1, gmv: 50000, targetGmv: 200000, achievementPct: 25 });
    expect(risa.gmvPerHour).toBeCloseTo(300000, 0);

    const furniture = view.studios.find((s) => s.studioId === 'st_furniture')!;
    expect(furniture).toMatchObject({ sessions: 1, sessionsDone: 1, durMs: 50 * 60000, viewers: 30, closing: 3, gmv: 180000, peakHour: 8, bestHostName: 'Frisya' });
    expect(furniture.gmvPerHour).toBeCloseTo(216000, 0);

    const day = view.daily.find((d) => d.date === DAY)!;
    expect(day).toMatchObject({ activeHosts: 2, sessions: 1, durationMs: 50 * 60000, viewers: 30, closing: 3, gmv: 180000 });
    expect(day.hosts).toHaveLength(2);
    const sd = view.studioDaily.find((s) => s.date === DAY && s.studioId === 'st_furniture')!;
    expect(sd).toMatchObject({ gmv: 180000, closing: 3 });

    // 2026-12-10 is a Thursday (weekday 4). TMS in hour 8 is excluded: 100k + 50k.
    const h8 = view.heatmap.find((c) => c.studioId === 'st_furniture' && c.weekday === 4 && c.hour === 8)!;
    expect(h8).toMatchObject({ gmv: 150000, closing: 2 });
    const h7 = view.heatmap.find((c) => c.studioId === 'st_furniture' && c.weekday === 4 && c.hour === 7)!;
    expect(h7).toMatchObject({ gmv: 30000, closing: 1 });

    expect(view.products).toHaveLength(1);
    expect(view.products[0]).toMatchObject({ closing: 3, unitsSold: 3, gmv: 180000 });
    expect(view.shops).toHaveLength(1);
    expect(view.shops[0]).toMatchObject({ products: 1, closing: 3, gmv: 180000 });
    expect(view.hostProducts).toHaveLength(2);
    expect(view.hostProducts.find((h) => h.hostId === 'u_frisya')).toMatchObject({
      hostName: 'Frisya',
      productId: 'p1',
      productName: 'Produk Uji',
      shopName: 'toko uji',
      closing: 1,
      unitsSold: 1,
      refund: 0,
      gmv: 100000,
    });
    expect(view.hostProducts.find((h) => h.hostId === 'u_risa')).toMatchObject({ hostName: 'Risa', closing: 1, gmv: 50000 });

    expect(view.completeness).toMatchObject({ unlinkedOrders: 1, unlinkedGmv: 30000, unverifiedSessions: 1, openSessions: 0 });
    expect(view.finalBlockers.some((b) => b.includes('belum diverifikasi'))).toBe(true);
    expect(view.finalBlockers.some((b) => b.includes('belum terhubung'))).toBe(true);
    expect(view.canFinalize).toBe(false);
  });

  it('filters the view by studio and by host', async () => {
    await seedScenario();
    const el = await getReportView('2026-12', 'st_elektronik', null, NOW);
    expect(el.indicators).toMatchObject({ totalGmv: 0, totalClosing: 0, durationMs: 0 });
    expect(el.products).toEqual([]);
    expect(el.hostProducts).toEqual([]);
    expect(el.studios.map((s) => s.studioId)).toEqual(['st_elektronik']);
    // Completeness is month-wide, not affected by tab filters.
    expect(el.completeness.unlinkedOrders).toBe(1);

    const risa = await getReportView('2026-12', null, 'u_risa', NOW);
    expect(risa.indicators).toMatchObject({ totalGmv: 50000, totalClosing: 1, durationMs: 10 * 60000 });
    expect(risa.hosts.map((h) => h.hostId)).toEqual(['u_risa']);
    expect(risa.products[0]).toMatchObject({ gmv: 50000, closing: 1 });
    expect(risa.hostProducts).toHaveLength(1);
    expect(risa.hostProducts[0]).toMatchObject({ hostId: 'u_risa', gmv: 50000, closing: 1 });
    const day = risa.daily.find((d) => d.date === DAY)!;
    expect(day).toMatchObject({ activeHosts: 1, sessions: 0, durationMs: 10 * 60000, viewers: 0, closing: 1, gmv: 50000 });
    const furniture = risa.studios.find((s) => s.studioId === 'st_furniture')!;
    expect(furniture).toMatchObject({ sessionsDone: 0, durMs: 10 * 60000, closing: 1, gmv: 50000, bestHostName: 'Risa' });
    expect(risa.heatmap.every((c) => c.gmv <= 50000)).toBe(true);
  });

  it('returns host detail for the drawer: targets, metrics, sessions, orders and daily chart', async () => {
    const mainId = await seedScenario();

    const risa = await getHostReportDetail('2026-12', 'u_risa', null, NOW);
    expect(risa.host).toMatchObject({ id: 'u_risa', name: 'Risa', role: 'admin' });
    expect(risa.target).toMatchObject({ targetGmv: 200000, achievedGmv: 50000, achievementPct: 25 });
    expect(risa.metrics).toMatchObject({
      mainMs: 0,
      backupMs: 10 * 60000,
      totalMs: 10 * 60000,
      viewers: 0,
      closing: 1,
      gmvValid: 50000,
      gmvGross: 50000,
      cancellations: 0,
      perSessionSessions: 0,
      fulltimeSessions: 0,
    });
    expect(risa.metrics.gmvPerHour).toBeCloseTo(300000, 0);
    expect(risa.metrics.closingPerHour).toBeCloseTo(6, 0);
    expect(risa.sessions).toHaveLength(1);
    expect(risa.sessions[0]).toMatchObject({ type: 'backup', backupMs: 10 * 60000, ownGmv: 50000, ownClosing: 1 });
    expect(risa.daily.find((d) => d.date === DAY)).toMatchObject({ gmv: 50000, closing: 1 });

    const frisya = await getHostReportDetail('2026-12', 'u_frisya', null, NOW);
    expect(frisya.target).toMatchObject({ targetGmv: 500000, achievedGmv: 100000, achievementPct: 20 });
    expect(frisya.metrics).toMatchObject({
      mainMs: 50 * 60000,
      backupMs: 0,
      totalMs: 50 * 60000,
      viewers: 30,
      closing: 1,
      gmvValid: 100000,
      gmvGross: 120000,
      cancellations: 1,
      fulltimeSessions: 1,
    });
    expect(frisya.sessions).toHaveLength(1);
    expect(frisya.sessions[0]).toMatchObject({ id: mainId, type: 'fulltime', effectiveMs: 50 * 60000, backupMs: 10 * 60000, ownGmv: 100000 });
    expect(frisya.orders).toHaveLength(1);
    expect(frisya.orders[0]).toMatchObject({ orderId: 'FRI', gmv: 100000 });
  });
});
