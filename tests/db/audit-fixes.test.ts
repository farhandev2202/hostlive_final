import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuthSession, hashToken } from '@/lib/auth';
import { dbExecute, dbQuery, getPool, resetPool } from '@/lib/db';
import { applyCorrection, createMissedSession } from '@/modules/live/correction-service';
import { getHostSessions } from '@/modules/live/host-history-service';
import { continueSession, startBackup, startSession, stopSession, submitViewers } from '@/modules/live/live-service';
import { commitImport } from '@/modules/imports/import-service';
import { getHostReportDetail, getReportView } from '@/modules/reports/report-view-service';
import { createStudio, getSettingsData, updateStudio, updateUser } from '@/modules/settings/settings-service';
import { makeXlsx, orderRow, TEST_HEADERS } from '../helpers/make-xlsx';
import { resetAndSeed, setupTestDb, T, USERS, insertLiveOrder } from './helpers';

const { u_frisya: FRISYA, u_risa: RISA, u_yuli: YULI } = USERS;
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

describe('audit fixes', () => {
  it('rejects Lanjut Sesi when studio access was revoked mid-session', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'per_session' }, T(DAY, 8, 7));
    await updateStudio(RISA, 'st_furniture', { hostIds: ['u_yuli', 'u_risa'] }, T(DAY, 8, 10));
    await expect(continueSession(FRISYA, s.id, 5, T(DAY, 9, 0))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const rows = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions WHERE host_id = ?', [FRISYA.id]);
    expect(Number(rows[0].c)).toBe(1);
  });

  it('stores missed per-session slots aligned to studio open minute', async () => {
    const st = await createStudio(
      RISA,
      {
        name: 'Setengah Jam',
        openMinute: 630,
        closeMinute: 1320,
        perSessionMinutes: 60,
        earlyToleranceMin: 10,
        lateToleranceMin: 15,
        allowPerSession: true,
        allowFulltime: true,
        hostIds: [FRISYA.id],
      },
      T(DAY, 8, 0),
    );
    const detail = await createMissedSession(
      RISA,
      { studioId: st.id, hostId: FRISYA.id, type: 'per_session', actualStartMs: T(DAY, 11, 35), actualEndMs: T(DAY, 12, 5), viewers: 5, reason: 'lupa' },
      T(DAY, 12, 10),
    );
    expect(detail.session.slotStartMinute).toBe(690);
    expect(detail.session.targetEndMs).toBe(T(DAY, 12, 30));
  });

  it('rejects a missed session whose type is disabled for the studio', async () => {
    const st = await createStudio(
      RISA,
      { name: 'Per Sesi Saja', openMinute: 600, closeMinute: 1200, perSessionMinutes: 60, earlyToleranceMin: 10, lateToleranceMin: 15, allowPerSession: true, allowFulltime: false, hostIds: [FRISYA.id] },
      T(DAY, 8, 0),
    );
    await expect(
      createMissedSession(RISA, { studioId: st.id, hostId: FRISYA.id, type: 'fulltime', actualStartMs: T(DAY, 9, 5), actualEndMs: T(DAY, 10, 0), viewers: 5, reason: 'lupa' }, T(DAY, 11, 0)),
    ).rejects.toMatchObject({ code: 'TYPE_NOT_ALLOWED' });
    const rows = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions');
    expect(Number(rows[0].c)).toBe(0);
  });

  it('converts Fulltime to Per Sesi at a valid aligned slot', async () => {
    const st = await createStudio(
      RISA,
      {
        name: 'Sembilan Puluh',
        openMinute: 600,
        closeMinute: 1320,
        perSessionMinutes: 90,
        earlyToleranceMin: 10,
        lateToleranceMin: 15,
        allowPerSession: true,
        allowFulltime: true,
        hostIds: [FRISYA.id],
      },
      T(DAY, 9, 0),
    );
    const s = await startSession(FRISYA, { studioId: st.id, type: 'fulltime' }, T(DAY, 11, 35));
    const fixed = await applyCorrection(RISA, s.id, { type: 'per_session' }, 'Koreksi tipe', s.version, T(DAY, 12, 0));
    expect(fixed.session.slotStartMinute).toBe(690);
    expect(fixed.session.targetEndMs).toBe(T(DAY, 13, 0));
  });

  it('does not double count parent orders when a host backs up the same session twice', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    const b1 = await startBackup(RISA, main.id, T(DAY, 8, 10));
    await insertLiveOrder({ orderId: 'B1', studioId: 'st_furniture', timeMs: T(DAY, 8, 15), gmv: 40000 });
    await stopSession(RISA, b1.id, T(DAY, 8, 20));
    const b2 = await startBackup(RISA, main.id, T(DAY, 8, 30));
    await insertLiveOrder({ orderId: 'B2', studioId: 'st_furniture', timeMs: T(DAY, 8, 35), gmv: 60000 });
    await stopSession(RISA, b2.id, T(DAY, 8, 40));
    await stopSession(FRISYA, main.id, T(DAY, 9, 0));
    await submitViewers(FRISYA, main.id, 10, T(DAY, 9, 0));

    const hist = await getHostSessions(RISA, T(DAY, 9, 5));
    const backups = hist.entries.filter((e) => e.kind === 'backup');
    expect(backups.find((e) => e.id === b1.id)).toMatchObject({ ownGmv: 40000, ownOrders: 1 });
    expect(backups.find((e) => e.id === b2.id)).toMatchObject({ ownGmv: 60000, ownOrders: 1 });
    expect(hist.performance.ownGmv).toBe(100000);

    const detail = await getHostReportDetail('2026-12', RISA.id, null, T(DAY, 9, 5));
    expect(detail.sessions.find((x) => x.id === b1.id)).toMatchObject({ ownGmv: 40000, ownClosing: 1 });
    expect(detail.sessions.find((x) => x.id === b2.id)).toMatchObject({ ownGmv: 60000, ownClosing: 1 });
  });

  it('keeps archived hosts in the monthly report used for the final snapshot', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    await insertLiveOrder({ orderId: 'ARCH1', studioId: 'st_furniture', timeMs: T(DAY, 8, 30), gmv: 100000 });
    await stopSession(FRISYA, s.id, T(DAY, 9, 0));
    await submitViewers(FRISYA, s.id, 5, T(DAY, 9, 0));
    await updateUser(RISA, FRISYA.id, { active: false }, T(DAY, 9, 5));

    const report = await getReportView('2026-12', null, null, T(DAY, 9, 10));
    const host = report.hosts.find((h) => h.hostId === FRISYA.id);
    expect(host).toBeTruthy();
    expect(host).toMatchObject({ hostName: 'Frisya', sessionsDone: 1, gmv: 100000 });
  });

  it('returns all product rows beyond the old 100 row cap', async () => {
    for (let i = 0; i < 101; i += 1) {
      await dbExecute(
        getPool(),
        `INSERT INTO orders (order_id, sku_id, product_id, product_name, shop_name, content_type, status_raw, status_class, gmv, order_time_ms, order_time_raw, studio_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Toko', 'LIVE', 'Sudah dibayar', 'paid', 1000, ?, 'raw', 'st_furniture', 0, 0)`,
        [`P${i}`, `S${i}`, `PR${i}`, `Product ${i}`, T(DAY, 8, 0) + i * 1000],
      );
    }
    const view = await getReportView('2026-12', 'st_furniture', null, T(DAY, 9, 0));
    expect(view.products).toHaveLength(101);
  });

  it('splits live duration at the WIB month boundary', async () => {
    const st = await createStudio(
      RISA,
      {
        name: 'Midnight',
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
    await insertLiveOrder({ orderId: 'AUG1', studioId: st.id, timeMs: T('2026-08-01', 0, 10), gmv: 100000 });
    await stopSession(FRISYA, s.id, T('2026-08-01', 0, 30));
    await submitViewers(FRISYA, s.id, 5, T('2026-08-01', 0, 30));

    const jul = await getReportView('2026-07', null, null, T('2026-08-01', 1, 0));
    const aug = await getReportView('2026-08', null, null, T('2026-08-01', 1, 0));
    expect(jul.indicators.durationMs).toBe(10 * 60000);
    expect(aug.indicators.durationMs).toBe(30 * 60000);
    expect(aug.indicators.totalGmv).toBe(100000);
    const julDetail = await getHostReportDetail('2026-07', FRISYA.id, null, T('2026-08-01', 1, 0));
    expect(julDetail.sessions.find((x) => x.id === s.id)?.effectiveMs).toBe(10 * 60000);
    const augDetail = await getHostReportDetail('2026-08', FRISYA.id, null, T('2026-08-01', 1, 0));
    const augSession = augDetail.sessions.find((x) => x.id === s.id);
    expect(augSession).toMatchObject({ effectiveMs: 30 * 60000, ownGmv: 100000, ownClosing: 1 });
  });

  it('reports the same studio session count with and without a host filter', async () => {
    await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    const all = await getReportView('2026-12', null, null, T(DAY, 8, 30));
    expect(all.studios.find((x) => x.studioId === 'st_furniture')?.sessions).toBe(1);
    const byHost = await getReportView('2026-12', null, FRISYA.id, T(DAY, 8, 30));
    expect(byHost.studios.find((x) => x.studioId === 'st_furniture')?.sessions).toBe(1);
  });

  it('serialises imports with a month finalisation in flight', async () => {
    const month = '2027-05';
    const conn = await getPool().getConnection();
    await conn.beginTransaction();
    await conn.query(`INSERT INTO monthly_reports (month, status) VALUES (?, 'final')`, [month]);
    const file = makeXlsx([TEST_HEADERS, orderRow({ 'ID pesanan': 'RACE1', 'ID SKU': 'S1', 'Tanggal pesanan': '10/05/2027 08:30:00' })]);
    const pending = commitImport(RISA, file, 'race.xlsx', 'st_furniture', false, T('2027-05-11', 12, 0));
    await new Promise((resolve) => setTimeout(resolve, 250));
    await conn.commit();
    conn.release();
    await expect(pending).rejects.toMatchObject({ code: expect.stringMatching(/MONTH_FINAL|IMPORT_INVALID/) });
    const rows = await dbQuery<{ c: number }>(getPool(), `SELECT COUNT(*) AS c FROM orders WHERE order_id = 'RACE1'`);
    expect(Number(rows[0].c)).toBe(0);
  });

  it('prunes expired auth sessions and old idempotency keys', async () => {
    const expired = hashToken('expired-token');
    await dbExecute(getPool(), 'INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 0, 1)', [expired, FRISYA.id]);
    await createAuthSession(FRISYA.id);
    const authRows = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM auth_sessions WHERE token_hash = ?', [expired]);
    expect(Number(authRows[0].c)).toBe(0);

    await dbExecute(
      getPool(),
      `INSERT INTO idempotency_keys (key_hash, user_id, action, response_json, created_at) VALUES ('oldkey', ?, 'x', '{}', 0)`,
      [FRISYA.id],
    );
    await startSession(YULI, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0), 'fresh-key');
    const idemRows = await dbQuery<{ c: number }>(getPool(), `SELECT COUNT(*) AS c FROM idempotency_keys WHERE key_hash = 'oldkey'`);
    expect(Number(idemRows[0].c)).toBe(0);
  });

  it('paginates audit logs newest first and clamps an out-of-range page', async () => {
    for (let i = 0; i < 45; i += 1) {
      await dbExecute(
        getPool(),
        `INSERT INTO audit_logs (actor_id, actor_name, action, entity, entity_id, detail_json, created_at) VALUES ('u_risa', 'Risa', 'test.event', 'test', ?, NULL, ?)`,
        [String(i), 1000 + i],
      );
    }
    const page1 = await getSettingsData('2026-12', T(DAY, 9, 0), 1);
    expect(page1.auditTotal).toBe(45);
    expect(page1.auditPages).toBe(3);
    expect(page1.auditPage).toBe(1);
    expect(page1.audits).toHaveLength(20);
    expect(page1.audits[0].entityId).toBe('44');

    const page2 = await getSettingsData('2026-12', T(DAY, 9, 0), 2);
    expect(page2.auditPage).toBe(2);
    expect(page2.audits).toHaveLength(20);
    expect(page2.audits[0].entityId).toBe('24');

    const last = await getSettingsData('2026-12', T(DAY, 9, 0), 99);
    expect(last.auditPage).toBe(3);
    expect(last.audits).toHaveLength(5);
    expect(last.audits[4].entityId).toBe('0');
  });

  it('Stop Live does not wait for a studio row lock held elsewhere', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 0));
    const conn = await getPool().getConnection();
    await conn.beginTransaction();
    await conn.query('SELECT id FROM studios WHERE id = ? FOR UPDATE', ['st_furniture']);
    const pending = stopSession(FRISYA, s.id, T(DAY, 8, 30));
    const result = await Promise.race([pending, new Promise<string>((resolve) => setTimeout(() => resolve('timeout'), 1000))]);
    await conn.rollback();
    conn.release();
    expect(result).not.toBe('timeout');
    expect((result as { status: string }).status).toBe('awaiting_viewers');
  });
});
