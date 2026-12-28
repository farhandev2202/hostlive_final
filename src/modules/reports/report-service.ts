import type { PoolConnection } from 'mysql2/promise';
import { dbExecute, dbQuery, getPool, withTransaction, badRequest, conflict, notFound } from '@/lib/db';
import { DAY_MS, splitByWibDay, wibToEpoch, wibParts, fmtWibTime } from '@/lib/time';
import { computeDurations } from '@/modules/live/duration-engine';
import { writeAudit } from '@/modules/live/live-service';
import type { SessionUser } from '@/lib/auth';

type AnyRow = Record<string, any>;
type Conn = PoolConnection | ReturnType<typeof getPool>;

export function monthRange(month: string): { startMs: number; endMs: number; startDate: string; endDateExclusive: string } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest('INVALID_MONTH', 'Format bulan harus YYYY-MM.');
  const [y, m] = month.split('-').map(Number);
  const startDate = `${y}-${String(m).padStart(2, '0')}-01`;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const endDateExclusive = `${ny}-${String(nm).padStart(2, '0')}-01`;
  return { startMs: wibToEpoch(startDate, 0), endMs: wibToEpoch(endDateExclusive, 0), startDate, endDateExclusive };
}

export async function lockMonths(conn: Conn, months: string[]): Promise<void> {
  const list = [...new Set(months)].filter(Boolean).sort();
  if (list.length === 0) return;
  for (const month of list) {
    await dbExecute(conn, `INSERT INTO monthly_reports (month, status) VALUES (?, 'draft') ON DUPLICATE KEY UPDATE month = month`, [month]);
  }
  const rows = await dbQuery<AnyRow>(conn, `SELECT month, status FROM monthly_reports WHERE month IN (?) ORDER BY month FOR UPDATE`, [list]);
  const closed = rows.find((r) => r.status === 'final');
  if (closed) throw conflict('MONTH_FINAL', `Bulan ${closed.month} sudah final. Buka kembali bulan tersebut sebelum mengubah data.`);
}

