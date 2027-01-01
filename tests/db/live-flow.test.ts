import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, dbQuery, getPool, resetPool, withTransaction } from '@/lib/db';
import { setupTestDb, resetAndSeed, USERS, T, insertLiveOrder } from './helpers';
import {
  startSession,
  stopSession,
  submitViewers,
  continueSession,
  startBackup,
  endBackup,
  getSessionDetail,
  getHostHome,
  getReviews,
} from '@/modules/live/live-service';
import { previewCorrection, applyCorrection, createMissedSession, deleteSession } from '@/modules/live/correction-service';
import { reattributeRange } from '@/modules/orders/attribution-service';
import { getHostSessions } from '@/modules/live/host-history-service';

const { u_frisya: FRISYA, u_yuli: YULI, u_risa: RISA, u_sofa: SOFA, u_zahra: ZAHRA } = USERS;
const DAY = '2026-12-23';

beforeAll(async () => {
  await setupTestDb();
});
beforeEach(async () => {
  await resetAndSeed();
});
afterAll(async () => {
  await resetPool();
});

async function finish(host: typeof FRISYA, id: number, endMs: number, viewers: number) {
  await stopSession(host, id, endMs);
  return submitViewers(host, id, viewers, endMs);
}

describe('live sessions against MySQL', () => {
  it('U02: server rejects a host without studio access even on a direct call', async () => {
    await expect(startSession(SOFA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 9, 0))).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    const rows = await dbQuery(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions');
    expect(Number(rows[0].c)).toBe(0);
  });

  it('U01/U03: Risa covers Furniture and two simultaneous starts create only one session', async () => {
    const results = await Promise.allSettled([
      startSession(FRISYA, { studioId: 'st_furniture', type: 'per_session' }, T(DAY, 8, 0)),
      startSession(YULI, { studioId: 'st_furniture', type: 'per_session' }, T(DAY, 8, 0)),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(['STUDIO_BUSY', 'SLOT_TAKEN']).toContain(failed[0].reason.code);
    const rows = await dbQuery(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions');
    expect(Number(rows[0].c)).toBe(1);
    // free the studio, then Risa covers without any schedule change
    const first = (ok[0] as PromiseFulfilledResult<{ id: number; hostId: string }>).value;
    const host = first.hostId === 'u_frisya' ? FRISYA : YULI;
    await finish(host, first.id, T(DAY, 8, 30), 3);
    const cover = await startSession(RISA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 31));
    expect(cover.hostId).toBe('u_risa');
    const detail = await finish(RISA, cover.id, T(DAY, 9, 0), 9);
    expect(detail.status).toBe('done');
    expect(detail.verified).toBe(false);
  });

  it('U04: Risa cannot open sessions on two studios at once', async () => {
    await startSession(RISA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 9, 0));
    await expect(startSession(RISA, { studioId: 'st_elektronik', type: 'fulltime' }, T(DAY, 9, 0))).rejects.toMatchObject({ code: 'HOST_HAS_OPEN_SESSION' });
  });

  it('U05: start 12.07 stop 13.02 keeps target 13.00 and actual 55 minutes', async () => {
    const s = await startSession(SOFA, { studioId: 'st_elektronik', type: 'per_session' }, T(DAY, 12, 7));
    expect(s.slotStartMinute).toBe(720);
    expect(s.targetEndMs).toBe(T(DAY, 13, 0));
    const done = await finish(SOFA, s.id, T(DAY, 13, 2), 0);
    expect(done.status).toBe('done');
    expect(done.viewers).toBe(0);
    const detail = await getSessionDetail(s.id, T(DAY, 13, 5));
    expect(detail.duration.grossMs).toBe(55 * 60000);
  });

  it('U06: 12.15.00 is accepted and 12.15.01 is rejected for slot 12.00', async () => {
    const s = await startSession(SOFA, { studioId: 'st_elektronik', type: 'per_session' }, T('2026-12-23', 12, 15, 0));
    expect(s.slotStartMinute).toBe(720);
    await stopSession(SOFA, s.id, T('2026-12-23', 12, 20));
    await expect(startSession(ZAHRA, { studioId: 'st_elektronik', type: 'per_session' }, T('2026-12-24', 12, 15, 1))).rejects.toMatchObject({
      code: 'SLOT_UNAVAILABLE',
    });
  });

  it('U07: Fulltime 08.13–11.47 is one 214-minute session with one viewers input', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 13));
    expect(s.slotStartMinute).toBeNull();
    const done = await finish(FRISYA, s.id, T(DAY, 11, 47), 25);
    expect(done.viewers).toBe(25);
    const detail = await getSessionDetail(s.id, T(DAY, 12, 0));
    expect(detail.duration.grossMs).toBe(214 * 60000);
    const rows = await dbQuery(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions');
    expect(Number(rows[0].c)).toBe(1);
  });

  it('U08: continue at 13.00 closes old and opens next slot with no gap; order 13.00 lands in second', async () => {
    const s = await startSession(SOFA, { studioId: 'st_elektronik', type: 'per_session' }, T(DAY, 12, 7));
    await insertLiveOrder({ orderId: 'A1', studioId: 'st_elektronik', timeMs: T(DAY, 12, 59), gmv: 100000 });
    await insertLiveOrder({ orderId: 'B1', studioId: 'st_elektronik', timeMs: T(DAY, 13, 0), gmv: 200000 });
    const transition = T(DAY, 13, 0);
    const res = await continueSession(SOFA, s.id, 5, transition);
    expect(res.ended.actualEndMs).toBe(transition);
    expect(res.ended.status).toBe('done');
    expect(res.ended.viewers).toBe(5);
    expect(res.started.actualStartMs).toBe(transition);
    expect(res.started.slotStartMinute).toBe(780);
    expect(res.started.targetEndMs).toBe(T(DAY, 14, 0));
    expect(res.started.status).toBe('running');
    // second session finishes -> order at 13.00 belongs to second
    await finish(SOFA, res.started.id, T(DAY, 14, 0), 10);
    const rows = await dbQuery<{ order_id: string; session_id: number }>(getPool(), `SELECT order_id, session_id FROM orders ORDER BY order_id`);
    expect(Number(rows.find((r) => r.order_id === 'A1')?.session_id)).toBe(s.id);
    expect(Number(rows.find((r) => r.order_id === 'B1')?.session_id)).toBe(res.started.id);
  });

  it('U09: stopped host frees studio for the next host but must submit viewers before starting again', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'per_session' }, T(DAY, 8, 0));
    const stopped = await stopSession(FRISYA, s.id, T(DAY, 8, 30));
    expect(stopped.status).toBe('awaiting_viewers');
    const yuli = await startSession(YULI, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 8, 31));
    expect(yuli.status).toBe('running');
    await expect(startSession(FRISYA, { studioId: 'st_furniture', type: 'per_session' }, T(DAY, 10, 50))).rejects.toMatchObject({
      code: 'HOST_HAS_OPEN_SESSION',
    });
    await submitViewers(FRISYA, s.id, 4, T(DAY, 8, 40));
    const home = await getHostHome(FRISYA, T(DAY, 8, 41));
    expect(home.activeSession).toBeNull();
    const rows = await dbQuery(getPool(), `SELECT COUNT(*) AS c FROM live_sessions WHERE host_id = 'u_frisya' AND status IN ('running','awaiting_viewers')`);
    expect(Number(rows[0].c)).toBe(0);
  });

  it('U10/U11: backup 15 minutes in 60 gives 45 main + 15 backup, blocks parent stop, attributes backup orders', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 10, 0));
    const backup = await startBackup(RISA, main.id, T(DAY, 10, 15));
    expect(backup.type).toBe('backup');
    expect(backup.parentSessionId).toBe(main.id);
    await expect(startBackup(YULI, main.id, T(DAY, 10, 20))).rejects.toMatchObject({ code: 'BACKUP_ALREADY_ACTIVE' });
    await expect(stopSession(FRISYA, main.id, T(DAY, 10, 20))).rejects.toMatchObject({ code: 'BACKUP_ACTIVE' });

    await insertLiveOrder({ orderId: 'F1', studioId: 'st_furniture', timeMs: T(DAY, 10, 5), gmv: 400000 });
    await insertLiveOrder({ orderId: 'R1', studioId: 'st_furniture', timeMs: T(DAY, 10, 20), gmv: 200000 });
    await insertLiveOrder({ orderId: 'F2', studioId: 'st_furniture', timeMs: T(DAY, 10, 40), gmv: 400000 });

    const ended = await stopSession(RISA, backup.id, T(DAY, 10, 30));
    expect(ended.status).toBe('done');
    const stopped = await stopSession(FRISYA, main.id, T(DAY, 11, 0));
    expect(stopped.status).toBe('awaiting_viewers');
    await submitViewers(FRISYA, main.id, 30, T(DAY, 11, 0));

    const detail = await getSessionDetail(main.id, T(DAY, 11, 5));
    expect(detail.duration.grossMs).toBe(60 * 60000);
    expect(detail.duration.effectiveMainMs).toBe(45 * 60000);
    expect(detail.duration.backupCoveredMs).toBe(15 * 60000);
    const byHost = Object.fromEntries(detail.orders.byHost.map((h) => [h.hostId, h]));
    expect(byHost.u_frisya).toMatchObject({ count: 2, gmv: 800000 });
    expect(byHost.u_risa).toMatchObject({ count: 1, gmv: 200000 });
    expect(detail.orders.totalGmv).toBe(1000000);
  });

  it('U21: retrying start with the same idempotency key returns the same session', async () => {
    const a = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 9, 0), 'click-1');
    const b = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 9, 1), 'click-1');
    expect(b.id).toBe(a.id);
    const rows = await dbQuery(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions');
    expect(Number(rows[0].c)).toBe(1);
  });

  it('U12: correcting 08.07 to 08.00 moves both orders once and records history', async () => {
    const day = '2026-12-10';
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'per_session' }, T(day, 8, 7));
    await insertLiveOrder({ orderId: 'O1', studioId: 'st_furniture', timeMs: T(day, 8, 1), gmv: 500000 });
    await insertLiveOrder({ orderId: 'O2', studioId: 'st_furniture', timeMs: T(day, 8, 4), gmv: 750000 });
    await insertLiveOrder({ orderId: 'O3', studioId: 'st_furniture', timeMs: T(day, 8, 10), gmv: 1200000 });
    await finish(FRISYA, s.id, T(day, 9, 0), 12);
    const before = await getSessionDetail(s.id, T(day, 9, 5));
    expect(before.orders.totalCount).toBe(1);
    expect(before.orders.totalGmv).toBe(1200000);
    expect(before.orders.unlinkedInRange).toEqual({ count: 0, gmv: 0 });
    const globalUnlinked = await dbQuery<{ c: number; gmv: number }>(
      getPool(),
      `SELECT COUNT(*) AS c, COALESCE(SUM(gmv),0) AS gmv FROM orders WHERE content_type = 'LIVE' AND session_id IS NULL`,
    );
    expect(Number(globalUnlinked[0].c)).toBe(2);
    expect(Number(globalUnlinked[0].gmv)).toBe(1250000);

    const preview = await previewCorrection(s.id, { actualStartMs: T(day, 8, 0) }, T(day, 9, 5));
    expect(preview.valid).toBe(true);
    expect(preview.before).toMatchObject({ orders: 1, gmv: 1200000 });
    expect(preview.after).toMatchObject({ orders: 3, gmv: 2450000 });
    expect(preview.diff.gmv).toBe(1250000);

    const after = await applyCorrection(RISA, s.id, { actualStartMs: T(day, 8, 0) }, 'Host baru menekan mulai pukul 08.07 padahal sudah live 08.00', before.session.version, T(day, 9, 6));
    expect(after.session.actualStartMs).toBe(T(day, 8, 0));
    expect(after.session.version).toBe(before.session.version + 1);
    expect(after.orders.totalCount).toBe(3);
    expect(after.orders.totalGmv).toBe(2450000);
    expect(after.duration.grossMs).toBe(60 * 60000);
    expect(after.corrections[0]).toMatchObject({ action: 'edit', adminName: 'Risa' });
    const orders = await dbQuery<{ order_id: string; session_id: number }>(getPool(), `SELECT order_id, session_id FROM orders ORDER BY order_id`);
    expect(orders.every((o) => Number(o.session_id) === s.id)).toBe(true);
    const audits = await dbQuery(getPool(), `SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'session.correct'`);
    expect(Number(audits[0].c)).toBe(1);
  });

  it('U13: adding a missed session that overlaps is rejected without partial writes', async () => {
    const day = '2026-12-10';
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'per_session' }, T(day, 8, 0));
    await finish(FRISYA, s.id, T(day, 9, 0), 2);
    await expect(
      createMissedSession(
        RISA,
        { studioId: 'st_furniture', hostId: 'u_yuli', type: 'per_session', actualStartMs: T(day, 8, 30), actualEndMs: T(day, 9, 30), viewers: 5, reason: 'Sesi terlewat' },
        T(day, 10, 0),
      ),
    ).rejects.toMatchObject({ status: 409 });
    const rows = await dbQuery(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions');
    expect(Number(rows[0].c)).toBe(1);
  });


  it('shows a backup host their backup entry, duration, and GMV earned during the backup', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 10, 0));
    const backup = await startBackup(RISA, main.id, T(DAY, 10, 15));
    await insertLiveOrder({ orderId: 'BF1', studioId: 'st_furniture', timeMs: T(DAY, 10, 5), gmv: 100000 });
    await insertLiveOrder({ orderId: 'BR1', studioId: 'st_furniture', timeMs: T(DAY, 10, 20), gmv: 300000 });
    await stopSession(RISA, backup.id, T(DAY, 10, 30));
    await stopSession(FRISYA, main.id, T(DAY, 11, 0));
    await submitViewers(FRISYA, main.id, 20, T(DAY, 11, 0));

    const risaHistory = await getHostSessions(RISA, T(DAY, 11, 5));
    const entry = risaHistory.entries.find((e) => e.kind === 'backup' && e.id === backup.id);
    expect(entry).toMatchObject({ parentSessionId: main.id, parentHostName: 'Frisya', ownGmv: 300000, ownOrders: 1, backupMs: 15 * 60000 });
    expect(risaHistory.performance).toMatchObject({ ownGmv: 300000, ownOrders: 1, backupMs: 15 * 60000 });

    // The main host still sees the backup coverage and only their own GMV.
    const frisyaHistory = await getHostSessions(FRISYA, T(DAY, 11, 6));
    const mainEntry = frisyaHistory.entries.find((e) => e.id === main.id);
    expect(mainEntry).toMatchObject({ ownGmv: 100000, ownOrders: 1, backupMs: 15 * 60000, effectiveMs: 45 * 60000 });
    expect(frisyaHistory.entries.some((e) => e.kind === 'backup')).toBe(false);
  });

  it('excludes TMS orders from correction preview actual numbers', async () => {
    const day = '2026-12-10';
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'per_session' }, T(day, 8, 7));
    await insertLiveOrder({ orderId: 'P10', studioId: 'st_furniture', timeMs: T(day, 8, 10), gmv: 1000000, statusClass: 'paid' });
    await insertLiveOrder({ orderId: 'T12', studioId: 'st_furniture', timeMs: T(day, 8, 12), gmv: 700000, statusClass: 'tms' });
    await insertLiveOrder({ orderId: 'T02', studioId: 'st_furniture', timeMs: T(day, 8, 2), gmv: 300000, statusClass: 'tms' });
    await finish(FRISYA, s.id, T(day, 9, 0), 8);
    const detail = await getSessionDetail(s.id, T(day, 9, 2));
    expect(detail.orders).toMatchObject({ totalCount: 1, totalGmv: 1000000, tmsCount: 1, tmsGmv: 700000 });

    const preview = await previewCorrection(s.id, { actualStartMs: T(day, 8, 0) }, T(day, 9, 5));
    expect(preview.valid).toBe(true);
    expect(preview.before).toMatchObject({ orders: 1, gmv: 1000000 });
    expect(preview.after).toMatchObject({ orders: 1, gmv: 1000000 });
    expect(preview.diff.gmv).toBe(0);
    expect(preview.unlinkedAfter).toBe(0);
  });

  it('admin endBackup validates range and overlap, then records the confirmed end', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 10, 0));
    const b1 = await startBackup(RISA, main.id, T(DAY, 10, 10));
    await stopSession(RISA, b1.id, T(DAY, 10, 20));
    const b2 = await startBackup(YULI, main.id, T(DAY, 10, 30));
    const now = T(DAY, 10, 50);
    await expect(endBackup(RISA, b2.id, T(DAY, 10, 25), 'terlalu awal', now)).rejects.toMatchObject({ code: 'INVALID_RANGE' });
    await expect(endBackup(RISA, b2.id, T(DAY, 11, 5), 'di luar induk', now)).rejects.toMatchObject({ code: 'OUTSIDE_PARENT' });
    await dbExecute(
      getPool(),
      `INSERT INTO live_sessions (studio_id, host_id, type, parent_session_id, business_date, actual_start_ms, actual_end_ms, status, viewers, verified, source, version, created_by, created_at, updated_at)
       VALUES ('st_furniture', 'u_risa', 'backup', ?, ?, ?, ?, 'done', NULL, 0, 'live', 1, 'u_risa', 0, 0)`,
      [main.id, DAY, T(DAY, 10, 35), T(DAY, 10, 38)],
    );
    await expect(endBackup(RISA, b2.id, T(DAY, 10, 40), 'bertabrakan', now)).rejects.toMatchObject({ code: 'BACKUP_OVERLAP' });
    await dbExecute(getPool(), 'DELETE FROM live_sessions WHERE parent_session_id = ? AND host_id = ? AND actual_start_ms = ?', [main.id, 'u_risa', T(DAY, 10, 35)]);
    const ended = await endBackup(RISA, b2.id, T(DAY, 10, 40), 'lupa dihentikan', now);
    expect(ended).toMatchObject({ status: 'done', actualEndMs: T(DAY, 10, 40) });
    await stopSession(FRISYA, main.id, T(DAY, 11, 0));
    await submitViewers(FRISYA, main.id, 10, T(DAY, 11, 0));
    const detail = await getSessionDetail(main.id, T(DAY, 11, 5));
    expect(detail.duration.grossMs).toBe(60 * 60000);
    expect(detail.duration.backupCoveredMs).toBe(20 * 60000);
    expect(detail.duration.effectiveMainMs).toBe(40 * 60000);
    const audits = await dbQuery<{ c: number }>(getPool(), "SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'backup.admin_end'");
    expect(Number(audits[0].c)).toBe(1);
  });

  it('admin deletes a session with its backups and unlinks its orders', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 10, 0));
    const backup = await startBackup(RISA, main.id, T(DAY, 10, 10));
    await insertLiveOrder({ orderId: 'DEL-1', studioId: 'st_furniture', timeMs: T(DAY, 10, 15), gmv: 100000, statusClass: 'paid' });
    await stopSession(RISA, backup.id, T(DAY, 10, 20));
    await stopSession(FRISYA, main.id, T(DAY, 11, 0));
    await submitViewers(FRISYA, main.id, 5, T(DAY, 11, 0));
    const before = await dbQuery<{ session_id: number; actual_host_id: string }>(getPool(), "SELECT session_id, actual_host_id FROM orders WHERE order_id = 'DEL-1'");
    expect(Number(before[0].session_id)).toBe(main.id);
    expect(before[0].actual_host_id).toBe('u_risa');

    const res = await deleteSession(RISA, main.id, T(DAY, 11, 5));
    expect(res).toMatchObject({ id: main.id, backupsDeleted: 1, unlinkedOrderLines: 1 });
    expect(res.deletedIds.sort((a, b) => a - b)).toEqual([main.id, backup.id].sort((a, b) => a - b));
    const sessions = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions');
    expect(Number(sessions[0].c)).toBe(0);
    const order = await dbQuery<{ session_id: number | null; actual_host_id: string | null; attribution_method: string | null; attribution_reason: string | null }>(
      getPool(),
      "SELECT session_id, actual_host_id, attribution_method, attribution_reason FROM orders WHERE order_id = 'DEL-1'",
    );
    expect(order[0]).toMatchObject({ session_id: null, actual_host_id: null, attribution_method: null, attribution_reason: 'NO_SESSION' });
    const audits = await dbQuery<{ c: number }>(getPool(), "SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'session.delete'");
    expect(Number(audits[0].c)).toBe(1);
  });

  it('blocks deleting a session in a finalized month', async () => {
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(DAY, 10, 0));
    await stopSession(FRISYA, s.id, T(DAY, 11, 0));
    await submitViewers(FRISYA, s.id, 5, T(DAY, 11, 0));
    await dbExecute(getPool(), "INSERT INTO monthly_reports (month, status) VALUES ('2026-12', 'final')");
    await expect(deleteSession(RISA, s.id, T(DAY, 12, 0))).rejects.toMatchObject({ code: 'MONTH_FINAL' });
    const rows = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM live_sessions');
    expect(Number(rows[0].c)).toBe(1);
  });

  it('reviews group unlinked LIVE orders and suggest the nearest session', async () => {
    const day = '2026-12-10';
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'per_session' }, T(day, 8, 7));
    await insertLiveOrder({ orderId: 'U1', studioId: 'st_furniture', timeMs: T(day, 8, 1), gmv: 500000 });
    await insertLiveOrder({ orderId: 'U2', studioId: 'st_furniture', timeMs: T(day, 8, 4), gmv: 750000 });
    await finish(FRISYA, s.id, T(day, 9, 0), 2);
    await withTransaction((conn) => reattributeRange(conn, 'st_furniture', T(day, 0, 0), T(day, 23, 59), T(day, 9, 5)));
    const reviews = await getReviews(T(day, 9, 5));
    expect(reviews.unlinkedGroups).toHaveLength(1);
    expect(reviews.unlinkedGroups[0]).toMatchObject({ studioId: 'st_furniture', count: 2, gmv: 1250000, suggestedSessionId: s.id });
    expect(reviews.unlinkedGroups[0].message).toContain('Rp1.250.000');
    expect(reviews.unlinkedGroups[0].message).toContain('08.07');
  });
});
