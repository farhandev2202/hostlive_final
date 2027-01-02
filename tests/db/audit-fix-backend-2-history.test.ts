import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, getPool, resetPool } from '@/lib/db';
import { getHostSessions } from '@/modules/live/host-history-service';
import { insertLiveOrder, resetAndSeed, setupTestDb, T, USERS } from './helpers';

const { u_frisya: FRISYA, u_risa: RISA, u_sofa: SOFA } = USERS;
const HOUR = 3600000;

beforeAll(async () => {
  await setupTestDb();
});
beforeEach(async () => {
  await resetAndSeed();
});
afterAll(async () => {
  await resetPool();
});

async function insertSession(input: {
  studioId: string;
  hostId: string;
  type?: 'per_session' | 'fulltime' | 'backup';
  parentId?: number | null;
  businessDate?: string;
  startMs: number;
  endMs: number | null;
  status?: 'running' | 'awaiting_viewers' | 'done';
  viewers?: number | null;
  verified?: boolean;
}): Promise<number> {
  const res = await dbExecute(
    getPool(),
    `INSERT INTO live_sessions (studio_id, host_id, type, parent_session_id, business_date, actual_start_ms, actual_end_ms,
       status, viewers, verified, source, version, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', 1, ?, 0, 0)`,
    [
      input.studioId,
      input.hostId,
      input.type ?? 'fulltime',
      input.parentId ?? null,
      input.businessDate ?? '2026-12-01',
      input.startMs,
      input.endMs,
      input.status ?? 'done',
      input.viewers ?? null,
      (input.verified ?? true) ? 1 : 0,
      input.hostId,
    ],
  );
  return Number(res.insertId);
}

async function insertOrder(input: {
  orderId: string;
  skuId?: string;
  sessionId: number;
  hostId: string;
  timeMs: number;
  gmv: number;
  statusClass?: 'paid' | 'pending' | 'review' | 'tms';
}) {
  await insertLiveOrder({
    orderId: input.orderId,
    skuId: input.skuId ?? `${input.orderId}-s1`,
    studioId: 'st_furniture',
    timeMs: input.timeMs,
    gmv: input.gmv,
    statusClass: input.statusClass ?? 'paid',
  });
  await dbExecute(getPool(), 'UPDATE orders SET session_id = ?, actual_host_id = ? WHERE order_id = ?', [
    input.sessionId,
    input.hostId,
    input.orderId,
  ]);
}