export async function buildReport(conn: Conn, month: string, studioId: string | null, now: number) {
  const range = monthRange(month);
  const studios = await dbQuery<AnyRow>(conn, 'SELECT * FROM studios ORDER BY sort_order, name');
  const selectedStudios = studioId ? studios.filter((s) => s.id === studioId) : studios;
  const studioIds = selectedStudios.map((s) => s.id);
  const studioName = (id: string | null) => studios.find((s) => s.id === id)?.name ?? 'Tanpa studio';

  const users = await dbQuery<AnyRow>(conn, 'SELECT id, name, initials, role FROM users ORDER BY name');
  const sessions = await dbQuery<AnyRow>(
    conn,
    `SELECT s.id, s.studio_id AS studioId, s.host_id AS hostId, s.type, s.status, s.verified, s.viewers,
            s.business_date AS businessDate, s.actual_start_ms AS startMs, s.actual_end_ms AS endMs, s.target_end_ms AS targetEndMs,
            s.slot_start_minute AS slotStartMinute, s.source
       FROM live_sessions s
      WHERE s.type <> 'backup' AND s.actual_start_ms < ? AND (s.actual_end_ms IS NULL OR s.actual_end_ms > ?)
        ${studioId ? 'AND s.studio_id = ?' : ''}
      ORDER BY s.actual_start_ms ASC`,
    studioId ? [range.endMs, range.startMs, studioId] : [range.endMs, range.startMs],
  );
  const sessionIds = sessions.map((s) => Number(s.id));
  const backups = sessionIds.length
    ? await dbQuery<AnyRow>(
        conn,
        `SELECT b.id, b.parent_session_id AS parentId, b.host_id AS hostId, b.status, b.actual_start_ms AS startMs, b.actual_end_ms AS endMs
           FROM live_sessions b WHERE b.type = 'backup' AND b.parent_session_id IN (?)`,
        [sessionIds],
      )
    : [];

  const hostAgg = new Map<string, { hostId: string; hostName: string; initials: string; role: string; mainMs: number; backupMs: number; sessionsDone: number; viewers: number; orderCount: number; gmv: number; tmsOrders: number; tmsGmv: number; targetGmv: number | null }>();
  for (const u of users) {
    hostAgg.set(u.id, { hostId: u.id, hostName: u.name, initials: u.initials, role: u.role, mainMs: 0, backupMs: 0, sessionsDone: 0, viewers: 0, orderCount: 0, gmv: 0, tmsOrders: 0, tmsGmv: 0, targetGmv: null });
  }
  const studioAgg = new Map<string, { studioId: string; studioName: string; sessions: number; sessionsDone: number; effectiveMs: number; backupMs: number; viewers: number; orderCount: number; gmv: number; tmsOrders: number; tmsGmv: number; unlinkedCount: number; unlinkedGmv: number }>();
  for (const s of selectedStudios) {
    studioAgg.set(s.id, { studioId: s.id, studioName: s.name, sessions: 0, sessionsDone: 0, effectiveMs: 0, backupMs: 0, viewers: 0, orderCount: 0, gmv: 0, tmsOrders: 0, tmsGmv: 0, unlinkedCount: 0, unlinkedGmv: 0 });
  }

  const sessionHost = new Map<number, string>();
  let awaitingViewers = 0;
  let runningSessions = 0;
  for (const s of sessions) {
    const id = Number(s.id);
    sessionHost.set(id, s.hostId);
    const inMonth = s.businessDate >= range.startDate && s.businessDate < range.endDateExclusive;
    const sBackups = backups.filter((b) => Number(b.parentId) === id);
    const completed = sBackups.filter((b) => b.status === 'done' && b.endMs !== null);
    const endMs = s.endMs === null ? now : Number(s.endMs);
    const rawBackups = completed.map((b) => ({ id: Number(b.id), hostId: b.hostId as string, startMs: Number(b.startMs), endMs: Number(b.endMs) }));
    const hostRow = hostAgg.get(s.hostId);
    const stRow = studioAgg.get(s.studioId);
    if (inMonth) {
      if (hostRow) {
        if (s.status === 'done') hostRow.sessionsDone += 1;
        if (s.viewers !== null) hostRow.viewers += Number(s.viewers);
      }
      if (stRow) {
        stRow.sessions += 1;
        if (s.status === 'done') stRow.sessionsDone += 1;
        if (s.viewers !== null) stRow.viewers += Number(s.viewers);
      }
      if (s.status === 'awaiting_viewers') awaitingViewers += 1;
      if (s.status === 'running') runningSessions += 1;
    }

    const sliceStart = Math.max(Number(s.startMs), range.startMs);
    const sliceEnd = Math.min(endMs, range.endMs);
    for (const slice of sliceStart < sliceEnd ? splitByWibDay(sliceStart, sliceEnd) : []) {
      const breakdown = computeDurations({ startMs: slice.startMs, endMs: slice.endMs, hostId: s.hostId }, rawBackups);
      if (hostRow) hostRow.mainMs += breakdown.effectiveMainMs;
      if (stRow) {
        stRow.effectiveMs += breakdown.effectiveMainMs;
        stRow.backupMs += breakdown.backupCoveredMs;
      }
      for (const b of completed) {
        const overlap = breakdown.backups.find((x) => x.id === Number(b.id))?.overlapMs ?? 0;
        const bh = hostAgg.get(b.hostId);
        if (!bh) hostAgg.set(b.hostId, { hostId: b.hostId, hostName: b.hostId, initials: '??', role: 'host', mainMs: 0, backupMs: overlap, sessionsDone: 0, viewers: 0, orderCount: 0, gmv: 0, tmsOrders: 0, tmsGmv: 0, targetGmv: null });
        else bh.backupMs += overlap;
      }
    }
  }

  const orderWhere = `o.content_type = 'LIVE' AND o.order_time_ms >= ? AND o.order_time_ms < ?${studioId ? ' AND o.studio_id = ?' : ''}`;
  // Actual numbers exclude "Tidak memenuhi syarat" (tms); tms is reported separately for host evaluation.
  const actualWhere = `${orderWhere} AND o.status_class <> 'tms'`;
  const orderParams = studioId ? [range.startMs, range.endMs, studioId] : [range.startMs, range.endMs];

  const attributed = await dbQuery<AnyRow>(
    conn,
    `SELECT COALESCE(o.actual_host_id, '') AS hostId, o.studio_id AS studioId, COUNT(DISTINCT o.order_id) AS orderCount, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o WHERE ${actualWhere} AND o.session_id IS NOT NULL
      GROUP BY o.actual_host_id, o.studio_id`,
    orderParams,
  );
  for (const r of attributed) {
    const h = hostAgg.get(r.hostId);
    if (h) {
      h.orderCount += Number(r.orderCount);
      h.gmv += Number(r.gmv);
    }
    const st = studioAgg.get(r.studioId);
    if (st) {
      st.orderCount += Number(r.orderCount);
      st.gmv += Number(r.gmv);
    }
  }
  const attributedTms = await dbQuery<AnyRow>(
    conn,
    `SELECT COALESCE(o.actual_host_id, '') AS hostId, o.studio_id AS studioId, COUNT(DISTINCT o.order_id) AS orderCount, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o WHERE ${orderWhere} AND o.status_class = 'tms' AND o.session_id IS NOT NULL
      GROUP BY o.actual_host_id, o.studio_id`,
    orderParams,
  );
  for (const r of attributedTms) {
    const h = hostAgg.get(r.hostId);
    if (h) {
      h.tmsOrders += Number(r.orderCount);
      h.tmsGmv += Number(r.gmv);
    }
    const st = studioAgg.get(r.studioId);
    if (st) {
      st.tmsOrders += Number(r.orderCount);
      st.tmsGmv += Number(r.gmv);
    }
  }
  const unlinkedRows = await dbQuery<AnyRow>(
    conn,
    `SELECT o.studio_id AS studioId, COUNT(DISTINCT o.order_id) AS orderCount, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o WHERE ${actualWhere} AND o.session_id IS NULL GROUP BY o.studio_id`,
    orderParams,
  );
  for (const r of unlinkedRows) {
    const st = studioAgg.get(r.studioId);
    if (st) {
      st.unlinkedCount += Number(r.orderCount);
      st.unlinkedGmv += Number(r.gmv);
    }
  }

  const productRows = await dbQuery<AnyRow>(
    conn,
    `SELECT COALESCE(o.product_id, o.sku_id) AS productId, MAX(o.product_name) AS productName, COUNT(DISTINCT o.order_id) AS orderCount,
            COALESCE(SUM(o.gmv), 0) AS gmv, COALESCE(SUM(o.units), 0) AS units, COUNT(*) AS lineCount
       FROM orders o WHERE ${actualWhere}
      GROUP BY COALESCE(o.product_id, o.sku_id) ORDER BY gmv DESC LIMIT 50`,
    orderParams,
  );
  const shopRows = await dbQuery<AnyRow>(
    conn,
    `SELECT COALESCE(NULLIF(o.shop_name, ''), '(tanpa toko)') AS shopName, COUNT(DISTINCT o.order_id) AS orderCount, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o WHERE ${actualWhere} GROUP BY COALESCE(NULLIF(o.shop_name, ''), '(tanpa toko)') ORDER BY gmv DESC LIMIT 50`,
    orderParams,
  );

  const totals = await dbQuery<AnyRow>(
    conn,
    `SELECT COUNT(*) AS lineCount, COUNT(DISTINCT o.order_id) AS orderCount, COALESCE(SUM(o.gmv), 0) AS gmv,
            COUNT(DISTINCT CASE WHEN o.session_id IS NOT NULL THEN o.order_id END) AS attributedOrders,
            COALESCE(SUM(CASE WHEN o.session_id IS NOT NULL THEN o.gmv ELSE 0 END), 0) AS attributedGmv,
            COUNT(DISTINCT CASE WHEN o.session_id IS NULL THEN o.order_id END) AS unlinkedOrders,
            COALESCE(SUM(CASE WHEN o.session_id IS NULL THEN o.gmv ELSE 0 END), 0) AS unlinkedGmv
       FROM orders o WHERE ${actualWhere}`,
    orderParams,
  );
  const t = totals[0] ?? {};
  const tmsTotals = await dbQuery<AnyRow>(
    conn,
    `SELECT COUNT(*) AS lineCount, COUNT(DISTINCT o.order_id) AS orderCount, COALESCE(SUM(o.gmv), 0) AS gmv,
            COUNT(DISTINCT CASE WHEN o.session_id IS NOT NULL THEN o.order_id END) AS attributedOrders,
            COALESCE(SUM(CASE WHEN o.session_id IS NOT NULL THEN o.gmv ELSE 0 END), 0) AS attributedGmv
       FROM orders o WHERE ${orderWhere} AND o.status_class = 'tms'`,
    orderParams,
  );
  const tt = tmsTotals[0] ?? {};

  const manualConflictRows = await dbQuery<AnyRow>(
    conn,
    `SELECT COUNT(*) AS c FROM orders o JOIN live_sessions s ON s.id = o.session_id
      WHERE o.attribution_method = 'manual'
        AND (o.order_time_ms < s.actual_start_ms OR (s.actual_end_ms IS NOT NULL AND o.order_time_ms >= s.actual_end_ms) OR NOT (o.studio_id <=> s.studio_id))
        AND o.order_time_ms >= ? AND o.order_time_ms < ?${studioId ? ' AND o.studio_id = ?' : ''}`,
    orderParams,
  );
  const manualConflictCount = Number(manualConflictRows[0]?.c ?? 0);

  const targetRows = await dbQuery<AnyRow>(conn, 'SELECT host_id AS hostId, target_gmv AS targetGmv FROM host_targets WHERE month = ?', [month]);
  for (const tr of targetRows) {
    const h = hostAgg.get(tr.hostId);
    if (h) h.targetGmv = Number(tr.targetGmv);
  }

  const reportRow = await dbQuery<AnyRow>(conn, 'SELECT * FROM monthly_reports WHERE month = ? LIMIT 1', [month]);
  const unverifiedSessions = sessions
    .filter((s) => s.status === 'done' && Number(s.verified) === 0)
    .map((s) => ({
      id: Number(s.id),
      hostId: s.hostId,
      hostName: users.find((u) => u.id === s.hostId)?.name ?? s.hostId,
      studioId: s.studioId,
      studioName: studioName(s.studioId),
      startMs: Number(s.startMs),
      endMs: s.endMs === null ? null : Number(s.endMs),
      type: s.type,
    }));
  const openSessions = sessions
    .filter((s) => s.status !== 'done')
    .map((s) => ({ id: Number(s.id), hostName: users.find((u) => u.id === s.hostId)?.name ?? s.hostId, studioName: studioName(s.studioId), status: s.status, startMs: Number(s.startMs) }));

  const finalBlockers: string[] = [];
  if (openSessions.length > 0) finalBlockers.push(`${openSessions.length} sesi belum selesai (berjalan atau menunggu viewers).`);
  const verifiedMain = sessions.filter((s) => s.status === 'done' && Number(s.verified) === 1).length;
  const doneMain = sessions.filter((s) => s.status === 'done').length;
  if (doneMain - verifiedMain > 0) finalBlockers.push(`${doneMain - verifiedMain} sesi selesai belum diverifikasi.`);
  if (Number(t.unlinkedOrders ?? 0) > 0) finalBlockers.push(`${Number(t.unlinkedOrders)} pesanan LIVE belum terhubung (nilai ${Number(t.unlinkedGmv ?? 0)}).`);
  if (manualConflictCount > 0) finalBlockers.push(`${manualConflictCount} penetapan manual berada di luar rentang atau studio sesinya (konflik atribusi).`);

  return {
    month,
    studioId: studioId ?? 'all',
    generatedAt: now,
    final: {
      status: reportRow[0]?.status === 'final' ? 'final' : 'draft',
      finalizedAt: reportRow[0]?.finalized_at ? Number(reportRow[0].finalized_at) : null,
      finalizedBy: reportRow[0]?.finalized_by ?? null,
      reopenedAt: reportRow[0]?.reopened_at ? Number(reportRow[0].reopened_at) : null,
      reopenReason: reportRow[0]?.reopen_reason ?? null,
      snapshot: reportRow[0]?.snapshot_json ?? null,
    },
    hosts: [...hostAgg.values()]
      .map((h) => ({
        ...h,
        totalMs: h.mainMs + h.backupMs,
        achievementPct: h.targetGmv && h.targetGmv > 0 ? Math.round((h.gmv / h.targetGmv) * 1000) / 10 : null,
      }))
      .filter((h) => h.totalMs > 0 || h.gmv > 0 || h.orderCount > 0 || h.tmsGmv > 0 || h.tmsOrders > 0 || h.sessionsDone > 0 || h.targetGmv !== null)
      .sort((a, b) => b.gmv - a.gmv || b.totalMs - a.totalMs),
    studios: [...studioAgg.values()],
    topProducts: productRows.map((r) => ({ ...r, orderCount: Number(r.orderCount), gmv: Number(r.gmv), units: Number(r.units), lines: Number(r.lineCount) })),
    topShops: shopRows.map((r) => ({ ...r, orderCount: Number(r.orderCount), gmv: Number(r.gmv) })),
    quality: {
      liveOrderCount: Number(t.orderCount ?? 0),
      liveLines: Number(t.lineCount ?? 0),
      liveGmv: Number(t.gmv ?? 0),
      attributedOrders: Number(t.attributedOrders ?? 0),
      attributedGmv: Number(t.attributedGmv ?? 0),
      unlinkedOrders: Number(t.unlinkedOrders ?? 0),
      unlinkedGmv: Number(t.unlinkedGmv ?? 0),
      tmsOrders: Number(tt.orderCount ?? 0),
      tmsLines: Number(tt.lineCount ?? 0),
      tmsGmv: Number(tt.gmv ?? 0),
      tmsAttributedOrders: Number(tt.attributedOrders ?? 0),
      tmsAttributedGmv: Number(tt.attributedGmv ?? 0),
      grossGmv: Number(t.gmv ?? 0) + Number(tt.gmv ?? 0),
      manualConflicts: manualConflictCount,
      awaitingViewers,
      runningSessions,
      doneSessions: doneMain,
      verifiedSessions: verifiedMain,
      unverifiedSessions,
      openSessions,
    },
    finalBlockers,
    canFinalize: reportRow[0]?.status !== 'final' && finalBlockers.length === 0,
  };
}

