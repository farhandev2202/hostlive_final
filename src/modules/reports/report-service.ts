import type { PoolConnection, Pool } from 'mysql2/promise';
import { dbExecute, dbQuery, withTransaction, badRequest, conflict, notFound } from '@/lib/db';
import { WIB_OFFSET_MS, wibToEpoch } from '@/lib/time';
import { writeAudit } from '@/modules/live/live-service';
import type { SessionUser } from '@/lib/auth';

type AnyRow = Record<string, any>;
type Conn = PoolConnection | Pool;

function wibMonthSql(column: string) {
  return `DATE_FORMAT(DATE_ADD('1970-01-01 00:00:00', INTERVAL ((${column} + ${WIB_OFFSET_MS}) DIV 1000) SECOND), '%Y-%m')`;
}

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
    const startMs = wibToEpoch(`${month}-01`, 0);
    const [earlierMonths, finalMonthsRows] = await Promise.all([
      dbQuery<AnyRow>(
        conn,
        `SELECT DISTINCT month FROM (
           SELECT month FROM monthly_reports WHERE month < ? AND status <> 'final'
           UNION ALL SELECT LEFT(business_date, 7) FROM live_sessions WHERE business_date < ?
           UNION ALL SELECT ${wibMonthSql('order_time_ms')} FROM orders WHERE order_time_ms < ?
           UNION ALL SELECT opening_month FROM finance_bank_accounts WHERE opening_month < ?
           UNION ALL SELECT ${wibMonthSql('requested_at')} FROM finance_withdrawals WHERE requested_at < ?
           UNION ALL SELECT ${wibMonthSql('received_at')} FROM finance_withdrawals WHERE received_at IS NOT NULL AND received_at < ?
           UNION ALL SELECT ${wibMonthSql('failed_at')} FROM finance_withdrawals WHERE failed_at IS NOT NULL AND failed_at < ?
           UNION ALL SELECT ${wibMonthSql('paid_at')} FROM finance_expenses WHERE paid_at < ?
           UNION ALL SELECT ${wibMonthSql('acquired_at')} FROM finance_assets WHERE acquired_at < ?
           UNION ALL SELECT ${wibMonthSql('disposed_at')} FROM finance_assets WHERE disposed_at IS NOT NULL AND disposed_at < ?
           UNION ALL SELECT ${wibMonthSql('occurred_at')} FROM finance_bank_movements WHERE occurred_at < ?
           UNION ALL SELECT opening_month FROM finance_commission_openings WHERE opening_month < ?
           UNION ALL SELECT month FROM finance_bank_reconciliations WHERE month < ?
         ) x ORDER BY month`,
        [month, month, startMs, month, startMs, startMs, startMs, startMs, startMs, startMs, startMs, month, month],
      ),
      dbQuery<AnyRow>(conn, "SELECT month FROM monthly_reports WHERE month < ? AND status = 'final'", [month]),
    ]);
    const finalized = new Set(finalMonthsRows.map((r) => String(r.month)));
    const openMonth = earlierMonths.map((r) => String(r.month)).find((m) => m && !finalized.has(m));
    if (openMonth) throw conflict('PRIOR_MONTH_OPEN', `Selesaikan bulan ${openMonth} lebih dahulu.`);
    await dbExecute(conn, `INSERT INTO monthly_reports (month, status) VALUES (?, 'draft') ON DUPLICATE KEY UPDATE month = month`, [month]);
    const rep = await dbQuery<AnyRow>(conn, 'SELECT * FROM monthly_reports WHERE month = ? FOR UPDATE', [month]);
    if (rep[0]?.status === 'final') throw conflict('MONTH_FINAL', `Bulan ${month} sudah final.`);
    const { buildReportView } = await import('@/modules/reports/report-view-service');
    const report = await buildReportView(conn, month, null, null, now);
    if (report.finalBlockers.length > 0) {
      throw conflict('FINALIZE_BLOCKED', 'Bulan belum dapat difinalisasi.', { blockers: report.finalBlockers });
    }
    const finance = await getFinancePage(month, now, conn, false);
    if (finance.issues.length > 0) throw conflict('FINANCE_FINALIZE_BLOCKED', 'Keuangan belum dapat ditutup.', { blockers: finance.issues });
    const versionRows = await dbQuery<AnyRow>(conn, 'SELECT COALESCE(MAX(version), 0) AS version FROM finance_close_versions WHERE month = ?', [month]);
    const version = Number(versionRows[0].version) + 1;
    const { orders: _orders, ...financeForSnapshot } = finance;
    const financeSnapshot = { ...financeForSnapshot, status: 'final', finalizedAt: now, version };
    await dbExecute(conn, 'INSERT INTO finance_close_versions (month, version, snapshot_json, finalized_at, finalized_by) VALUES (?, ?, ?, ?, ?)', [month, version, JSON.stringify(financeSnapshot), now, admin.id]);
    const reportSnapshot = { ...report, final: { ...report.final, status: 'final' as const, finalizedAt: now, finalizedBy: admin.id } };
    await dbExecute(
      conn,
      `UPDATE monthly_reports SET status = 'final', snapshot_json = ?, finalized_at = ?, finalized_by = ?, reopened_at = NULL, reopen_reason = NULL WHERE month = ?`,
      [JSON.stringify(reportSnapshot), now, admin.id, month],
    );
    await writeAudit(conn, admin, 'report.finalize', 'report', month, { blockers: [], completeness: report.completeness, financeVersion: version }, now);
    return buildReportView(conn, month, null, null, now);
  });
}

export async function reopenMonth(admin: SessionUser, month: string, reasonRaw: string, now: number) {
  const reason = reasonRaw.trim();
  if (!reason) throw badRequest('REASON_REQUIRED', 'Alasan membuka kembali bulan wajib diisi.');
  return withTransaction(async (conn) => {
    const rows = await dbQuery<AnyRow>(conn, 'SELECT * FROM monthly_reports WHERE month = ? FOR UPDATE', [month]);
    if (!rows[0]) throw notFound('Laporan bulan ini belum ada.');
    if (rows[0].status !== 'final') throw conflict('NOT_FINAL', `Bulan ${month} belum final.`);
    const later = await dbQuery<AnyRow>(conn, "SELECT month FROM monthly_reports WHERE month > ? AND status = 'final' ORDER BY month LIMIT 1", [month]);
    if (later[0]) throw conflict('LATER_MONTH_FINAL', `Bulan ${later[0].month} sudah final. Buka kembali bulan terbaru terlebih dahulu.`);
    await dbExecute(conn, `UPDATE monthly_reports SET status = 'draft', reopened_at = ?, reopen_reason = ? WHERE month = ?`, [now, reason, month]);
    await writeAudit(conn, admin, 'report.reopen', 'report', month, { reason }, now);
    return { month, status: 'draft' as const };
  });
}