describe('host history paging and performa summary', () => {
  it('pages sessions in SQL, keeps performance/byStudio accurate across pages, and preserves TMS/multi-SKU counting', async () => {
    const base = T('2026-12-01', 0, 0);
    const sessionIds: number[] = [];
    for (let i = 0; i < 30; i += 1) {
      const id = await insertSession({
        studioId: i % 2 === 0 ? 'st_furniture' : 'st_elektronik',
        hostId: FRISYA.id,
        startMs: base + i * 2 * HOUR,
        endMs: base + i * 2 * HOUR + HOUR,
        viewers: i,
      });
      sessionIds.push(id);
      if (i < 29) {
        await insertOrder({
          orderId: `P${String(i).padStart(2, '0')}`,
          sessionId: id,
          hostId: FRISYA.id,
          timeMs: base + i * 2 * HOUR + 10 * 60000,
          gmv: 1000,
        });
      }
    }

    // Multi-SKU paid + TMS orders on the newest session.
    const newestId = sessionIds[29];
    const newestStart = base + 29 * 2 * HOUR;
    await insertOrder({ orderId: 'MULTI', skuId: 'MS1', sessionId: newestId, hostId: FRISYA.id, timeMs: newestStart + 5 * 60000, gmv: 100000 });
    await insertOrder({ orderId: 'MULTI', skuId: 'MS2', sessionId: newestId, hostId: FRISYA.id, timeMs: newestStart + 5 * 60000, gmv: 50000 });
    await insertOrder({ orderId: 'TMS1', skuId: 'TS1', sessionId: newestId, hostId: FRISYA.id, timeMs: newestStart + 8 * 60000, gmv: 30000, statusClass: 'tms' });
    await insertOrder({ orderId: 'TMS1', skuId: 'TS2', sessionId: newestId, hostId: FRISYA.id, timeMs: newestStart + 8 * 60000, gmv: 20000, statusClass: 'tms' });

    // Completed backup by Risa covers 15 minutes of Frisya's oldest main session.
    await insertSession({
      studioId: 'st_furniture',
      hostId: RISA.id,
      type: 'backup',
      parentId: sessionIds[0],
      startMs: base + 15 * 60000,
      endMs: base + 30 * 60000,
    });

    const now = base + 100 * HOUR;
    const page1 = await getHostSessions(FRISYA, now, 1);
    const page2 = await getHostSessions(FRISYA, now, 2);
    const performa = await getHostSessions(FRISYA, now, 0);

    expect(page1).toMatchObject({ page: 1, pages: 2, total: 30 });
    expect(page1.entries).toHaveLength(25);
    expect(page1.entries.map((e) => e.id)).toEqual(sessionIds.slice(5).reverse());

    expect(page2).toMatchObject({ page: 2, pages: 2, total: 30 });
    expect(page2.entries).toHaveLength(5);
    expect(page2.entries.map((e) => e.id)).toEqual(sessionIds.slice(0, 5).reverse());

    const newest = page1.entries[0];
    expect(newest).toMatchObject({
      id: newestId,
      ownOrders: 1,
      ownGmv: 150000,
      ownTmsOrders: 1,
      ownTmsGmv: 50000,
    });

    const expectedPerformance = {
      ownGmv: 29000 + 150000,
      ownOrders: 29 + 1,
      ownTmsGmv: 50000,
      ownTmsOrders: 1,
      mainMs: 29 * HOUR + 45 * 60000,
      backupMs: 0,
      viewers: 435,
      sessionsDone: 30,
      sessionsTotal: 30,
    };
    expect(page1.performance).toEqual(expectedPerformance);
    expect(page2.performance).toEqual(expectedPerformance);
    expect(performa.performance).toEqual(expectedPerformance);

    const expectedByStudio = [
      {
        studioId: 'st_elektronik',
        studioName: 'Elektronik',
        mainMs: 15 * HOUR,
        backupMs: 0,
        gmv: 14 * 1000 + 150000,
        orders: 15,
        tmsGmv: 50000,
        tmsOrders: 1,
        sessions: 15,
      },
      {
        studioId: 'st_furniture',
        studioName: 'Furniture',
        mainMs: 14 * HOUR + 45 * 60000,
        backupMs: 0,
        gmv: 15 * 1000,
        orders: 15,
        tmsGmv: 0,
        tmsOrders: 0,
        sessions: 15,
      },
    ];
    expect(page1.byStudio).toEqual(expectedByStudio);
    expect(page2.byStudio).toEqual(expectedByStudio);
    expect(performa.byStudio).toEqual(expectedByStudio);

    expect(performa).toMatchObject({ page: 0, pages: 2, total: 30 });
    expect(performa.entries).toEqual([]);
  });

  it('aggregates backup entries for hosts backing up someone else without double counting or dropping TMS/multi-SKU orders', async () => {
    const main = await insertSession({
      studioId: 'st_elektronik',
      hostId: SOFA.id,
      businessDate: '2026-12-10',
      startMs: T('2026-12-10', 10, 0),
      endMs: T('2026-12-10', 11, 0),
      viewers: 10,
    });
    const backup = await insertSession({
      studioId: 'st_elektronik',
      hostId: FRISYA.id,
      type: 'backup',
      parentId: main,
      businessDate: '2026-12-10',
      startMs: T('2026-12-10', 10, 15),
      endMs: T('2026-12-10', 10, 30),
    });

    // Inside Frisya's backup: multi-SKU paid + TMS orders attributed to Frisya.
    await insertOrder({ orderId: 'BMS', skuId: 'S1', sessionId: main, hostId: FRISYA.id, timeMs: T('2026-12-10', 10, 20), gmv: 40000 });
    await insertOrder({ orderId: 'BMS', skuId: 'S2', sessionId: main, hostId: FRISYA.id, timeMs: T('2026-12-10', 10, 20), gmv: 60000 });
    await insertOrder({ orderId: 'BTMS', skuId: 'S1', sessionId: main, hostId: FRISYA.id, timeMs: T('2026-12-10', 10, 25), gmv: 10000, statusClass: 'tms' });
    await insertOrder({ orderId: 'BTMS', skuId: 'S2', sessionId: main, hostId: FRISYA.id, timeMs: T('2026-12-10', 10, 25), gmv: 5000, statusClass: 'tms' });
    // Outside Frisya's backup or attributed to the main host: must not count for Frisya.
    await insertOrder({ orderId: 'OUTSIDE', sessionId: main, hostId: FRISYA.id, timeMs: T('2026-12-10', 10, 31), gmv: 999000 });
    await insertOrder({ orderId: 'SOFA', sessionId: main, hostId: SOFA.id, timeMs: T('2026-12-10', 10, 20), gmv: 777000 });

    const now = T('2026-12-10', 11, 5);
    const hist = await getHostSessions(FRISYA, now, 1);
    expect(hist).toMatchObject({ page: 1, pages: 1, total: 1 });
    expect(hist.entries).toHaveLength(1);
    expect(hist.entries[0]).toMatchObject({
      key: `backup-${backup}`,
      kind: 'backup',
      id: backup,
      studioId: 'st_elektronik',
      parentSessionId: main,
      parentHostName: 'Sofa',
      backupMs: 15 * 60000,
      ownOrders: 1,
      ownGmv: 100000,
      ownTmsOrders: 1,
      ownTmsGmv: 15000,
    });
    expect(hist.performance).toMatchObject({
      ownGmv: 100000,
      ownOrders: 1,
      ownTmsGmv: 15000,
      ownTmsOrders: 1,
      mainMs: 0,
      backupMs: 15 * 60000,
      viewers: 0,
      sessionsDone: 0,
      sessionsTotal: 0,
    });
    expect(hist.byStudio).toEqual([
      {
        studioId: 'st_elektronik',
        studioName: 'Elektronik',
        mainMs: 0,
        backupMs: 15 * 60000,
        gmv: 100000,
        orders: 1,
        tmsGmv: 15000,
        tmsOrders: 1,
        sessions: 0,
      },
    ]);

    const performa = await getHostSessions(FRISYA, now, 0);
    expect(performa.entries).toEqual([]);
    expect(performa.performance).toEqual(hist.performance);
    expect(performa.byStudio).toEqual(hist.byStudio);
  });
});