export async function getReport(month: string, studioId: string | null, now: number) {
  return buildReport(getPool(), month, studioId, now);
}

export async function verifyAllValid(admin: SessionUser, month: string, now: number) {
  const range = monthRange(month);
  return withTransaction(async (conn) => {
    const sessions = await dbQuery<AnyRow>(
      conn,
      `SELECT id, status, verified, viewers, actual_end_ms AS endMs, business_date AS businessDate FROM live_sessions
        WHERE type <> 'backup' AND actual_start_ms < ? AND (actual_end_ms IS NULL OR actual_end_ms > ?) FOR UPDATE`,
      [range.endMs, range.startMs],
    );
    const sessionMonths = [...new Set(sessions.map((s) => String(s.businessDate).slice(0, 7)).filter(Boolean))];
    await lockMonths(conn, [month, ...sessionMonths]);
    const conflicts = await dbQuery<AnyRow>(
      conn,
      `SELECT DISTINCT o.session_id AS sessionId FROM orders o JOIN live_sessions s ON s.id = o.session_id
        WHERE o.attribution_method = 'manual'
          AND (o.order_time_ms < s.actual_start_ms OR (s.actual_end_ms IS NOT NULL AND o.order_time_ms >= s.actual_end_ms) OR NOT (o.studio_id <=> s.studio_id))`,
    );
    const conflictIds = new Set(conflicts.map((c) => Number(c.sessionId)));
    const eligible: number[] = [];
    const skipped: Array<{ id: number; reason: string }> = [];
    for (const s of sessions) {
      const id = Number(s.id);
      if (s.status !== 'done' || s.endMs === null) skipped.push({ id, reason: 'Sesi belum selesai.' });
      else if (s.viewers === null) skipped.push({ id, reason: 'Viewers belum lengkap.' });
      else if (conflictIds.has(id)) skipped.push({ id, reason: 'Ada konflik atribusi manual.' });
      else if (Number(s.verified) === 0) eligible.push(id);
    }
    if (eligible.length > 0) {
      await dbExecute(conn, 'UPDATE live_sessions SET verified = 1, updated_at = ? WHERE id IN (?)', [now, eligible]);
    }
    await writeAudit(conn, admin, 'report.verify_all', 'report', month, { verifiedCount: eligible.length, sessionIds: eligible, skipped }, now);
    return { verifiedCount: eligible.length, skipped };
  });
}

export async function setSessionVerified(admin: SessionUser, sessionId: number, verified: boolean, now: number) {
  return withTransaction(async (conn) => {
    const rows = await dbQuery<AnyRow>(conn, 'SELECT id, status, business_date AS businessDate, verified FROM live_sessions WHERE id = ? AND type <> \'backup\' FOR UPDATE', [sessionId]);
    const s = rows[0];
    if (!s) throw notFound('Sesi tidak ditemukan.');
    const month = String(s.businessDate).slice(0, 7);
    await lockMonths(conn, [month]);
    if (verified && s.status !== 'done') throw conflict('SESSION_NOT_DONE', 'Hanya sesi selesai yang dapat diverifikasi.');
    await dbExecute(conn, 'UPDATE live_sessions SET verified = ?, updated_at = ? WHERE id = ?', [verified ? 1 : 0, now, sessionId]);
    await writeAudit(conn, admin, verified ? 'session.verify' : 'session.unverify', 'session', String(sessionId), { verified }, now);
    return { id: sessionId, verified };
  });
}

export async function finalizeMonth(admin: SessionUser, month: string, now: number) {
  return withTransaction(async (conn) => {
    const { financeRange, getFinancePage } = await import('@/modules/finance/finance-service');
    const period = financeRange(month);
    if (period.end > now) throw conflict('MONTH_NOT_ENDED', 'Bulan berjalan belum dapat ditutup.');
    const earlier = await dbQuery<AnyRow>(conn, "SELECT month FROM monthly_reports WHERE month < ? AND status <> 'final' ORDER BY month DESC LIMIT 1", [month]);
    if (earlier.length) throw conflict('PRIOR_MONTH_OPEN', `Selesaikan bulan ${earlier[0].month} lebih dahulu.`);
    await dbExecute(conn, `INSERT INTO monthly_reports (month, status) VALUES (?, 'draft') ON DUPLICATE KEY UPDATE month = month`, [month]);
    const rep = await dbQuery<AnyRow>(conn, 'SELECT * FROM monthly_reports WHERE month = ? FOR UPDATE', [month]);
    if (rep[0]?.status === 'final') throw conflict('MONTH_FINAL', `Bulan ${month} sudah final.`);
    const report = await buildReport(conn, month, null, now);
    if (report.quality.openSessions.length > 0 || report.quality.unverifiedSessions.length > 0 || report.quality.unlinkedOrders > 0 || report.quality.manualConflicts > 0) {
      throw conflict('FINALIZE_BLOCKED', 'Bulan belum dapat difinalisasi.', { blockers: report.finalBlockers });
    }
    const finance = await getFinancePage(month, now, conn, false);
    if (finance.issues.length > 0) throw conflict('FINANCE_FINALIZE_BLOCKED', 'Keuangan belum dapat ditutup.', { blockers: finance.issues });
    const versionRows = await dbQuery<AnyRow>(conn, 'SELECT COALESCE(MAX(version), 0) AS version FROM finance_close_versions WHERE month = ?', [month]);
    const version = Number(versionRows[0].version) + 1;
    const financeSnapshot = { ...finance, status: 'final', finalizedAt: now, version };
    await dbExecute(conn, 'INSERT INTO finance_close_versions (month, version, snapshot_json, finalized_at, finalized_by) VALUES (?, ?, ?, ?, ?)', [month, version, JSON.stringify(financeSnapshot), now, admin.id]);
    await dbExecute(
      conn,
      `UPDATE monthly_reports SET status = 'final', snapshot_json = ?, finalized_at = ?, finalized_by = ?, reopened_at = NULL, reopen_reason = NULL WHERE month = ?`,
      [JSON.stringify(report), now, admin.id, month],
    );
    await writeAudit(conn, admin, 'report.finalize', 'report', month, { blockers: [], quality: report.quality, financeVersion: version }, now);
    return buildReport(conn, month, null, now);
  });
}

export async function reopenMonth(admin: SessionUser, month: string, reasonRaw: string, now: number) {
  const reason = reasonRaw.trim();
  if (!reason) throw badRequest('REASON_REQUIRED', 'Alasan membuka kembali bulan wajib diisi.');
  return withTransaction(async (conn) => {
    const rows = await dbQuery<AnyRow>(conn, 'SELECT * FROM monthly_reports WHERE month = ? FOR UPDATE', [month]);
    if (!rows[0]) throw notFound('Laporan bulan ini belum ada.');
    if (rows[0].status !== 'final') throw conflict('NOT_FINAL', `Bulan ${month} belum final.`);
    await dbExecute(conn, `UPDATE monthly_reports SET status = 'draft', reopened_at = ?, reopen_reason = ? WHERE month = ?`, [now, reason, month]);
    await writeAudit(conn, admin, 'report.reopen', 'report', month, { reason }, now);
    return { month, status: 'draft' as const };
  });
}


export { DAY_MS, wibParts, fmtWibTime };
